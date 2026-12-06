/* global __ENV */
import http from "k6/http";
import { check } from "k6";

const BASE = __ENV.API_URL || "http://127.0.0.1:4000/api/v1";

export const options = {
  scenarios: {
    public_paths: {
      executor: "constant-arrival-rate",
      rate: 30,
      timeUnit: "1s",
      duration: "15s",
      preAllocatedVUs: 15,
      maxVUs: 50,
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<300"],
  },
};

export default function () {
  const health = http.get(`${BASE}/health`);
  check(health, { "health 200": (r) => r.status === 200 });

  // Public website lead form (honeypot/invalid key returns fast 400/403 without DB write)
  const lead = http.post(
    `${BASE}/public/leads`,
    JSON.stringify({
      siteKey: "load-test",
      name: "Load Buyer",
      phone: "+919876543210",
      website: "bot",
    }),
    { headers: { "content-type": "application/json", origin: "https://example.com" } },
  );
  check(lead, { "lead responded": (r) => [200, 400, 403, 429].includes(r.status) });

  // Public widget config
  const widget = http.get(`${BASE}/public/advisor/config?siteKey=load-test`, {
    headers: { origin: "https://example.com" },
  });
  check(widget, { "widget responded": (r) => [200, 400, 403, 429].includes(r.status) });

  // Billing webhook (rejects unsigned fast with 401/400)
  const hook = http.post(`${BASE}/public/billing/webhooks/razorpay`, "{}", {
    headers: { "content-type": "application/json" },
  });
  check(hook, { "webhook responded": (r) => [200, 400, 401, 403].includes(r.status) });
}
