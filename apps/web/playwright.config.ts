import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3100";

export default createBrowserSuite({
  baseURL,
  command:
    "pnpm build && pnpm exec next start --hostname 127.0.0.1 --port 3100",
  readinessPath: "/api/health",
  reportName: "production",
  testIgnore: [
    "**/*.dev.spec.ts",
    "**/campaign-release-admission.spec.ts",
    "**/publish-candidates.spec.ts",
  ],
});
