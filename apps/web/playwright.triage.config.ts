import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * The Triage tab with its gates open. A gate is the server process's
 * environment, so this cannot share a server with the production suite, which
 * proves the gate-off boundary, or with the sending-release suite, whose
 * environment is pinned to its own admission flag. It reuses that suite's
 * port once it has stopped, so no new origin is admitted, and it starts the
 * build `test:e2e` already made rather than building again: run
 * `pnpm --workspace-root run build:test` first when invoking it alone.
 * createBrowserSuite blanks `OPENAI_API_KEY` and every provider gate first; no
 * worker runs, so a Classify again request is stored and never executed, and
 * `TRIAGE_REPLY_SEND_ENABLED` here opens Reply in the web runtime alone: a
 * queued send is settled by the spec through the worker login, never sent.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: {
    // LinkedIn manual reply stays closed: its spec proves the truthful
    // "not available yet" state, and nothing can be queued behind it.
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    TRIAGE_CLASSIFIER_ENABLED: "1",
    TRIAGE_INBOX_ENABLED: "1",
    TRIAGE_REPLY_SEND_ENABLED: "1",
  },
  readinessPath: "/api/health",
  reportName: "triage",
  // The mixed gate state needs the opposite environment; it has its own suite.
  testIgnore: ["**/triage-reply-gate-off.spec.ts"],
  testMatch: "**/triage-*.spec.ts",
});
