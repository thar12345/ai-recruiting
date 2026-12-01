import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingApprovalFixture,
  type AutonomousSourcingApprovalFixture,
} from "./autonomous-sourcing-approval-fixture";
import {
  createAutonomousSourcingCompaniesFixture,
  type AutonomousSourcingCompaniesFixture,
} from "./autonomous-sourcing-cycle-fixture";
import {
  archiveRole,
  insertMarketTarget,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark, workspaceMain } from "./landmarks";
import {
  deleteMarketCompanies,
  insertMarketCompanyForTarget,
  insertMarketSignal,
  readTargetProviderId,
} from "./market-signals-fixture";

const role = englishMessages.Product.AutonomousSourcing.role;
const companies = role.companies;
const marketCopy = englishMessages.Product.MarketSignals;
const notFoundCopy = englishMessages.AppState.notFound;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  fixture: AutonomousSourcingCompaniesFixture;
}>({
  fixture: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingCompaniesFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;

const companiesLink = (page: Page): Locator =>
  page
    .getByRole("navigation", { name: role.nav.label })
    .getByRole("link", { exact: true, name: role.nav.companies });

const list = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: companies.tableLabel });

/** The rows of the list, after its header row. */
const rows = (page: Page): Locator =>
  list(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell") });

async function openCompanies(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/companies`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expectHydrated(companiesLink(page));
}

async function expectNoOverflow(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("the Companies section of a Role", () => {
  test("lists every company in the planner's order with its group, reason and status as text", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.listRole);

    await expect(companiesLink(page)).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByText(companies.description, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.engineOff.title, { exact: true }),
    ).toHaveCount(0);
    await expect(
      list(page).getByRole("columnheader").allTextContents(),
    ).resolves.toEqual([
      companies.columns.position,
      companies.columns.company,
      companies.columns.group,
      companies.columns.reason,
      companies.columns.status,
      companies.columns.actions,
    ]);
    const names = fixture.listedNames;
    await expect(rows(page)).toHaveCount(6);
    const order = [
      names.pinned,
      names.searched,
      names.notSearched,
      names.notIdentified,
      names.waiting,
      names.excluded,
    ];
    for (const [index, name] of order.entries()) {
      const row = rows(page).nth(index);
      await expect(row.getByRole("cell").nth(0)).toHaveText(String(index + 1));
      await expect(row.getByRole("cell").nth(1)).toContainText(name);
    }

    // The pinned company leads, and says so in a word.
    const pinned = rows(page).nth(0);
    await expect(pinned).toContainText(companies.badges.pinned);
    await expect(pinned).toContainText(companies.groups.mentioned);
    await expect(pinned).toContainText(names.pinned);
    await expect(pinned).toContainText(companies.status.notSearched);

    // A search that finished says which cycle and how many profiles it found.
    await expect(rows(page).nth(1)).toContainText(
      companies.status.searched
        .replace("{cycle, number, integer}", "1")
        .replace(
          "{profiles, plural, =0 {no profiles found} one {# profile found} other {# profiles found}}",
          "12 profiles found",
        ),
    );

    // Two groups listed one company: both show, each with its own reason.
    const twoGroups = rows(page).nth(2);
    await expect(twoGroups).toContainText(companies.groups.mentioned);
    await expect(twoGroups).toContainText(companies.groups.recommended);
    await expect(twoGroups).toContainText(
      `${companies.groups.mentioned}: ${names.notSearched}`,
    );
    await expect(twoGroups).toContainText(
      `${companies.groups.recommended}: Recommended for payments depth`,
    );

    await expect(rows(page).nth(3)).toContainText(
      `${companies.status.notIdentified.replace(" {reason}", "")} ${companies.reasons.no_match}`,
    );
    await expect(rows(page).nth(4)).toContainText(
      companies.status.awaitingLookup,
    );
    await expect(rows(page).nth(5)).toContainText(companies.badges.removed);
    await expect(rows(page).nth(5)).toContainText(companies.status.removed);
  });

  test("shows the engine-off note above the list when autonomous sourcing is off", async ({
    fixture,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.offRole);

    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.description, { exact: true }),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    const note = await page
      .getByRole("alert")
      .getByText(companies.engineOff.title, { exact: true })
      .boundingBox();
    const table = await list(page).boundingBox();
    expect(note).not.toBeNull();
    expect(table).not.toBeNull();
    expect(note!.y).toBeLessThan(table!.y);
  });

  test("says no companies yet for a switched-on Role that never ran a cycle", async ({
    fixture,
    page,
  }) => {
    await openCompanies(page, fixture.noCycleRole);

    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.empty.description, { exact: true }),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });

  test("says autonomous sourcing is off, with no list, for a switched-off Role that never ran", async ({
    fixture,
    page,
  }) => {
    await openCompanies(page, fixture.offEmptyRole);

    await expect(
      page.getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(companies.engineOff.description, { exact: true }),
    ).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    await expect(
      page.getByText(companies.empty.title, { exact: true }),
    ).toHaveCount(0);
  });

  for (const [label, roleId] of [
    ["a Role that does not exist", () => randomUUID()],
    ["an id that is not a Role id", () => "not-a-role-id"],
  ] as const) {
    test(`reads ${label} as not found`, async ({ page }) => {
      await page.goto(`${listRoute}/${roleId()}/companies`);

      await expect(page).toHaveTitle(notFoundCopy.documentTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: notFoundCopy.title }),
      ).toBeVisible();
    });
  }

  for (const width of [320, 390] as const) {
    test(`fits a ${width}px phone and has no accessibility violations`, async ({
      fixture,
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 700 });
      await openCompanies(page, fixture.listRole);
      await expect(rows(page)).toHaveCount(6);

      await expectNoOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-companies-phone-${width}`,
        page,
        testInfo,
      });
    });
  }

  for (const width of [320, 390, 1280]) {
    test(`shows a market company and why it was added at ${String(width)}px`, async ({
      fixture,
      page,
    }, testInfo) => {
      try {
        await insertMarketTarget(fixture.noCycleRole.roleId, {
          domain: "marketco.example.test",
          name: "Quartz Market Synthetic",
          reason: "Software, Fintech",
        });
        await page.setViewportSize({ width, height: 700 });
        await openCompanies(page, fixture.noCycleRole);

        await expect(rows(page)).toHaveCount(1);
        const row = rows(page).nth(0);
        await expect(row.getByRole("cell").nth(1)).toContainText(
          "Quartz Market Synthetic",
        );
        await expect(row.getByRole("cell").nth(2)).toHaveText(
          companies.groups.market,
        );
        // The reason is a sentence, so no meaning rests on the group badge or on colour.
        await expect(row.getByRole("cell").nth(3)).toHaveText(
          companies.marketReason.replace("{reason}", "Software, Fintech"),
        );
        await expect(row.getByRole("cell").nth(4)).toContainText(
          companies.status.notSearched,
        );
        await expectNoOverflow(page);
        await testInfo.attach(
          `autonomous-sourcing-market-reason-${String(width)}`,
          {
            body: await list(page).screenshot(),
            contentType: "image/png",
          },
        );
        await expectNoAccessibilityViolations({
          attachmentName: `autonomous-sourcing-market-reason-${String(width)}`,
          page,
          testInfo,
        });
      } finally {
        // The Roles page lists the first 500 active Roles by Company name and title, and this
        // story needs no Role afterwards, so it archives the four its fixture made and leaves
        // that list as it found it.
        for (const target of [
          fixture.listRole,
          fixture.noCycleRole,
          fixture.offEmptyRole,
          fixture.offRole,
        ]) {
          await archiveRole(target.roleId);
        }
      }
    });
  }

  for (const width of [320, 390, 1280] as const) {
    test(`shows a company's market signals in a disclosure at ${String(width)}px, with the score only when it is open`, async ({
      fixture,
      page,
    }, testInfo) => {
      const name = fixture.listedNames.searched;
      const providerId = await readTargetProviderId(
        fixture.listRole.roleId,
        name,
      );
      const market = await insertMarketCompanyForTarget(providerId, {
        name: `${name} Market`,
        score: 9_860,
      });
      try {
        await insertMarketSignal(market.marketCompanyId, {
          daysAgo: 10,
          kind: "layoffs",
          strength: "high",
        });
        await insertMarketSignal(market.marketCompanyId, {
          daysAgo: 40,
          kind: "stalled_funding",
          news: false,
          strength: "medium",
        });
        await page.setViewportSize({ width, height: 800 });
        await openCompanies(page, fixture.listRole);

        const row = rows(page).filter({ hasText: name });
        const trigger = row.getByRole("button", {
          name: marketCopy.target.trigger.replace("{count, number}", "2"),
        });
        await expect(trigger).toBeVisible();
        await expectHydrated(trigger);
        // Closed, the row never shows the score.
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await expect(row).not.toContainText("Openness score");
        await expect(row).not.toContainText("9,860");
        // The companies no market company matches say so in plain text.
        await expect(
          rows(page).filter({ hasText: fixture.listedNames.pinned }),
        ).toContainText(marketCopy.target.untracked);

        await trigger.click();

        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await expect(row.getByText("Openness score 9,860")).toBeVisible();
        const signals = row.getByRole("list", {
          name: marketCopy.summary.signalsLabel,
        });
        await expect(signals.getByRole("listitem")).toHaveCount(2);
        await expect(signals).toContainText(marketCopy.kinds.layoffs);
        await expect(signals).toContainText(marketCopy.strengths.high);
        await expect(
          signals.getByRole("link", {
            name: "Read on news.example.test (opens in a new tab)",
          }),
        ).toHaveAttribute("target", "_blank");
        await expect(row.locator("form")).toHaveCount(0);
        await expectNoOverflow(page);
        const shot = testInfo.outputPath(
          `autonomous-sourcing-market-signals-${width}.png`,
        );
        await page.screenshot({ fullPage: true, path: shot });
        await testInfo.attach(`autonomous-sourcing-market-signals-${width}`, {
          contentType: "image/png",
          path: shot,
        });
        await expectNoAccessibilityViolations({
          attachmentName: `autonomous-sourcing-market-signals-${width}`,
          page,
          testInfo,
        });
      } finally {
        await deleteMarketCompanies([market]);
        for (const target of [
          fixture.listRole,
          fixture.noCycleRole,
          fixture.offEmptyRole,
          fixture.offRole,
        ]) {
          await archiveRole(target.roleId);
        }
      }
    });
  }

  test("has no accessibility violations at desktop width", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCompanies(page, fixture.listRole);
    await expect(rows(page)).toHaveCount(6);

    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-companies-desktop",
      page,
      testInfo,
    });
  });

  test("has no accessibility violations on the engine-off states at phone width", async ({
    fixture,
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openCompanies(page, fixture.offRole);
    await expect(
      page
        .getByRole("alert")
        .getByText(companies.engineOff.title, { exact: true }),
    ).toBeVisible();
    await expectNoOverflow(page);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-companies-off-phone",
      page,
      testInfo,
    });
  });

  test.describe("in dark mode", () => {
    test.use({ colorScheme: "dark" });

    test("has no accessibility violations", async ({
      fixture,
      page,
    }, testInfo) => {
      await openCompanies(page, fixture.offRole);
      await expect(rows(page)).toHaveCount(2);

      await expectNoAccessibilityViolations({
        attachmentName: "autonomous-sourcing-companies-dark",
        page,
        testInfo,
      });
    });
  });
});

