import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  appendConcurrentStrategyVersion,
  createSourcingFixture,
  seedSourcingStrategy,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

const twoTitlesSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze([
        "Founding Account Executive",
        "Account Executive",
      ]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

const concurrentSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Priya Raman"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/**
 * PRO-252 (F2). The Sourcing tab against real rows: the stored strategy, not a
 * fixture, and removing a chip appends an immutable version that survives
 * reload. The run stays disabled and honest; approval is exercised end to end
 * in `sourcing-approval.spec.ts` (F5).
 */
test.describe("the Sourcing tab's stored strategy", () => {
  test("shows an honest empty state for a Role with no strategy yet", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const response = await page.goto(`/roles/${fixture.roleId}/sourcing`);
    expect(response?.status()).toBe(200);

    await expect(
      page.getByText(sourcing.strategy.filtersEmptyDescription, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Remove /u })).toHaveCount(
      0,
    );
    // The Role Brain is approved, so the composer is live even with no chat
    // history yet; there is nothing to approve until a strategy has a
    // filter, and running a search remains disabled, honest until F6 lands.
    await expect(
      page.getByText(sourcing.chat.emptyState, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel(sourcing.chat.inputLabel, { exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByText(sourcing.approval.blocked.emptyStrategy, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.notApproved, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-empty-state-axe-results",
      page,
      testInfo,
    });
  });

  test("renders the stored chips server-side", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.strategy.groups.currentTitle, { exact: true }),
    ).toBeVisible();
  });

  test("removing a chip saves a version that survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: "Remove Account Executive" })
      .click();

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Version 2/u)).toBeVisible();
  });

  test("a concurrent save is refused and the tab shows fresh chips", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();

    // Another tab's save lands first, while this one still holds the stale
    // version and lock it loaded with.
    await appendConcurrentStrategyVersion(
      fixture.roleId,
      fixture.memberId,
      concurrentSpec,
      "Current title includes Priya Raman",
      "No ranking criteria yet.",
      "Replaced the search entirely",
    );

    await page
      .getByRole("button", { name: "Remove Founding Account Executive" })
      .click();

    await expect(
      page
        .getByRole("alert")
        .getByText(sourcing.actionFeedback.conflict, { exact: true }),
    ).toBeVisible();
    // The refresh the conflict triggers shows the version that actually won
    // the race, not the one this tab tried to save over it.
    await expect(page.getByText("Priya Raman", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toHaveCount(0);
  });

  test("issues no network requests while idle", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();

    // A production Link can prefetch this same pathname at any moment, which is
    // not the poll this test forbids, so the shared oracle classifies each RSC
    // request instead of counting every one of them.
    let refreshes = 0;
    page.on("request", (request) => {
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/sourcing`,
      );
      if (described?.kind === "refresh") {
        refreshes += 1;
      }
    });
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(0);
  });
});
