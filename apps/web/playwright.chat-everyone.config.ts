import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * The chat for every active Member. The switch is a row in the database that
 * every server and every spec reads, not an environment variable, so a spec
 * that turns it on would give any suite running beside it a different product:
 * the Members of the old Sourcing tab specs would land on `/chat`. This suite
 * runs alone, after the others have stopped. Its setup turns the switch on and
 * its teardown turns it off, and `pnpm local:setup` resets it as well. It
 * reuses 3102 because `authenticated-test` admits no other origin, and it
 * starts the build `test:e2e` already made rather than building again: run
 * `pnpm --workspace-root run build:test` first when invoking it alone.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: { TRIAGE_INBOX_ENABLED: "" },
  globalSetup: "./e2e/chat-everyone-setup.ts",
  globalTeardown: "./e2e/chat-everyone-teardown.ts",
  readinessPath: "/api/health",
  reportName: "chat-everyone",
  testMatch: "**/chat-everyone.spec.ts",
});
