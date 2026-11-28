import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * LinkedIn sender Tasks open when the web server has a HeyReach key and
 * workspace (the read-only condition the worker observes sender health
 * under), and every other suite's server has both blank, so this cannot share
 * a server. Both values are local placeholders: nothing in the spec reaches a
 * HeyReach call, `HEYREACH_CONNECTION_ENABLED` stays blank so no positive
 * provider mutation is reachable, and the Slack and Triage gates stay closed,
 * so Tasks is open only through LinkedIn. It reuses 3102 once the other
 * shared-port suites have stopped and starts the build `test:e2e` already
 * made: run `pnpm --workspace-root run build:test` first when invoking it
 * alone.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: {
    HEYREACH_API_KEY: "fake-local-only",
    HEYREACH_WORKSPACE_ID: "900000000000000001",
    HEYREACH_CONNECTION_ENABLED: "",
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    SLACK_CLIENT_APPROVAL_ENABLED: "",
    TRIAGE_INBOX_ENABLED: "",
  },
  readinessPath: "/api/health",
  reportName: "linkedin-tasks",
  testMatch: "**/linkedin-sender-tasks.spec.ts",
});
