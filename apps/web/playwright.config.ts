import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3100";

// Starts an existing production build. Every caller builds first (the web
// `test:e2e:production` script and root `test:integration`), because a cold
// `next build` alone reached Playwright's two-minute server-startup budget.
// The Triage inbox gate is pinned off so `app.spec.ts` proves the unavailable
// boundary whatever a developer's `.env.local` opens; the Triage suite owns
// the gate-on server. The Slack client-approval gate is blank the same way,
// so `company-slack-channel-gate-off.spec.ts` proves that boundary here and
// the Slack suite owns the gate-on stories.
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3100",
  environment: { TRIAGE_INBOX_ENABLED: "" },
  readinessPath: "/api/health",
  reportName: "production",
  testIgnore: [
    "**/*.dev.spec.ts",
    // Spends provider budget through locally started workers; only
    // playwright.live-sourcing.config.ts selects it.
    "**/*.live.spec.ts",
    "**/campaign-release-admission.spec.ts",
    "**/campaign-client-review.spec.ts",
    "**/campaign-resume-reflow.spec.ts",
    "**/company-slack-channel.spec.ts",
    "**/slack-submission-delivery.spec.ts",
    "**/slack-phase1-journey.spec.ts",
    "**/slack-phase2-journey.spec.ts",
    "**/slack-phase3-journey.spec.ts",
    "**/slack-tasks.spec.ts",
    "**/publish-candidates.spec.ts",
    "**/triage-*.spec.ts",
  ],
});
