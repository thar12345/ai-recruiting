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

const animationSettleTimeoutMs = 1_000;

type AccessibilityOptions = {
  allowPageWithoutHeading?: boolean;
  attachmentName: string;
  include?: string;
  page: Page;
  testInfo: TestInfo;
};

export async function expectNoAccessibilityViolations({
  allowPageWithoutHeading,
  attachmentName,
  include,
  page,
  testInfo,
}: AccessibilityOptions) {
  await page.evaluate(async (timeoutMs) => {
    const finiteAnimations = document.getAnimations().filter((animation) => {
      const endTime = animation.effect?.getComputedTiming().endTime;

      return animation.playState === "running" && Number.isFinite(endTime);
    });

    await Promise.race([
      Promise.allSettled(
        finiteAnimations.map((animation) => animation.finished),
      ),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }, animationSettleTimeoutMs);

  const builder = new AxeBuilder({ page }).withTags(wcagTags);

  if (allowPageWithoutHeading) {
    builder.disableRules(["page-has-heading-one"]);
  }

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
