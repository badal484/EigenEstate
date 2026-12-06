import { describe, expect, it, vi } from "vitest";
import {
  buildRazorpayWebhook,
  fakeProvider,
  parseRazorpayWebhook,
  ProviderError,
  razorpayProvider,
  renderInvoicePdf,
  signWebhook,
  verifyWebhookSignature,
  webhookEventId,
} from "../src/index.ts";

const SECRET = "test-webhook-secret-not-real";
const PAYMENT_ID = "6f1c2a8e-9b3d-4c1e-8f2a-1b2c3d4e5f60";

describe("webhook signatures", () => {
  const body = buildRazorpayWebhook({
    event: "payment_link.paid",
    linkId: "plink_test_1",
    paymentId: "pay_test_1",
    ourPaymentId: PAYMENT_ID,
    amountMinor: 353_882n,
    at: new Date("2026-12-07T05:30:00Z"),
  });

  it("accepts only the HMAC-SHA256 of the exact raw body with our secret", () => {
    const sig = signWebhook(body, SECRET);
    expect(verifyWebhookSignature(body, sig, SECRET)).toBe(true);
    expect(verifyWebhookSignature(body, sig.toUpperCase(), SECRET)).toBe(true);
    // One changed byte (or re-serialised JSON) fails.
    expect(verifyWebhookSignature(body.replace("353882", "353883"), sig, SECRET)).toBe(false);
    expect(verifyWebhookSignature(JSON.stringify(JSON.parse(body), null, 1), sig, SECRET)).toBe(
      false,
    );
    expect(verifyWebhookSignature(body, signWebhook(body, "another-secret"), SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "not-hex", SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, sig, null)).toBe(false);
  });

  it("reads paid, failed and expired events in our own words; ignores others", () => {
    expect(parseRazorpayWebhook(body, "RAZORPAY")).toMatchObject({
      kind: "PAID",
      linkId: "plink_test_1",
      providerPaymentId: "pay_test_1",
      ourPaymentId: PAYMENT_ID,
      amountMinor: 353_882n,
      occurredAt: new Date("2026-12-07T05:30:00Z"),
    });
    const failed = buildRazorpayWebhook({
      event: "payment.failed",
      linkId: "plink_test_1",
      paymentId: "pay_test_2",
      ourPaymentId: PAYMENT_ID,
      amountMinor: 353_882n,
      at: new Date(),
      reason: "payment_cancelled",
    });
    expect(parseRazorpayWebhook(failed, "RAZORPAY")).toMatchObject({
      kind: "FAILED",
      reason: "payment_cancelled",
    });
    expect(
      parseRazorpayWebhook(
        JSON.stringify({ event: "order.paid", created_at: 1, payload: {} }),
        "RAZORPAY",
      ),
    ).toBeNull();
    // Our id only when it is a real UUID.
    const odd = body.replaceAll(PAYMENT_ID, "not-a-uuid");
    expect(parseRazorpayWebhook(odd, "RAZORPAY")?.ourPaymentId).toBeNull();
  });

  it("identifies a delivery by its event id header, else by the body", () => {
    expect(webhookEventId("evt_ABC123", body)).toBe("evt_ABC123");
    expect(webhookEventId(undefined, body)).toBe(webhookEventId(null, body));
    expect(webhookEventId("bad id with spaces", body)).toMatch(/^sha256:/);
  });
});

describe("Razorpay adapter (HTTP mocked)", () => {
  const link = {
    paymentId: PAYMENT_ID,
    amountMinor: 353_882n,
    currency: "INR",
    description: "Eigen Estate invoice EE/26-27/000001",
    customer: { name: "Fictional Realty", email: "billing@example.com" },
    callbackUrl: "http://localhost:5173/billing",
  };

  it("creates a payment link with our id as reference, amounts in paise, basic auth", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "plink_1", short_url: "https://rzp.io/i/test" }), {
          status: 200,
        }),
    );
    const p = razorpayProvider({
      keyId: "rzp_test_abc",
      keySecret: "secret",
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(await p.createPaymentLink(link)).toEqual({
      id: "plink_1",
      url: "https://rzp.io/i/test",
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.razorpay.com/v1/payment_links");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from("rzp_test_abc:secret").toString("base64")}`,
    );
    const sent = JSON.parse(String(init.body));
    expect(sent).toMatchObject({
      amount: 353_882,
      currency: "INR",
      reference_id: PAYMENT_ID,
      notes: { eigen_payment_id: PAYMENT_ID },
    });
    // Nothing about cards or UPI is ever sent or asked for.
    expect(String(init.body)).not.toMatch(/card|vpa|upi/i);
  });

  it("returns the existing link when a retry hits the same reference", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { description: "reference_id already exists" } }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            payment_links: [{ id: "plink_1", short_url: "https://rzp.io/i/test" }],
          }),
          { status: 200 },
        ),
      );
    const p = razorpayProvider({
      keyId: "rzp_test_abc",
      keySecret: "secret",
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(await p.createPaymentLink(link)).toEqual({
      id: "plink_1",
      url: "https://rzp.io/i/test",
    });
    expect(String(fetchMock.mock.calls[1]![0])).toContain(`reference_id=${PAYMENT_ID}`);
  });

  it("turns network and server errors into ProviderError", async () => {
    const down = razorpayProvider({
      keyId: "rzp_test_abc",
      keySecret: "secret",
      fetch: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
    });
    await expect(down.createPaymentLink(link)).rejects.toBeInstanceOf(ProviderError);
    const broken = razorpayProvider({
      keyId: "rzp_test_abc",
      keySecret: "secret",
      fetch: (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch,
    });
    await expect(broken.createPaymentLink(link)).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });

  it("the FAKE twin gives the same link for the same payment and points at the local test page", async () => {
    const fake = fakeProvider({ appBaseUrl: "http://localhost:5173" });
    const one = await fake.createPaymentLink(link);
    const two = await fake.createPaymentLink(link);
    expect(one).toEqual(two);
    expect(one.url).toBe(`http://localhost:5173/billing/fake-pay/${one.id}`);
  });
});

describe("invoice PDF", () => {
  it("renders a GST tax invoice (with the Hindi label line) as a PDF", async () => {
    const bytes = await renderInvoicePdf({
      kind: "INVOICE",
      number: "EE/26-27/000001",
      issueDate: "2026-12-07",
      dueDate: "2026-12-07",
      periodStart: "2026-12-07",
      periodEnd: "2027-01-07",
      supplier: {
        name: "Eigen Estate (placeholder)",
        gstin: null,
        stateCode: "29",
        address: "Bengaluru",
      },
      customer: { name: "Fictional Realty", gstin: null, stateCode: "27", address: "Mumbai" },
      placeOfSupply: "27",
      b2b: false,
      lines: [
        {
          description: "Starter plan (monthly)",
          sac: "998315",
          quantity: 1,
          unitMinor: "299900",
          amountMinor: "299900",
        },
      ],
      subtotalMinor: 299_900n,
      cgstMinor: 0n,
      sgstMinor: 0n,
      igstMinor: 53_982n,
      totalMinor: 353_882n,
      gstRateBp: 1800,
      amountInWords: "Rupees three thousand five hundred thirty-eight and paise eighty-two only",
      paid: false,
      hindiLabel: true,
    });
    expect(Buffer.from(bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
  });
});
