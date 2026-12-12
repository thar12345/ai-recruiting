import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { syntheticMemberDisplayName, test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
import { workspaceMain } from "./landmarks";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

const product = englishMessages.Product;
const sidebar = product.Chat.shell.sidebar;
const mobileNavigation = product.Shell.mobile;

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
  test("opens the chat from the signed-in home", async ({ page }) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    expect(response?.headers()["cache-control"]).toContain("no-store");
    await expect(page).toHaveURL("/");
    const footer = page.getByRole("contentinfo");
    const signIn = footer.getByRole("link", {
      name: englishMessages.Product.Landing.memberSignIn,
      exact: true,
    });
    await expect(signIn).toHaveAttribute("href", "/login");
    await signIn.click();
    await expect(page).toHaveURL("/chat");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Chat.shell.home.heading,
      }),
    ).toBeVisible();
  });

  test("renders the accessible roles workspace", async ({ page }, testInfo) => {
    const response = await page.goto("/roles");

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
    await expect(pageTitle).toHaveCSS("font-family", /fraunces/i);
    await expect(pageTitle).toHaveCSS("font-size", "24px");
    await expect(pageTitle).toHaveCSS("font-weight", "400");
    await expect(page.locator("body")).toHaveCSS("font-family", /figtree/i);
    // Browser suites run the test environment, which the badge names Local.
    await expect(
      page.getByRole("link", {
        name: `${englishMessages.Product.Shell.appName} ${englishMessages.Product.Shell.environment.local}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("body")).toHaveCSS("font-size", "13px");
    await expect(
      page.getByRole("navigation", {
        name: sidebar.moreNavigationLabel,
      }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "roles-light-axe-results",
      page,
      testInfo,
    });
  });

  for (const width of [1440, 390]) {
    test(`keeps the chat sidebar across workspace pages at ${width}px`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const mobile = width === 390;
      const storedRole = await createStoredRoleFixture(
        syntheticSession.ids.memberId,
      );
      await page.setViewportSize({ width, height: 900 });
      const drawer = page.getByRole("dialog", { name: mobileNavigation.title });
      const sidebarArea = mobile ? drawer : page.getByRole("complementary");
      const toggle = page.getByRole("button", {
        name: mobileNavigation.toggle,
      });
      const more = sidebarArea.getByRole("button", { name: sidebar.moreLabel });
      const pages = sidebarArea.getByRole("navigation", {
        name: sidebar.moreNavigationLabel,
      });
      const search = sidebarArea.getByRole("searchbox", {
        name: sidebar.searchLabel,
      });
      const brand = sidebarArea.getByRole("link", {
        name: product.Shell.appName,
      });
      const newChat = sidebarArea.getByRole("link", { name: sidebar.newChat });
      const companies = pages.getByRole("link", {
        name: product.Shell.companies,
      });
      const chatHeading = product.Chat.shell.home.heading;
      const heading = (name: string) =>
        page.getByRole("heading", { name, level: 1 });

      async function openSidebar() {
        if (mobile) {
          await expect(drawer).toBeHidden();
          await expect(page.locator('aside[data-slot="sidebar"]')).toHaveCount(
            0,
          );
          await expectHydrated(toggle);
          await toggle.click();
        }
        await expectHydrated(more);
      }

      await page.goto("/companies");
      await expect(heading(product.Companies.title)).toBeVisible();
      await expect(
        workspaceMain(page).getByText(storedRole.companyName, { exact: true }),
      ).toBeVisible();
      await openSidebar();
      await expect(more).toHaveAttribute("aria-expanded", "true");
      await expect(companies).toHaveAttribute("aria-current", "page");
      await more.press("Enter");
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await brand.click();
      await expect(page).toHaveURL("/chat");
      await expect(heading(chatHeading)).toBeVisible();

      await openSidebar();
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await more.press("Enter");
      await search.fill("Synthetic search");
      await companies.click();
      await expect(page).toHaveURL("/companies");
      await expect(heading(product.Companies.title)).toBeVisible();

      await openSidebar();
      await expect(companies).toHaveAttribute("aria-current", "page");
      await expect(companies.getByText(product.Shell.companies)).toHaveCSS(
        "font-size",
        "16px",
      );
      await expect(search).toHaveValue("Synthetic search");
      const attachment = `shared-sidebar-companies-${width}`;
      const path = testInfo.outputPath(`${attachment}.png`);
      await page.screenshot({ path, animations: "disabled" });
      await testInfo.attach(attachment, { path, contentType: "image/png" });

      for (const destination of [
        {
          path: "/roles",
          link: product.Shell.roles,
          title: product.Roles.title,
        },
        {
          path: "/settings",
          link: product.Shell.settings,
          title: product.Settings.title,
        },
      ]) {
        const link = pages.getByRole("link", { name: destination.link });
        await link.click();
        await expect(page).toHaveURL(destination.path);
        await expect(heading(destination.title)).toBeVisible();
        await openSidebar();
        await expect(link).toHaveAttribute("aria-current", "page");
        await expect(search).toHaveValue("Synthetic search");
      }

      await newChat.click();
      await expect(page).toHaveURL("/chat");
      await expect(heading(chatHeading)).toBeVisible();
      await openSidebar();
      await expect(more).toHaveAttribute("aria-expanded", "true");
      await expect(companies).not.toHaveAttribute("aria-current");
      await expect(search).toHaveValue("Synthetic search");

      if (!mobile) {
        await page.setViewportSize({ width: 768, height: 900 });
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await expect
          .poll(() =>
            sidebarArea.evaluate(
              (element) => element.getBoundingClientRect().width,
            ),
          )
          .toBeLessThanOrEqual(231);
        const views = sidebarArea.getByRole("group", {
          name: sidebar.viewLabel,
        });
        await expect
          .poll(() =>
            views.evaluate(
              (element) => element.scrollWidth - element.clientWidth,
            ),
          )
          .toBeLessThanOrEqual(1);
      }
    });
  }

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
    const workspaceOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);

    expect(workspaceOverflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "triage-mobile-light-axe-results",
      page,
      testInfo,
    });

    const toggle = page.getByRole("button", { name: mobileNavigation.toggle });
    await expect(page.locator('aside[data-slot="sidebar"]')).toHaveCount(0);
    await expectHydrated(toggle);
    await toggle.click();
    await page.getByRole("button", { name: sidebar.moreLabel }).click();
    const pages = page.getByRole("navigation", {
      name: sidebar.moreNavigationLabel,
    });
    await expect(pages).toBeVisible();
    await expect(pages.getByRole("link", { name: /^Triage\b/u })).toHaveCount(
      0,
    );
    await expect(pages.getByText("7", { exact: true })).toHaveCount(0);
  });
});
