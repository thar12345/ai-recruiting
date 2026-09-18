import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3100";

// Starts an existing production build. Every caller builds first (the web
// `test:e2e:production` script and root `test:integration`), because a cold
// `next build` alone reached Playwright's two-minute server-startup budget.
// The Triage inbox gate is pinned off so `app.spec.ts` proves the unavailable
// boundary whatever a developer's `.env.local` opens; the Triage suite owns
// the gate-on server.
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3100",
  environment: { TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/api/health",
  reportName: "production",
  testIgnore: [
    "**/*.dev.spec.ts",
    "**/campaign-release-admission.spec.ts",
    "**/campaign-client-review.spec.ts",
    "**/campaign-resume-reflow.spec.ts",
    "**/publish-candidates.spec.ts",
    "**/triage-*.spec.ts",
  ],
});
