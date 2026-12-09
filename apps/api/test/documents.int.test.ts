/**
 * Document API: an agent uploads to their own deal, other agents and other companies cannot see
 * it, a viewer cannot upload, identity documents are hidden without their permission, a reviewed
 * value creates a deadline, download links work only for the person who asked, and the evidence
 * pack verifies. Documents are processed with the same fake reader and model as in development.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encryptionFromEnv } from "@eigen/db";
import { type DocumentDeps, documentDepsFromEnv, processDocument } from "@eigen/documents";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, createDeal, crmCompany, expectStatus } from "./crm-helpers.ts";
import { testEnv } from "./helpers.ts";
import { api, type Browser, errorCode, intApp, type IntApp } from "./int-helpers.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
let t: IntApp;
let deps: DocumentDeps;
let co: Awaited<ReturnType<typeof crmCompany>>;
let other: Awaited<ReturnType<typeof crmCompany>>;
let dealId: string;

/** Multipart upload with form fields before the file (so the server reads them). */
function send(b: Browser, url: string, name: string, fields: Record<string, string> = {}) {
  const boundary = `----eigen${randomUUID().replace(/-/g, "")}`;
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  const bytes = name.startsWith("/") ? readFileSync(name) : readFileSync(join(FIXTURES, name));
  const payload = Buffer.concat([
    Buffer.from(parts.join("")),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name.split("/").pop()}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return b.request("POST", url, undefined, {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
}
const sendBytes = (b: Browser, url: string, fileName: string, bytes: Buffer) => {
  const boundary = `----eigen${randomUUID().replace(/-/g, "")}`;
  return b.request("POST", url, undefined, {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
          `Content-Type: application/zip\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
};

async function uploadAndProcess(b: Browser, orgId: string, name: string, extra = {}) {
  const doc = expectStatus(await send(b, api("/documents"), name, extra), 201) as {
    id: string;
    status: string;
  };
  expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
  return doc;
}

beforeAll(async () => {
  t = await intApp();
  const env = testEnv();
  deps = documentDepsFromEnv(env, t.db, encryptionFromEnv(env));
  co = await crmCompany(t);
  other = await crmCompany(t);
  const contact = await createContact(co.agent1.browser, { name: "Meera Specimen Shah" });
  dealId = (await createDeal(co.agent1.browser, contact.id)).id;
});
afterAll(async () => {
  await t?.close();
});

describe("document API", () => {
  let docId: string;

  it("an agent uploads to their deal; other agents and other companies get 404; a viewer cannot upload", async () => {
    const doc = await uploadAndProcess(co.agent1.browser, co.orgId, "03-demand-letter-en.pdf", {
      dealId,
    });
    docId = doc.id;
    const detail = expectStatus(await co.agent1.browser.get(api(`/documents/${docId}`)), 200);
    expect(detail).toMatchObject({ dealId, status: "READY", type: "DEMAND_LETTER" });
    expect(detail.pages.length).toBeGreaterThan(0);
    expect(detail.fields.length).toBeGreaterThan(0);

    expect((await co.agent2.browser.get(api(`/documents/${docId}`))).statusCode).toBe(404);
    expect((await other.owner.browser.get(api(`/documents/${docId}`))).statusCode).toBe(404);
    const list = expectStatus(await other.owner.browser.get(api("/documents")), 200);
    expect(list.items.map((d: { id: string }) => d.id)).not.toContain(docId);
    expectStatus(await co.manager.browser.get(api(`/documents/${docId}`)), 200);

    const refused = await send(co.viewer.browser, api("/documents"), "03-demand-letter-en.pdf");
    expect(refused.statusCode).toBe(403);
  });

  it("identity documents are hidden from people without documents.view_identity", async () => {
    const id = await uploadAndProcess(co.owner.browser, co.orgId, "10-aadhaar-card-scan.png");
    const owner = expectStatus(await co.owner.browser.get(api(`/documents/${id.id}`)), 200);
    expect(owner.sensitivity).toBe("IDENTITY");
    expect((await co.manager.browser.get(api(`/documents/${id.id}`))).statusCode).toBe(404);
    const listed = expectStatus(await co.manager.browser.get(api("/documents")), 200);
    expect(listed.items.map((d: { id: string }) => d.id)).not.toContain(id.id);
  });

  it("a confirmed due date creates one deadline; reviewing twice is refused", async () => {
    const detail = expectStatus(await co.agent1.browser.get(api(`/documents/${docId}`)), 200);
    const fields = detail.fields as Array<{ id: string; key: string; status: string }>;
    for (const f of fields.filter((x) => x.status === "PROPOSED")) {
      expectStatus(
        await co.agent1.browser.post(api(`/documents/fields/${f.id}/review`), {
          action: "ACCEPT",
        }),
        200,
      );
    }
    const again = await co.agent1.browser.post(api(`/documents/fields/${fields[0]!.id}/review`), {
      action: "ACCEPT",
    });
    expect(errorCode(again)).toBe("FIELD_ALREADY_REVIEWED");
    // Another company cannot review it at all.
    const foreign = await other.owner.browser.post(
      api(`/documents/fields/${fields[0]!.id}/review`),
      { action: "REJECT" },
    );
    expect(foreign.statusCode).toBe(404);

    const deadlines = expectStatus(
      await co.agent1.browser.get(api(`/deadlines?dealId=${dealId}`)),
      200,
    );
    const demand = deadlines.items.filter((d: { documentId: string }) => d.documentId === docId);
    expect(demand).toHaveLength(1);
    expect(demand[0]).toMatchObject({ dueDate: "2027-05-20", documentId: docId });
    expect(
      (await other.owner.browser.get(api(`/deadlines?dealId=${dealId}`))).json().items,
    ).toHaveLength(0);
  });

  it("an edited value must be on the page unless a note explains it", async () => {
    const d = await uploadAndProcess(co.agent1.browser, co.orgId, "04-loan-sanction-en.pdf", {
      dealId,
    });
    const detail = expectStatus(await co.agent1.browser.get(api(`/documents/${d.id}`)), 200);
    const f = (detail.fields as Array<{ id: string; key: string; valueType: string }>).find(
      (x) => x.valueType === "DATE",
    )!;
    const bad = await co.agent1.browser.post(api(`/documents/fields/${f.id}/review`), {
      action: "EDIT",
      value: "2031-01-01",
    });
    expect(errorCode(bad)).toBe("QUOTE_NOT_FOUND");
    expectStatus(
      await co.agent1.browser.post(api(`/documents/fields/${f.id}/review`), {
        action: "EDIT",
        value: "2031-01-01",
        note: "Bank extended the letter by email",
      }),
      200,
    );
  });

  it("a download link works only for the person who asked", async () => {
    const { url } = expectStatus(
      await co.agent1.browser.post(api(`/documents/${docId}/download-link`), {}),
      200,
    ) as { url: string };
    const path = url.slice(url.indexOf("/api/v1/"));
    const ok = await co.agent1.browser.get(path);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/pdf");
    expect(ok.headers["cache-control"]).toBe("no-store");

    expect(errorCode(await co.manager.browser.get(path))).toBe("DOWNLOAD_EXPIRED");
    expect(errorCode(await other.owner.browser.get(path))).toBe("DOWNLOAD_EXPIRED");
    const tampered = path.replace(/token=(.)/, (_, c: string) => `token=${c === "a" ? "b" : "a"}`);
    expect(errorCode(await co.agent1.browser.get(tampered))).toBe("DOWNLOAD_EXPIRED");
  });

  it("the evidence pack downloads and verifies; a changed pack does not", async () => {
    const res = await co.agent1.browser.post(api(`/deals/${dealId}/evidence-pack`), {});
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(String(res.headers["x-manifest-sha256"])).toMatch(/^[0-9a-f]{64}$/);
    const zip = res.rawPayload;
    const ok = expectStatus(
      await sendBytes(co.agent1.browser, api("/documents/evidence-pack/verify"), "p.zip", zip),
      200,
    );
    expect(ok).toMatchObject({ ok: true });
    expect(ok.files).toBeGreaterThan(0);
    // Signed with this company's key: the other company's key is the same in tests, but the
    // pack's bytes must still match; a flipped byte breaks it.
    const broken = Buffer.from(zip);
    broken[Math.floor(broken.length / 2)]! ^= 0xff;
    const bad = expectStatus(
      await sendBytes(co.agent1.browser, api("/documents/evidence-pack/verify"), "p.zip", broken),
      200,
    );
    expect(bad.ok).toBe(false);
    expect(
      (await other.owner.browser.post(api(`/deals/${dealId}/evidence-pack`), {})).statusCode,
    ).toBe(404);
  });

  it("Ask answers only from visible documents, with quotes", async () => {
    const res = expectStatus(
      await co.agent1.browser.post(api("/documents/ask"), {
        question: "When is the demand payment due?",
        dealId,
      }),
      200,
    ) as { found: boolean; citations: Array<{ documentId: string; quote: string }> };
    if (res.found) {
      expect(res.citations.length).toBeGreaterThan(0);
      for (const c of res.citations) expect([docId]).toContain(c.documentId);
    }
    const foreign = expectStatus(
      await other.owner.browser.post(api("/documents/ask"), {
        question: "When is the demand payment due?",
      }),
      200,
    );
    expect(foreign).toMatchObject({ found: false, citations: [] });
  });

  it("settings: a viewer reads but cannot change them; keeping originals needs a reason", async () => {
    expectStatus(await co.viewer.browser.get(api("/documents/settings")), 200);
    expect(
      (await co.viewer.browser.patch(api("/documents/settings"), { idRetentionDays: 30 }))
        .statusCode,
    ).toBe(403);
    const noReason = await co.owner.browser.patch(api("/documents/settings"), {
      keepOriginals: true,
    });
    expect(noReason.statusCode).toBe(400);
    const saved = expectStatus(
      await co.owner.browser.patch(api("/documents/settings"), { idRetentionDays: 30 }),
      200,
    );
    expect(saved.idRetentionDays).toBe(30);
  });
});

describe("request from customer", () => {
  it("needs messages.send; a deal without that checklist item is not found; other companies get 404", async () => {
    const path = api(`/deals/${dealId}/checklists/${randomUUID()}/items/agreementForSale/request`);
    const body = { idempotencyKey: randomUUID() };
    expect((await co.viewer.browser.post(path, body)).statusCode).toBe(403);
    expect((await co.agent1.browser.post(path, body)).statusCode).toBe(404);
    expect((await other.owner.browser.post(path, body)).statusCode).toBe(404);
  });
});

describe("masked page images and originals", () => {
  let scanId: string;
  let originalBytes: Buffer;

  it("every page has a masked image; it is shown only to people who may see the document", async () => {
    originalBytes = readFileSync(join(FIXTURES, "02-agreement-for-sale-hi-scan.png"));
    scanId = (
      await uploadAndProcess(co.agent1.browser, co.orgId, "02-agreement-for-sale-hi-scan.png", {
        dealId,
      })
    ).id;
    const detail = expectStatus(await co.agent1.browser.get(api(`/documents/${scanId}`)), 200);
    expect(detail.pages[0]).toMatchObject({ hasImage: true });
    expect(detail.pages[0].blocks.length).toBeGreaterThan(0);
    expect(detail.originalViewable).toBe(false);

    const img = await co.agent1.browser.get(api(`/documents/${scanId}/pages/1/image`));
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["cache-control"]).toContain("no-store");
    expect(img.rawPayload.subarray(1, 4).toString()).toBe("PNG");
    // A new image (re-encoded, no test text riding along), never the uploaded file.
    expect(img.rawPayload.equals(originalBytes)).toBe(false);
    expect(img.rawPayload.includes(Buffer.from("eigen-fake-text"))).toBe(false);

    expect(
      (await co.agent2.browser.get(api(`/documents/${scanId}/pages/1/image`))).statusCode,
    ).toBe(404);
    expect(
      (await other.owner.browser.get(api(`/documents/${scanId}/pages/1/image`))).statusCode,
    ).toBe(404);
    expect(
      (await co.agent1.browser.get(api(`/documents/${scanId}/pages/9/image`))).statusCode,
    ).toBe(404);
  });

  it("a page image whose stored file is gone says so (410), not a server error", async () => {
    const id = (
      await uploadAndProcess(co.agent1.browser, co.orgId, "15-encumbrance-certificate-en.pdf", {
        dealId,
      })
    ).id;
    rmSync(join(tmpdir(), "eigen-api-test-documents", "orgs", co.orgId, "documents", id, "pages"), {
      recursive: true,
      force: true,
    });
    const res = await co.agent1.browser.get(api(`/documents/${id}/pages/1/image`));
    expect(res.statusCode).toBe(410);
    expect(errorCode(res)).toBe("DOCUMENT_FILE_MISSING");
  });

  it("an identity document's page image needs documents.view_identity", async () => {
    // The Aadhaar specimen uploaded above (a second upload would be a duplicate).
    const id = await t.db.withOrg(co.orgId, (tx) =>
      tx.document.findFirstOrThrow({ where: { sensitivity: "IDENTITY", duplicateOfId: null } }),
    );
    expect((await co.owner.browser.get(api(`/documents/${id.id}/pages/1/image`))).statusCode).toBe(
      200,
    );
    expect(
      (await co.manager.browser.get(api(`/documents/${id.id}/pages/1/image`))).statusCode,
    ).toBe(404);
  });

  it("the download is always the generated masked PDF, never the original file", async () => {
    const { url } = expectStatus(
      await co.agent1.browser.post(api(`/documents/${scanId}/download-link`), {}),
      200,
    ) as { url: string };
    const res = await co.agent1.browser.get(url.slice(url.indexOf("/api/v1/")));
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain(".pdf");
    expect(res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect(res.rawPayload.includes(originalBytes.subarray(0, 64))).toBe(false);
  });

  it("nobody can open an original unless it is kept with a reason AND they may see identity documents; each opening is audited", async () => {
    // Not kept (the default): nobody, not even the owner.
    expect(errorCode(await co.owner.browser.post(api(`/documents/${scanId}/original`), {}))).toBe(
      "ORIGINAL_NOT_AVAILABLE",
    );
    // Kept with a reason, from now on.
    expectStatus(
      await co.owner.browser.patch(api("/documents/settings"), {
        keepOriginals: true,
        keepOriginalsReason: "Bank asks for the original scans of loan files",
      }),
      200,
    );
    const scan = await uploadAndProcess(co.agent1.browser, co.orgId, "05-sale-deed-mr-scan.png", {
      dealId,
    });
    // An agent (no documents.view_identity) is refused, and cannot see the button.
    expect(
      (await co.agent1.browser.post(api(`/documents/${scan.id}/original`), {})).statusCode,
    ).toBe(403);
    const agentView = expectStatus(await co.agent1.browser.get(api(`/documents/${scan.id}`)), 200);
    expect(agentView.originalViewable).toBe(false);
    // The owner may: the exact uploaded file, recorded in the activity and the audit log.
    const ownerView = expectStatus(await co.owner.browser.get(api(`/documents/${scan.id}`)), 200);
    expect(ownerView.originalViewable).toBe(true);
    const res = await co.owner.browser.post(api(`/documents/${scan.id}/original`), {});
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.rawPayload.equals(readFileSync(join(FIXTURES, "05-sale-deed-mr-scan.png")))).toBe(
      true,
    );
    const audit = await t.db.withOrg(co.orgId, (tx) =>
      Promise.all([
        tx.documentActivity.count({ where: { documentId: scan.id, action: "ORIGINAL_VIEWED" } }),
        tx.outboxEvent.count({
          where: {
            type: "document.original_viewed",
            payload: { path: ["documentId"], equals: scan.id },
          },
        }),
      ]),
    );
    expect(audit).toEqual([1, 1]);
    // Another company: not found.
    expect(
      (await other.owner.browser.post(api(`/documents/${scan.id}/original`), {})).statusCode,
    ).toBe(404);
    // Keeping switched off again: refused at once.
    expectStatus(
      await co.owner.browser.patch(api("/documents/settings"), { keepOriginals: false }),
      200,
    );
    expect(errorCode(await co.owner.browser.post(api(`/documents/${scan.id}/original`), {}))).toBe(
      "ORIGINAL_NOT_AVAILABLE",
    );
  });
});
