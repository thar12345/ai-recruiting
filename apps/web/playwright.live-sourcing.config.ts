import { createBrowserSuite } from "./playwright.shared";

// The live attribute check: drives the real Sourcing chat agent and scan
// workers started by hand (the workflows app on 3001 and the Inngest Dev
// Server on 8288), so it spends provider budget. It is excluded from every
// other suite by `testIgnore` in playwright.config.ts and selected only here.
// The web server keeps the provider-free overrides: the browser needs no
// provider key, only the worker does.
export default createBrowserSuite({
  baseURL: "http://127.0.0.1:3100",
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3100",
  environment: { TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/api/health",
  reportName: "live-sourcing",
  testMatch: "**/sourcing-attributes.live.spec.ts",
});
