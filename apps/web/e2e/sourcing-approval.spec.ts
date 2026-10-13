import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  actionFooter,
  footerStatus,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  appendConcurrentStrategyVersion,
  createSourcingFixture,
  seedActiveSourcingRun,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  settleSourcingChatTurn,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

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

const changedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Head of Sales"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/**
 * PRO-255 (F5). Approving an exact strategy version, and every way that
 * approval withdraws again without a separate write: a later hand edit, a
 * completed chat turn, and an explicit Undo -- plus the conflict a
 * concurrent write produces and the refusal a running search puts on Undo.
 * Requesting a search itself is PRO-256 (F6); `sourcing-run.spec.ts` owns
 * that acceptance, so this file only asserts Run's disabled/enabled state
 * as approval moves.
 */
test.describe("approving a Role's sourcing strategy", () => {
  test("approves the current version and survives reload, and Run becomes available", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.approval.status.notApproved,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.notApproved, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeDisabled();

    await page.getByRole("button", { name: sourcing.approval.approve }).click();

    // The result is announced by the footer's one status line, which now says
    // who approved; no separate success alert is stacked beside it.
    await expect(footerStatus(page)).toHaveText(/^Approved by /u);
    await expect(actionFooter(page).getByRole("alert")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await expect(page.getByText(/Approved by /u)).toBeVisible();
    await expect(
      page.getByText(sourcing.run.notApproved, { exact: true }),
    ).not.toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeEnabled();

    await page.reload();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await expect(page.getByText(/Approved by /u)).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.footer.runSearch }),
    ).toBeEnabled();
  });

  test("removing a filter chip withdraws approval by arithmetic", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Remove Founding Account Executive" })
      .click();
    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();

    // Nothing cleared the pointer: the new version simply stopped matching
    // it. The last filter is also gone, so approving again is blocked too.
    await expect(
      page.getByText(
        sourcing.approval.status.stale.replace("{version, number}", "1"),
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.approval.approve }),
    ).toBeDisabled();
    await expect(
      page.getByText(sourcing.approval.blocked.emptyStrategy, {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("a settled chat turn with a changed spec withdraws approval through the poll", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();

    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Change the title to Head of Sales",
    );
    // The poller only starts once the server-rendered view already carries a
    // pending turn, following `sourcing-chat.spec.ts`: seeding one behind the
    // browser's back does nothing until a render sees it. The fake clock is
    // installed only after that reload, since it does not survive navigation.
    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(sourcing.chat.thinking.queued, {
        exact: true,
      }),
    ).toBeVisible();
    await page.clock.install();

    await settleSourcingChatTurn(
      turn.jobId,
      changedSpec,
      "Current title includes Head of Sales",
      "No ranking criteria yet.",
      "I changed the title filter to Head of Sales.",
    );

    // The chat polls every two seconds while a turn is active; the new
    // version this settles arrives the same way the reply and chips do.
    await page.clock.runFor(2_100);
    await expect(
      page.getByText("Head of Sales", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        sourcing.approval.status.stale.replace("{version, number}", "1"),
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.approval.approve }),
    ).toBeEnabled();
  });

  test("a concurrent edit is refused as a conflict and the card reflects the winner", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText("Founding Account Executive", {
        exact: true,
      }),
    ).toBeVisible();

    // Another tab's edit lands first, while this one still holds the stale
    // version it read the Approve button against.
    await appendConcurrentStrategyVersion(
      fixture.roleId,
      fixture.memberId,
      changedSpec,
      "Current title includes Head of Sales",
      "No ranking criteria yet.",
      "Changed the title filter",
    );

    await page.getByRole("button", { name: sourcing.approval.approve }).click();

    await expect(
      page
        .getByRole("alert")
        .getByText(sourcing.approval.feedback.conflict, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Head of Sales", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toHaveCount(0);
  });

  test("undoes an approval explicitly", async ({ page, syntheticSession }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();

    await page.getByRole("button", { name: sourcing.approval.undo }).click();

    await expect(footerStatus(page)).toHaveText(
      sourcing.approval.status.notApproved,
    );
    await expect(
      page.getByRole("button", { name: sourcing.approval.approve }),
    ).toBeVisible();
    await expect(actionFooter(page).getByRole("alert")).toHaveCount(0);
  });

  test("disables Undo with its reason while a search is active", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();

    await seedActiveSourcingRun(fixture.roleId, fixture.memberId);
    await page.reload();

    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeDisabled();
    await expect(
      page.getByText(sourcing.approval.blocked.runActive, { exact: true }),
    ).toBeVisible();
  });
});

test.describe("the Sourcing tab's approval card at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("renders without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("button", { name: sourcing.approval.approve }),
    ).toBeVisible();

    // Every enabled control in the pinned footer is a comfortable touch target.
    const targets = await actionFooter(page)
      .locator("button:not(:disabled), a[href]")
      .all();
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-approval-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's approval card at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("passes an accessibility scan once approved", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-approval-desktop-axe-results",
      page,
      testInfo,
    });
  });
});
