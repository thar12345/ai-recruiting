import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * Stored campaign launch, pause, and reviewed resume. createBrowserSuite blanks every
 * provider credential and provider-execution gate first; this suite reopens
 * only the browser/server campaign-control boundary.
 * The package script builds first so compilation cannot consume the bounded
 * server-start budget. The admission gate is enabled only for this runtime,
 * and the Triage inbox gate pinned off whatever `.env.local` opens.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  // HEYREACH_MANUAL_REPLY_ENABLED stays blank from the shared provider-free
  // overrides; this line is pinned verbatim by provider-free-environment.test.
  environment: { SENDING_RELEASE_ENABLED: "1", TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/api/health",
  reportName: "sending-release-admission",
  testMatch: [
    "**/campaign-release-admission.spec.ts",
    "**/campaign-client-review.spec.ts",
    "**/campaign-resume-reflow.spec.ts",
  ],
});
