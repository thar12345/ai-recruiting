import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { syntheticMemberDisplayName, test } from "./authenticated-test";
import { waitForLandmark, workspaceMain } from "./landmarks";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

async function openApplicationThemeMenu(page: Page) {
  const shell = englishMessages.Product.Shell;
  const memberMenuButton = page.getByRole("button", {
    name: syntheticMemberDisplayName,
  });

  await expect(memberMenuButton).toBeEnabled();
  await memberMenuButton.click();
  await expect(
    page.getByRole("group", { name: shell.theme.label }),
  ).toBeVisible();
}

async function selectApplicationTheme(page: Page, themeName: string) {
  await openApplicationThemeMenu(page);
  await page.getByRole("menuitemradio", { name: themeName }).click();
}

test.describe("application shell", () => {
  test("redirects home into the accessible roles workspace", async ({
    page,
  }, testInfo) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL("/roles");
    await expect(page).toHaveTitle(englishMessages.App.name);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    const pageTitle = page.getByRole("heading", {
      level: 1,
      name: englishMessages.Product.Roles.title,
    });

    await expect(pageTitle).toBeVisible();
    await expect(pageTitle).toHaveCSS("font-family", /Instrument Sans/);
    await expect(pageTitle).toHaveCSS("font-size", "18px");
    await expect(pageTitle).toHaveCSS("font-weight", "700");
    await expect(page.locator("body")).toHaveCSS(
      "font-family",
      /Instrument Sans/,
    );
    await expect(page.locator("body")).toHaveCSS("font-size", "13px");
    await expect(
      page.getByRole("navigation", {
        name: englishMessages.Product.Shell.navigationLabel,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "roles-light-axe-results",
      page,
      testInfo,
    });
  });

  test("keeps the core recruiting workspaces routable and accessible", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const storedRole = await createStoredRoleFixture(
      syntheticSession.ids.memberId,
    );
    const routes = [
      [`/roles/${storedRole.roleId}`, storedRole.roleTitle, "role-overview"],
      [
        `/roles/${storedRole.roleId}/sourcing`,
        englishMessages.Product.Role.header.tabs.sourcing,
        "role-sourcing",
      ],
      [
        `/roles/${storedRole.roleId}/candidates`,
        englishMessages.Product.Role.header.tabs.candidates,
        "role-candidates",
      ],
      [
        `/roles/${storedRole.roleId}/outreach`,
        englishMessages.Product.Role.header.tabs.outreach,
        "role-outreach",
      ],
      ["/triage", englishMessages.Product.Triage.title, "triage"],
      ["/companies", englishMessages.Product.Companies.title, "companies"],
      [
        `/companies/${storedRole.companySlug}`,
        storedRole.companyName,
        "company-detail",
      ],
      ["/settings", englishMessages.Product.Settings.title, "settings"],
    ] as const;

    for (const [path, visibleName, auditName] of routes) {
      const response = await page.goto(path);

      expect(response?.status(), path).toBe(200);
      // The heading is read first and by role, because the role engine
      // excludes hidden subtrees while the text engine does not: it is what
      // says the route is in the page rather than still in React's hidden
      // streaming container. The container is appended to `body`, so scoping
      // the text through `main` keeps a staged copy out of the match too.
      // See `landmarks.ts`.
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      // These routes have no one landmark in common, and several render their
      // own name in both the tab list and the page body, so the first match is
      // what this reads: it asserts the route names itself, not how often.
      await expect(
        workspaceMain(page).getByText(visibleName, { exact: true }).first(),
      ).toBeVisible();
      await expectNoAccessibilityViolations({
        attachmentName: `${auditName}-light-axe-results`,
        page,
        testInfo,
      });
    }
  });

  test("applies an accessible persisted dark theme", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("theme", "dark");
    });

    await page.goto("/roles");

    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window
            .getComputedStyle(document.documentElement)
            .getPropertyValue("color-scheme"),
        ),
      )
      .toBe("dark");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Roles.title,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "roles-dark-axe-results",
      page,
      testInfo,
    });
  });

  test("lets members persist light mode and return to system mode", async ({
    page,
  }, testInfo) => {
    const theme = englishMessages.Product.Shell.theme;

    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/roles");
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    await selectApplicationTheme(page, theme.dark);

    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("theme")))
      .toBe("dark");

    await openApplicationThemeMenu(page);
    await expect(
      page.getByRole("menuitemradio", { name: theme.dark }),
    ).toHaveAttribute("aria-checked", "true");
    await expectNoAccessibilityViolations({
      attachmentName: "roles-theme-menu-axe-results",
      page,
      testInfo,
    });
    await page.getByRole("menuitemradio", { name: theme.light }).click();
    await expect(
      page.locator('[data-slot="dropdown-menu-content"]'),
    ).toBeHidden();

    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window
            .getComputedStyle(document.documentElement)
            .getPropertyValue("color-scheme"),
        ),
      )
      .toBe("light");
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("theme")))
      .toBe("light");
    await expectNoAccessibilityViolations({
      attachmentName: "roles-explicit-light-axe-results",
      page,
      testInfo,
    });

    await page.reload();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("theme")))
      .toBe("light");

    await page.emulateMedia({ colorScheme: "dark" });
    await selectApplicationTheme(page, theme.system);

    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("theme")))
      .toBe("system");

    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });

  test("protects a dirty Create Role draft before closing", async ({
    page,
  }, testInfo) => {
    const common = englishMessages.Product.Common;
    const create = englishMessages.Product.Roles.create;

    await page.goto("/roles");
    await page.getByRole("button", { name: create.trigger }).click();
    await page.getByLabel(create.roleTitle.label).fill("Founding SDR");
    await page.getByRole("button", { name: common.cancel }).click();

    await expect(
      page.getByRole("heading", { name: create.discard.title }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "create-role-discard-axe-results",
      page,
      testInfo,
    });

    await page
      .getByRole("button", { name: create.discard.keepEditing })
      .click();
    await expect(
      page.getByRole("heading", { name: create.title, exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: common.cancel }).click();
    await page.getByRole("button", { name: create.discard.confirm }).click();
    await expect(
      page.getByRole("heading", { name: create.title, exact: true }),
    ).toBeHidden();
  });

  test("exposes state seams for review decisions and the Sourcing tab", async ({
    page,
    syntheticSession,
  }) => {
    const role = englishMessages.Product.Role;
    const storedRole = await createStoredRoleFixture(
      syntheticSession.ids.memberId,
    );

    await page.goto(`/roles/${storedRole.roleId}/review`);
    // The review screen's region is named by its own progress heading, so
    // waiting on the landmark is the progress assertion. See `landmarks.ts`.
    await waitForLandmark(
      page.getByRole("region", { exact: true, name: "Candidate 12 of 87" }),
    );
    await page
      .getByRole("button", { name: role.review.actions.reject })
      .click();

    const saveRejection = page.getByRole("button", {
      name: role.review.rejection.saveNext,
    });

    await expect(saveRejection).toBeDisabled();
    await page
      .getByLabel(role.review.rejection.detailLabel)
      .fill("The role is already too senior for this search.");
    await expect(saveRejection).toBeEnabled();
    await saveRejection.click();
    await expect(
      page.getByText("Candidate 13 of 87", { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: role.review.topbar.tableView })
      .click();
    await page
      .getByRole("button", { name: role.review.table.approveTierOne })
      .click();
    await expect(
      page.getByRole("heading", {
        name: role.review.table.confirmation.approveTitle,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: role.review.table.confirmation.cancel })
      .click();

    await page.goto(`/roles/${storedRole.roleId}/sourcing`);
    await expect(
      page.getByRole("heading", {
        name: role.sourcing.chat.title,
        exact: true,
      }),
    ).toBeVisible();
    // A Role with no stored strategy shows an honest empty state rather than
    // sample chips. This Role's Brain is not approved, so chat stays closed
    // with a named reason; approval and running a search remain disabled,
    // honest surfaces until F5 and F6 land.
    await expect(
      page.getByText(role.sourcing.chat.notEditableBrainNotApproved, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(role.sourcing.strategy.filtersEmptyDescription, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: role.sourcing.approval.approve,
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: role.sourcing.run.run, exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("tab", { name: new RegExp(role.sourcing.strategy.rankingTab) })
      .click();
    await expect(
      page.getByText(role.sourcing.strategy.rankingEmpty, { exact: true }),
    ).toBeVisible();
  });

  test("keeps the unavailable Triage boundary truthful, contained and accessible", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/triage");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Triage.title,
      }),
    ).toBeVisible();
    const boundary = workspaceMain(page).locator(
      '[data-slot="triage-unavailable"]',
    );
    await expect(boundary).toBeVisible();
    await expect(boundary.getByRole("status")).toContainText(
      englishMessages.Product.Triage.unavailable.title,
    );
    await expect(boundary.getByRole("button")).toHaveCount(0);
    await expect(boundary.getByRole("tab")).toHaveCount(0);
    await expect(boundary.getByRole("textbox")).toHaveCount(0);
    await expect(boundary.getByRole("combobox")).toHaveCount(0);
    await expect(
      page
        .getByRole("navigation", {
          name: englishMessages.Product.Shell.navigationLabel,
        })
        .getByText("7", { exact: true }),
    ).toHaveCount(0);

    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);

    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "triage-mobile-light-axe-results",
      page,
      testInfo,
    });
  });
});
