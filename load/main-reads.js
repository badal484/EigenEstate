/* global __ENV, __ITER */
import http from "k6/http";
import { check } from "k6";

const BASE = __ENV.API_URL || "http://127.0.0.1:4000/api/v1";
const COOKIE = __ENV.SESSION_COOKIE || "";

export const options = {
  scenarios: {
    main_reads: {
      executor: "constant-arrival-rate",
      rate: 50,
      timeUnit: "1s",
      duration: "20s",
      preAllocatedVUs: 25,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<300"],
    http_req_failed: ["rate<0.01"],
  },
};

const ENDPOINTS = [
  "/crm/contacts?limit=25",
  "/crm/deals?limit=25",
  "/notify/inbox?limit=25",
  "/notify/messages?limit=25",
  "/documents?limit=25",
  "/reports/sales",
];

export default function () {
  const headers = COOKIE ? { Cookie: `eigen_session=${COOKIE}` } : {};
  const path = COOKIE ? ENDPOINTS[__ITER % ENDPOINTS.length] : "/health";
  const res = http.get(`${BASE}${path}`, { headers });
  check(res, { "status is 200": (r) => r.status === 200 });
}
