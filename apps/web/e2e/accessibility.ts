import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

export const accessibilityRuleGroups = {
  foundational: ["wcag2a", "wcag2aa"],
  additional: ["wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
};

const wcagTags = Object.values(accessibilityRuleGroups).flat();

const animationSettleTimeoutMs = 1_000;
const headQuietMs = 150;
const headSettleTimeoutMs = 2_000;

type AccessibilityOptions = {
  allowPageWithoutHeading?: boolean;
  attachmentName: string;
  include?: string;
  page: Page;
  ruleGroup?: keyof typeof accessibilityRuleGroups;
  testInfo: TestInfo;
};

export async function expectNoAccessibilityViolations({
  allowPageWithoutHeading,
  attachmentName,
  include,
  page,
  ruleGroup,
  testInfo,
}: AccessibilityOptions) {
  // A scan right after a load can run before the page's heading is in the
  // document, which axe reports as a missing level-one heading. The check is
  // on the DOM because a modal hides the page behind it from the role tree.
  if (!allowPageWithoutHeading) {
    await expect(page.locator("h1").first()).toBeAttached();
  }

  // A server action's answer re-renders the page and swaps the title node, which
  // can be missing for a moment after the answer shows, so a scan that starts on
  // the answer can find no title. The scan waits for a title, then for the head
  // to be quiet, for at most a bounded time because a polling page keeps
  // refreshing, and for the title again in case the swap came after the quiet.
  await expect(page).toHaveTitle(/\S/u);
  await page.evaluate(
    ({ quietMs, timeoutMs }) =>
      new Promise<void>((resolve) => {
        let quiet = setTimeout(done, quietMs);
        const limit = setTimeout(done, timeoutMs);
        const observer = new MutationObserver(() => {
          clearTimeout(quiet);
          quiet = setTimeout(done, quietMs);
        });
        function done() {
          clearTimeout(quiet);
          clearTimeout(limit);
          observer.disconnect();
          resolve();
        }
        observer.observe(document.head, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      }),
    { quietMs: headQuietMs, timeoutMs: headSettleTimeoutMs },
  );
  await expect(page).toHaveTitle(/\S/u);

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

  // Passing-node selectors are expensive on long pages; every violation keeps
  // its complete node details while all selected rules still run.
  const builder = new AxeBuilder({ page })
    .options({ resultTypes: ["violations"] })
    .withTags(
      ruleGroup === undefined ? wcagTags : accessibilityRuleGroups[ruleGroup],
    );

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
