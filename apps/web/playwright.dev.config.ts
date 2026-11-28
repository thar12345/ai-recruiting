import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3101";

// The Triage inbox gate is pinned off, whatever `.env.local` opens: only the
// Triage suite's server draws the inbox and reads its badge.
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next dev --hostname 127.0.0.1 --port 3101",
  environment: { HEYREACH_MANUAL_REPLY_ENABLED: "", TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/dev/design-system",
  reportName: "development",
  testMatch: "**/*.dev.spec.ts",
});
