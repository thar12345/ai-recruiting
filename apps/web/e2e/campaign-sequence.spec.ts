import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { createOutreachFixture } from "./outreach-fixture";

const outreach = englishMessages.Product.Outreach;
const sequence = outreach.sequence;

/**
 * Wait for the Outreach tab to be in the live document, then scope to it.
 *
 * `page.goto` resolves on `load`, and at that moment the tab's markup can still
 * be sitting in React's hidden streaming container rather than in the page:
 * throttled locally, the status pill's ancestry at the load event reads
 * `body > div#S:1[hidden] > section > ... > span[data-slot=badge]`, and only
 * later `body > div[data-slot=sidebar-wrapper] > main > section > ...`.
 * Playwright's text engine reads text through `display: none` -- it skips only
 * script, style and head -- while its role engine excludes hidden subtrees, so
 * a page-wide text locator can resolve against the staged copy while a
 * role-scoped one cannot. A strict-mode violation is thrown from the injected
 * script rather than polled, so it is never retried and the first resolution
 * decides the test.
 *
 * `toHaveCount` is retried and is not strict, so waiting on the landmark here
 * is what makes the assertions below deterministic rather than merely
 * unambiguous.
 *
 * What is still unexplained: CI resolved that page-wide locator to two pills at
 * once, one inside the landmark and one outside it. The steady state is one --
 * the failure artefact's own page snapshot and screenshot each show one, and
 * rendering the whole Outreach screen finds one -- so the card is not rendering
 * its status twice. The second node was this same pill: byte-identical badge
 * markup carrying `data-variant="warning"` and content. That rules out Next's
 * empty route announcer and the Role Brain diff's "Needs review", which is a
 * different route and never a warning badge. Streaming moves nodes rather than
 * copying them, though, and 11 local runs at up to 24x CPU throttling on a
 * throttled network, sampling once per task from before the first byte, never
 * observed two. So the second copy's origin is recorded here rather than known.
 */
async function outreachTab(page: Page): Promise<Locator> {
  const tab = page.getByRole("region", { name: outreach.title, exact: true });
  await expect(tab).toHaveCount(1);
  return tab;
}

/**
 * PRD V1-SCR-10's Sequence card, decided by rows. The stored copy and the
 * stored sending setup are read by two loaders, so these cases assert that the
 * card says what the database holds and that neither half hides the other.
 */
test.describe("the Role's campaign sequence", () => {
  test("says nothing has been written for a Role with no copy", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "warming",
      syntheticSession.ids.memberId,
    );
    const response = await page.goto(`/roles/${fixture.roleId}/outreach`);
    const tab = await outreachTab(page);

    expect(response?.status()).toBe(200);
    await expect(
      tab.getByText(sequence.summary.notWritten, { exact: true }),
    ).toBeVisible();
    await expect(
      tab.getByText(sequence.empty.description, { exact: true }),
    ).toBeVisible();

    // PRD V1-OUT-27: nothing is written against a Brain nobody approved, and
    // the fixture leaves the Role's Brain a draft.
    await expect(
      tab
        .locator('[data-slot="card"]')
        .filter({
          has: page.getByRole("button", { name: sequence.toggle, exact: true }),
        })
        .getByText(sequence.brainLocked.title, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-empty-axe-results",
      page,
      testInfo,
    });
  });

  // PRD V1-OUT-8/28/32. The stored steps come back in day order with a subject
  // on the first alone, and the version the client has not seen reads as
  // unreviewed however many steps it holds.
  test("reads a stored sequence back off the same route", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
    );
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const tab = await outreachTab(page);

    await expect(
      tab.getByText("3 steps · day 0, 3, and 7 · not client-reviewed", {
        exact: true,
      }),
    ).toBeVisible();
    // One state, one pill: a second would be duplicated meaning on screen and a
    // repeated announcement, so the count is asserted rather than the first
    // match taken.
    const status = tab.getByText(sequence.statuses.needsReview, {
      exact: true,
    });
    await expect(status).toHaveCount(1);
    await expect(status).toBeVisible();

    const steps = tab.getByRole("listitem").filter({ hasText: "Step " });
    await expect(steps).toHaveCount(3);
    await expect(steps.first()).toContainText("Day 0");
    await expect(steps.first()).toContainText("Subject: quick one, ");
    await expect(steps.nth(1)).toContainText(sequence.steps.inheritedSubject);
    await expect(steps.nth(2)).toContainText("Day 7");

    await expectNoAccessibilityViolations({
      attachmentName: "campaign-sequence-stored-axe-results",
      page,
      testInfo,
    });
  });

  test("renders the collapsed line legibly at a narrow viewport", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createOutreachFixture(
      "published",
      syntheticSession.ids.memberId,
    );
    await page.setViewportSize({ height: 800, width: 320 });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const tab = await outreachTab(page);

    const status = tab.getByText(sequence.statuses.needsReview, {
      exact: true,
    });
    await expect(status).toHaveCount(1);
    await expect(status).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(overflow).toBeLessThanOrEqual(320);
  });
});
