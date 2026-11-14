import {
  defineConfig,
  devices,
  type PlaywrightTestConfig,
} from "@playwright/test";
import { PROVIDER_FREE_TEST_OVERRIDES } from "@provena/config/provider-free-test";

type BrowserSuiteOptions = {
  baseURL: string;
  command: string;
  environment?: Readonly<Record<string, string>>;
  globalSetup?: string;
  globalTeardown?: string;
  readinessPath: string;
  reportName: string;
  testIgnore?: PlaywrightTestConfig["testIgnore"];
  testMatch?: PlaywrightTestConfig["testMatch"];
};

export function createBrowserSuite({
  baseURL,
  command,
  environment,
  globalSetup,
  globalTeardown,
  readinessPath,
  reportName,
  testIgnore,
  testMatch,
}: BrowserSuiteOptions) {
  const isCI = Boolean(process.env.CI);

  return defineConfig({
    testDir: "./e2e",
    ...(globalSetup === undefined ? {} : { globalSetup }),
    ...(globalTeardown === undefined ? {} : { globalTeardown }),
    ...(testIgnore === undefined ? {} : { testIgnore }),
    ...(testMatch === undefined ? {} : { testMatch }),
    fullyParallel: false,
    forbidOnly: isCI,
    failOnFlakyTests: isCI,
    retries: isCI ? 2 : 0,
    workers: 1,
    outputDir: `test-results/${reportName}`,
    reporter: isCI
      ? [
          ["github"],
          ["json", { outputFile: `test-results/${reportName}-timings.json` }],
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
      trace: "off",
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
      env: {
        APP_ORIGIN: baseURL,
        ...PROVIDER_FREE_TEST_OVERRIDES,
        // The chat's paid search can be confirmed in a browser story. This is
        // only the web's statement that workers could run it: `EXA_API_KEY` is
        // blank above and web never sees it, so no worker can spend.
        EXA_SEARCH_AVAILABLE: "1",
        ...environment,
      },
      url: `${baseURL}${readinessPath}`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
      gracefulShutdown: { signal: "SIGTERM", timeout: 500 },
    },
  });
}
