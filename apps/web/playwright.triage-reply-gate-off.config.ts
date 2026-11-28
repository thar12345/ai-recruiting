import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * The configuration Triage ships in first: the inbox and the classifier open,
 * `TRIAGE_REPLY_SEND_ENABLED` off. A gate is the server process's environment,
 * so the mixed state cannot share a server with the Triage suite, which pins
 * every gate on, or with the production suite, which pins the inbox off. It
 * reuses 3102 once those have stopped, because `authenticated-test` admits no
 * other origin, and it starts the build `test:e2e` already made rather than
 * building again: run `pnpm --workspace-root run build:test` first when
 * invoking it alone.
 *
 * `TRIAGE_REPLY_SEND_ENABLED` is already blank in
 * `PROVIDER_FREE_TEST_OVERRIDES`; it is repeated here because it is the one
 * fact this suite exists to hold.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: {
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    TRIAGE_CLASSIFIER_ENABLED: "1",
    TRIAGE_INBOX_ENABLED: "1",
    TRIAGE_REPLY_SEND_ENABLED: "",
  },
  readinessPath: "/api/health",
  reportName: "triage-reply-gate-off",
  testMatch: "**/triage-reply-gate-off.spec.ts",
});
