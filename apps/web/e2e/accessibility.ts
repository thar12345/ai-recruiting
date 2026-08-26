import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

const wcagTags = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
];

type AccessibilityOptions = {
  attachmentName: string;
  include?: string;
  page: Page;
  testInfo: TestInfo;
};

export async function expectNoAccessibilityViolations({
  attachmentName,
  include,
  page,
  testInfo,
}: AccessibilityOptions) {
  const builder = new AxeBuilder({ page }).withTags(wcagTags);

  if (include) {
    builder.include(include);
  }

  const results = await builder.analyze();

  if (results.violations.length > 0) {
    await testInfo.attach(attachmentName, {
      body: JSON.stringify(results, null, 2),
      contentType: "application/json",
    });
  }

  expect(results.violations).toEqual([]);
}