const approvalTest = authenticatedTest.extend<{
  approval: AutonomousSourcingApprovalFixture;
}>({
  approval: async ({ syntheticSession }, provide) => {
    await provide(
      await createAutonomousSourcingApprovalFixture(
        syntheticSession.ids.memberId,
      ),
    );
  },
});

const approvalCopy = companies.approval;

approvalTest.describe("the approval of each company", () => {
  for (const width of [320, 390] as const) {
    approvalTest(
      `shows each company's approval and why a low-approval company was dropped at ${width}px`,
      async ({ approval, page }, testInfo) => {
        await page.setViewportSize({ width, height: 800 });
        await openCompanies(page, approval.role);
        const { names } = approval;

        // The planner's order: the pinned company, then by smoothed approval.
        const order = [
          names.pinnedBelowBar,
          names.untried,
          names.liked,
          names.dropped,
        ];
        await expect(rows(page)).toHaveCount(order.length);
        for (const [index, name] of order.entries()) {
          await expect(
            rows(page).nth(index).getByRole("cell").nth(1),
          ).toContainText(name);
        }

        await expect(
          workspaceMain(page).getByText(
            "Inside a group, companies whose people you approve more often come first. A company that isn't pinned is dropped once it has 10 decisions and under 10% of them are approvals. People the AI rejected aren't counted.",
            { exact: true },
          ),
        ).toBeVisible();

        const row = (name: string) =>
          rows(page).filter({ has: page.getByText(name, { exact: true }) });
        await expect(row(names.liked)).toContainText(
          "3 of 8 approved (37.5%).",
        );
        await expect(row(names.untried)).toContainText(approvalCopy.none);
        await expect(row(names.liked)).toContainText(
          companies.status.searched
            .replace("{cycle, number, integer}", "1")
            .replace(
              "{profiles, plural, =0 {no profiles found} one {# profile found} other {# profiles found}}",
              "8 profiles found",
            ),
        );

        // The dropped company says why, with its own count, and how to bring it back.
        await expect(row(names.dropped)).toContainText(
          "Dropped: under 10% approved after 12 decisions. It won't be searched. Pin it to search it again.",
        );
        await expect(row(names.dropped)).toContainText(
          "0 of 12 approved (0%).",
        );
        await expect(row(names.dropped)).not.toContainText("Not identified");

        await expectNoOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `autonomous-sourcing-companies-approval-${width}`,
          page,
          testInfo,
        });
      },
    );

    approvalTest(
      `keeps a pinned low-approval company searchable and brings a dropped one back when it is pinned at ${width}px`,
      async ({ approval, page }, testInfo) => {
        await page.setViewportSize({ width, height: 800 });
        await openCompanies(page, approval.role);
        const { names } = approval;
        const row = (name: string) =>
          rows(page).filter({ has: page.getByText(name, { exact: true }) });

        // A pinned company below the bar is not dropped, and says it is searched anyway.
        await expect(row(names.pinnedBelowBar)).toContainText(
          companies.badges.pinned,
        );
        await expect(row(names.pinnedBelowBar)).toContainText(
          "0 of 10 approved (0%).",
        );
        await expect(row(names.pinnedBelowBar)).toContainText(
          approvalCopy.pinnedBelowBar,
        );
        await expect(row(names.pinnedBelowBar)).not.toContainText("Dropped");

        // Pinning the dropped company puts it back in the queue at once.
        await page
          .getByRole("button", {
            exact: true,
            name: companies.menu.label.replace("{company}", names.dropped),
          })
          .click();
        await page
          .getByRole("menuitem", { exact: true, name: companies.menu.pin })
          .click();
        await expect(
          page.getByRole("status").filter({
            hasText: companies.edits.pinned.replace("{company}", names.dropped),
          }),
        ).toBeVisible();
        await expect(row(names.dropped)).toContainText(companies.badges.pinned);
        await expect(row(names.dropped)).toContainText(
          approvalCopy.pinnedBelowBar,
        );
        await expect(row(names.dropped)).not.toContainText("Dropped");
        await expect(row(names.dropped)).toContainText(
          companies.status.searched
            .replace("{cycle, number, integer}", "1")
            .replace(
              "{profiles, plural, =0 {no profiles found} one {# profile found} other {# profiles found}}",
              "12 profiles found",
            ),
        );
        await expect(rows(page).first().getByRole("cell").nth(1)).toContainText(
          names.pinnedBelowBar,
        );

        await expectNoOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `autonomous-sourcing-companies-pinned-${width}`,
          page,
          testInfo,
        });
      },
    );
  }
});
