import {
  defineConfig,
  devices,
  type PlaywrightTestConfig,
} from "@playwright/test";

type BrowserSuiteOptions = {
  baseURL: string;
  command: string;
  readinessPath: string;
  reportName: string;
  reuseExistingServer: boolean;
  testIgnore?: PlaywrightTestConfig["testIgnore"];
  testMatch?: PlaywrightTestConfig["testMatch"];
};

export function createBrowserSuite({
  baseURL,
  command,
  readinessPath,
  reportName,
  reuseExistingServer,
  testIgnore,
  testMatch,
}: BrowserSuiteOptions) {
  const isCI = Boolean(process.env.CI);

  return defineConfig({
    testDir: "./e2e",
    ...(testIgnore === undefined ? {} : { testIgnore }),
    ...(testMatch === undefined ? {} : { testMatch }),
    fullyParallel: true,
    forbidOnly: isCI,
    failOnFlakyTests: isCI,
    retries: isCI ? 2 : 0,
    ...(isCI ? { workers: 1 } : {}),
    outputDir: `test-results/${reportName}`,
    reporter: isCI
      ? [
          ["github"],
          [
            "html",
            {
              open: "never",
              outputFolder: `playwright-report/${reportName}`,
            },
          ],
        ]
      : [
          ["list"],
          [
            "html",
            {
              open: "never",
              outputFolder: `playwright-report/${reportName}`,
            },
          ],
        ],
    use: {
      baseURL,
      colorScheme: "light",
      screenshot: "only-on-failure",
      trace: isCI ? "on-first-retry" : "retain-on-failure",
    },
    projects: [
      {
        name: "chromium",
        use: {
          ...devices["Desktop Chrome"],
          channel: "chromium",
        },
      },
    ],
    webServer: {
      command,
      url: `${baseURL}${readinessPath}`,
      reuseExistingServer,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
      gracefulShutdown: { signal: "SIGTERM", timeout: 500 },
    },
  });
}
