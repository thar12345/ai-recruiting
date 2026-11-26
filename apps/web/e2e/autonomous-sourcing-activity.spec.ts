import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import {
  createAutonomousSourcingActivityRole,
  readAutonomousSourcingActivityEvidence,
  type AutonomousSourcingActivityKind,
} from "./autonomous-sourcing-activity-fixture";
import {
  archiveRole,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const role = englishMessages.Product.AutonomousSourcing.role;
const activity = role.activity;
const listRoute = "/beta/autonomous-sourcing";

const test = authenticatedTest.extend<{
  activityRole: (
    kind: AutonomousSourcingActivityKind,
  ) => Promise<AutonomousSourcingRole>;
}>({
  activityRole: async ({ syntheticSession }, provide) => {
    const created: AutonomousSourcingRole[] = [];
    await provide(async (kind) => {
      const target = await createAutonomousSourcingActivityRole(
        syntheticSession.ids.memberId,
        kind,
      );
      created.push(target);
      return target;
    });
    // An archived Role leaves the list the other stories open.
    for (const target of created) await archiveRole(target.roleId);
  },
});

const rolePath = (target: AutonomousSourcingRole) =>
  `${listRoute}/${target.roleId}`;

async function openActivity(page: Page, target: AutonomousSourcingRole) {
  await page.goto(`${rolePath(target)}/activity`);
  await waitForLandmark(
    page.getByRole("heading", { level: 1, name: target.roleTitle }),
  );
  await expect(
    page.getByRole("heading", { level: 2, name: activity.title }),
  ).toBeVisible();
}

async function expectFitsViewport(page: Page) {
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** The first of next month in UTC, as the page words it. */
function resetDate(): string {
  const now = new Date();
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
}

const cyclesTable = (page: Page): Locator =>
  page.getByRole("region", { name: activity.cycles.label }).getByRole("table");
const capInput = (page: Page): Locator =>
  page.getByRole("textbox", { name: activity.cap.label });
const saveButton = (page: Page): Locator =>
  page.getByRole("button", { name: activity.cap.save });

/** Wait on the response that proves the write instead of sleeping. */
async function save(page: Page, target: AutonomousSourcingRole, cap: string) {
  await capInput(page).fill(cap);
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "POST" &&
      new URL(candidate.url()).pathname.startsWith(rolePath(target)),
  );
  await saveButton(page).click();
  expect((await response).ok()).toBe(true);
}

test.describe("a Role's activity and its monthly cap", () => {
  test("lists each cycle's counts and spend as stored", async ({
    activityRole,
    page,
  }, testInfo) => {
    const target = await activityRole("spend");
    await openActivity(page, target);

    const row = cyclesTable(page).getByRole("row").nth(1);
    await expect(row.getByText("Cycle 1")).toBeVisible();
    await expect(
      row.getByText("4 companies planned, 1 search, 30 profiles found"),
    ).toBeVisible();
    await expect(row.getByText("2 judged")).toBeVisible();
    await expect(
      row.getByText("2 shown to Members (2 queued, 0 samples)"),
    ).toBeVisible();
    await expect(
      row.getByText("1 waiting, 0 approved, 1 rejected"),
    ).toBeVisible();
    await expect(row.getByText("$0.02", { exact: true })).toBeVisible();
    await expect(row.getByText("$0.07", { exact: true })).toBeVisible();
    await expect(row.getByText("$0.09", { exact: true })).toBeVisible();
    await expect(row.getByText(activity.cycles.perApprovedNone)).toBeVisible();

    const month = page.getByRole("region", { name: activity.month.heading });
    await expect(
      month.getByText("$0.09", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      month.getByText("$500.00", { exact: true }).first(),
    ).toBeVisible();
    await expect(month.getByText(activity.month.capDefault)).toBeVisible();
    await expect(
      page
        .getByRole("button", { exact: true, name: role.runNow })
        .or(page.getByRole("button", { exact: true, name: role.start })),
    ).toHaveCount(1);
    await expectNoAccessibilityViolations({
      attachmentName: "autonomous-sourcing-activity-desktop",
      page,
      testInfo,
    });
  });

  test("shows an uncalculated cost as unknown, never as $0.00", async ({
    activityRole,
    page,
  }) => {
    const target = await activityRole("unknown");
    await openActivity(page, target);

    const row = cyclesTable(page).getByRole("row").nth(1);
    await expect(row.getByText("Unknown (1 cost)")).toHaveCount(2);
    await expect(
      row.getByText("Counted as $0.014 against the cap"),
    ).toBeVisible();
    await expect(
      row.getByText("Counted as $0.10 against the cap"),
    ).toBeVisible();
    await expect(row.getByText("$0.00", { exact: true })).toHaveCount(0);
    await expect(row.getByText("Unknown (2 costs)")).toBeVisible();
    await expect(
      row.getByText("Counted as $0.114 against the cap"),
    ).toBeVisible();
    const month = page.getByRole("region", { name: activity.month.heading });
    await expect(month.getByText("Unknown (2 costs)").first()).toBeVisible();
  });

  test("shows target list build and company check spend outside cycles", async ({
    activityRole,
    page,
  }) => {
    const target = await activityRole("outside");
    await openActivity(page, target);

    const table = page
      .getByRole("region", { name: activity.other.label })
      .getByRole("table");
    const rows = table.getByRole("row");
    await expect(
      rows.filter({ hasText: activity.other.kinds.target_list_build }),
    ).toContainText("$0.025");
    await expect(
      rows.filter({ hasText: activity.other.kinds.company_check }),
    ).toContainText("$0.009");
    const breakdown = page.getByRole("region", {
      name: activity.month.breakdownLabel,
    });
    await expect(
      breakdown
        .getByRole("row")
        .filter({ hasText: activity.month.sources.target_list_builds }),
    ).toContainText("$0.025");
    await expect(
      breakdown
        .getByRole("row")
        .filter({ hasText: activity.month.sources.company_checks }),
    ).toContainText("$0.009");
    await expect(
      page
        .getByRole("region", { name: activity.month.heading })
        .getByText("$0.034", { exact: true })
        .first(),
    ).toBeVisible();
  });

  test("lowering the cap below this month's spend pauses the Role, and raising it resumes", async ({
    activityRole,
    page,
  }) => {
    const target = await activityRole("cap");
    await openActivity(page, target);
    await expectHydrated(saveButton(page));
    await expect(capInput(page)).toHaveValue("500");

    await save(page, target, "1");

    const paused = `Cap saved. This Role has already spent more than that this month, so it paused itself. It starts again on ${resetDate()} (UTC), or when the cap is raised.`;
    await expect(page.getByText(paused)).toBeVisible();
    const banner = page.getByRole("region", {
      exact: true,
      name: role.pause.title,
    });
    await expect(banner).toBeVisible();
    await expect(
      banner.getByText(
        role.pause.reasons.monthly_cap_reached.replace("{date}", resetDate()),
      ),
    ).toBeVisible();
    await expect(capInput(page)).toHaveValue("1");
    let evidence = await readAutonomousSourcingActivityEvidence(target.roleId);
    expect(evidence).toEqual({
      auditActions: [
        "autonomous_sourcing.monthly_cap_changed",
        "autonomous_sourcing.paused",
      ],
      idempotencyRecords: 1,
      lockVersion: 3,
      monthlyCapMicroUsd: "1000000",
      pauseReason: "monthly_cap_reached",
    });

    await save(page, target, "100");

    await expect(page.getByText(activity.cap.unpaused)).toBeVisible();
    await expect(banner).toHaveCount(0);
    evidence = await readAutonomousSourcingActivityEvidence(target.roleId);
    expect(evidence).toEqual({
      auditActions: [
        "autonomous_sourcing.monthly_cap_changed",
        "autonomous_sourcing.paused",
        "autonomous_sourcing.monthly_cap_changed",
        "autonomous_sourcing.unpaused",
      ],
      idempotencyRecords: 2,
      lockVersion: 5,
      monthlyCapMicroUsd: "100000000",
      pauseReason: null,
    });
  });

  test("a cap that is not whole dollars is refused on the page and never posted", async ({
    activityRole,
    page,
  }) => {
    const target = await activityRole("empty");
    await openActivity(page, target);
    await expectHydrated(saveButton(page));

    await capInput(page).fill("12.5");
    await saveButton(page).click();

    await expect(
      page.getByText(activity.cap.validation.not_whole),
    ).toBeVisible();
    await expect(capInput(page)).toHaveAttribute("aria-invalid", "true");
    const evidence = await readAutonomousSourcingActivityEvidence(
      target.roleId,
    );
    expect(evidence.auditActions).toEqual([]);
    expect(evidence.monthlyCapMicroUsd).toBeNull();
  });

  test("a Role with no cycles shows the empty state and a month of nothing", async ({
    activityRole,
    page,
  }) => {
    const target = await activityRole("empty");
    await openActivity(page, target);

    await expect(page.getByText(activity.cycles.empty.title)).toBeVisible();
    await expect(page.getByText(activity.other.empty)).toBeVisible();
    await expect(cyclesTable(page)).toHaveCount(0);
    const month = page.getByRole("region", { name: activity.month.heading });
    await expect(
      month.getByText("$0.00", { exact: true }).first(),
    ).toBeVisible();
  });

  for (const [width, label] of [
    [320, "phone"],
    [390, "large phone"],
    [1280, "desktop"],
  ] as const) {
    test(`fits ${width} px without a page scrollbar and passes axe`, async ({
      activityRole,
      page,
    }, testInfo) => {
      const target = await activityRole("spend");
      await page.setViewportSize({ height: 900, width });
      await openActivity(page, target);
      await expectHydrated(saveButton(page));

      await expectFitsViewport(page);
      if (width < 640) {
        // A narrow screen stacks each cycle as a card instead of a table.
        await expect(cyclesTable(page)).toHaveCount(0);
        await expect(
          page.getByRole("list", { name: activity.cycles.label }),
        ).toBeVisible();
      } else {
        await expect(cyclesTable(page)).toBeVisible();
      }
      await expectNoAccessibilityViolations({
        attachmentName: `autonomous-sourcing-activity-${label}`,
        page,
        testInfo,
      });
    });
  }
});
