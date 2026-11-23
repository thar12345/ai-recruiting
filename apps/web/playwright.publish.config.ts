import { createBrowserSuite } from "./playwright.shared";

/** Registered in test:e2e, isolated from the real route suites until PUB-10 mounts the dialog. */
export default createBrowserSuite({
  baseURL: "http://127.0.0.1:3120",
  command: "pnpm exec vite --config vite.publish-harness.config.ts",
  // Pinned off like every suite but Triage's, whatever `.env.local` opens.
  environment: { HEYREACH_MANUAL_REPLY_ENABLED: "", TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/",
  reportName: "publish-harness",
  testMatch: "**/publish-candidates.spec.ts",
});
