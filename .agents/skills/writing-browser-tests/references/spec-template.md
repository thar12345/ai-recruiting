# Spec template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```ts
// Shaped after the Sourcing tab's candidate-card spec ("approves and rejects
// from a card ..." and the dark-mode phone-width test), which was deleted with
// that surface. The same checks run on a surface that still exists in
// apps/web/e2e/role-candidates.spec.ts.
//
// Imports below resolve from this folder so the file type-checks in place.
// When you copy it to apps/web/e2e/<name>.spec.ts, change
//   "../../../../e2e/"     -> "./"
//   "../../../../messages/" -> "../messages/"
// and replace the sourcing helpers with your own fixture.

import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { expectNoAccessibilityViolations } from "../../../../e2e/accessibility";
import { test } from "../../../../e2e/authenticated-test";
import {
  createSourcingFixture,
  readCandidateApprovalFootprint,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "../../../../e2e/sourcing-fixture";
import englishMessages from "../../../../messages/en.json";

// Copy comes from the catalog, never from a literal.
const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const approvedStatus = sourcing.results.candidateStatus.approved;

const oneFilterSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

function plain(rank: number): SourcingRunResultFixtureRow {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Founding AE",
    fullName: `Candidate ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/candidate-${rank}`,
    profileSchemaVersion: 4,
    providerRank: rank,
  };
}

/** Reach the state through the real product control, not a shortcut. */
async function seedApprovedRole(
  page: Page,
  roleId: string,
  memberId: string,
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    oneFilterSpec,
    "Current title includes Founding Account Executive",
    "No ranking criteria yet.",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

/** Wait on the response that proves the write, instead of sleeping. */
async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.run.run }).click();
  expect((await actionResponse).ok()).toBe(true);
}

function candidateCard(page: Page, name: string): Locator {
  return page.getByRole("article", { name, exact: true });
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Attached images are the PR's "Visual evidence". */
async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ fullPage: true, path });
  await testInfo.attach(name, { contentType: "image/png", path });
}

test.describe("the Sourcing tab's card view", () => {
  test("approves from a card, stores the decision and keeps focus in the card", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    // A fresh Company and Role per test, owned by the synthetic Member.
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [plain(1), plain(2)]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/sourcing?resultsView=cards`);

    const before = await readCandidateApprovalFootprint(fixture.roleId);
    const first = candidateCard(page, "Candidate 1");
    await first.getByRole("button", { name: decision.approve }).click();
    await expect(
      first.getByText(approvedStatus, { exact: true }),
    ).toBeVisible();
    await expect(first.getByRole("status")).toBeFocused();

    // Persistence is proved against the stored rows, not only the screen.
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual({
      enrichmentOutbox: before.enrichmentOutbox,
      memberships: before.memberships,
      ready: before.ready + 1,
      reviewActions: before.reviewActions + 1,
    });

    await page.reload();
    await expect(
      candidateCard(page, "Candidate 1").getByText(approvedStatus, {
        exact: true,
      }),
    ).toBeVisible();

    await attachScreenshot(page, testInfo, "feature-desktop");
    await page.setViewportSize({ width: 320, height: 900 });
    await noHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "feature-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "feature-320");
  });
});

test.describe("the same view in dark mode at phone width", () => {
  test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } });

  test("stays readable", async ({ page, syntheticSession }, testInfo) => {
    // Add `await page.emulateMedia({ reducedMotion: "reduce" })` when the
    // story has motion (see apps/web/e2e/heyreach-export.spec.ts).
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [plain(1)]);
    await page.goto(`/roles/${fixture.roleId}/sourcing?resultsView=cards`);

    await expect(candidateCard(page, "Candidate 1")).toBeVisible();
    await noHorizontalOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "feature-dark-320-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "feature-dark-320");
  });
});
```
