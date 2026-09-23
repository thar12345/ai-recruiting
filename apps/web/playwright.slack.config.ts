import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * The Company and Settings Slack cards plus Triage delivery state with the
 * client-approval and Triage gates open. Gates belong to the server, so
 * this cannot share a server with the production suite, which proves the
 * gate-off boundary in `company-slack-channel-gate-off.spec.ts`. It reuses
 * the Triage suites' port once they have stopped, so no new origin is
 * admitted, and starts the build `test:e2e` already made: run
 * `pnpm --workspace-root run build:test` first when invoking it alone.
 * createBrowserSuite blanks every provider key first; the two Slack secrets
 * are the local placeholders the config accepts, no worker runs, and a
 * request the card records is stored and never executed, so nothing reaches
 * Slack.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: {
    SLACK_BOT_TOKEN: "fake-local-only",
    SLACK_CLIENT_APPROVAL_ENABLED: "1",
    SLACK_SIGNING_SECRET: "fake-local-only",
    TRIAGE_INBOX_ENABLED: "1",
  },
  readinessPath: "/api/health",
  reportName: "slack",
  testMatch: [
    "**/company-slack-channel.spec.ts",
    "**/slack-submission-delivery.spec.ts",
  ],
});
