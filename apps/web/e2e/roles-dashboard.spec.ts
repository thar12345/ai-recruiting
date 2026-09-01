import { randomUUID } from "node:crypto";

import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { createRolesDashboardFixture } from "./roles-dashboard-fixture";

const roles = englishMessages.Product.Roles;
const role = englishMessages.Product.Role;
const notFoundCopy = englishMessages.AppState.notFound;

test.describe("live Roles register", () => {
  test("loads Active by default and preserves route-backed lifecycle navigation", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });

    const response = await page.goto("/roles");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL("/roles");
    await expect(
      page.getByRole("tab", { name: `Active ${fixture.counts.active}` }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("link", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.pausedRoleTitle }),
    ).toBeVisible();
    await expect(page.getByText(fixture.draftRoleTitle)).toBeHidden();

    await page
      .getByRole("tab", { name: `Draft ${fixture.counts.draft}` })
      .click();
    await expect(page).toHaveURL("/roles?status=draft");
    await expect(
      page.getByRole("link", { name: fixture.draftRoleTitle }),
    ).toBeVisible();
    await expect(page.getByText(fixture.activeRoleTitle)).toBeHidden();

    await page
      .getByRole("tab", { name: `Archived ${fixture.counts.archived}` })
      .click();
    await expect(page).toHaveURL("/roles?status=archived");
    await expect(
      page.getByRole("link", { name: fixture.archivedRoleTitle }),
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL("/roles?status=draft");
    await page.reload();
    await expect(
      page.getByRole("link", { name: fixture.draftRoleTitle }),
    ).toBeVisible();
    await page.getByRole("link", { name: fixture.draftRoleTitle }).click();
    await expect(page).toHaveURL(`/roles/${fixture.draftRoleId}`);
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(role.overview.properties.fields.clientReview, {
        exact: true,
      }),
    ).toHaveCount(0);
  });

  test("renders event-derived health and opens the persisted Role from its row", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.goto("/roles");
    const roleRow = page
      .getByRole("link", { name: fixture.activeRoleTitle })
      .locator("xpath=ancestor::tr");

    await expect(
      roleRow.getByText(
        `${fixture.health.approvedThisWeek} / ${fixture.health.weeklyTarget} approved this week`,
      ),
    ).toBeVisible();
    await expect(
      roleRow.getByText(`${fixture.health.totalSubmitted} submitted total`),
    ).toBeVisible();
    const pendingAgeUnit =
      fixture.health.oldestPendingBusinessDays === 1
        ? "business day"
        : "business days";
    await expect(
      roleRow.getByText(
        `${fixture.health.pendingCount} pending · oldest ${fixture.health.oldestPendingBusinessDays} ${pendingAgeUnit}`,
      ),
    ).toBeVisible();
    await expect(
      roleRow.getByText(roles.table.activity.unavailable, { exact: true }),
    ).toBeVisible();
    await expect(roleRow.getByText("0 / 0", { exact: true })).toHaveCount(0);

    await roleRow.getByText(roles.table.health.submittedInstruction).click();
    await expect(page).toHaveURL(`/roles/${fixture.activeRoleId}`);
    await expect(
      page.getByRole("heading", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: fixture.companyName }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);
    await expect(
      page
        .getByText(role.overview.properties.fields.company, { exact: true })
        .locator("xpath=ancestor::dl"),
    ).toContainText(fixture.companyName);
    await expect(
      page.getByText(role.overview.companyBrain.ready, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(role.overview.checklist.complete, { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("warp.dev/careers/sr-sdr")).toHaveCount(0);
    await expect(page.getByText("#warp-recruiting")).toHaveCount(0);
    await expect(
      page.getByText(role.overview.companyBrain.unavailableSummary),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: role.overview.companyBrain.view }),
    ).toHaveAttribute("href", `/companies/${fixture.companySlug}`);

    await page.goto(`/roles/${fixture.activeRoleId}/review`);
    await expect(
      page.getByText(`${fixture.companyName} · ${fixture.activeRoleTitle}`),
    ).toBeVisible();
    await expect(page.getByText("Warp · Sr SDR")).toHaveCount(0);
  });

  for (const [surface, suffix] of [
    ["workspace", ""],
    ["review", "/review"],
  ] as const) {
    test(`renders localized not-found for an unknown Role ${surface}`, async ({
      page,
    }) => {
      await page.goto(`/roles/${randomUUID()}${suffix}`);

      await expect(page).toHaveTitle(notFoundCopy.documentTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: notFoundCopy.title }),
      ).toBeVisible();
      await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
        "content",
        "noindex",
      );
    });
  }

  test("keeps the live table accessible and contained at 320 pixels", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createRolesDashboardFixture({
      authUserId: syntheticSession.ids.authUserId,
      memberId: syntheticSession.ids.memberId,
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/roles");

    await expect(
      page.getByRole("link", { name: fixture.activeRoleTitle }),
    ).toBeVisible();
    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "roles-dashboard-mobile-axe-results",
      page,
      testInfo,
    });
  });
});
