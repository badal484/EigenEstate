import { writeReport } from "./report.ts";

export default async function globalTeardown() {
  writeReport();
}
