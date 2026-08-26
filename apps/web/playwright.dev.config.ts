import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3101";

export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next dev --hostname 127.0.0.1 --port 3101",
  readinessPath: "/dev/design-system",
  reportName: "development",
  reuseExistingServer: !process.env.CI,
  testMatch: "**/*.dev.spec.ts",
});
