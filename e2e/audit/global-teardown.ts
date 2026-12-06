import { writeReport } from "./report.ts";

export default async function globalTeardown() {
  const problems = writeReport();
  // CI sets this, so a new problem fails the run; locally the report is enough.
  if (process.env.AUDIT_FAIL_ON_PROBLEMS === "1" && problems > 0) {
    throw new Error(`The app audit found ${problems} problems: see docs/qa/audit-report.md`);
  }
}
