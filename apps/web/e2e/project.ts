import type { TestInfo } from "@playwright/test";

export function requireProjectBaseUrl(testInfo: TestInfo) {
  const { baseURL } = testInfo.project.use;

  if (baseURL === undefined) {
    throw new Error("The Playwright project must define a base URL.");
  }

  return baseURL;
}
