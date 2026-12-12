import { expect, test as anonymousTest, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";

const v2 = englishMessages.V2;
const screens = [
  {
    path: "/v2",
    nav: v2.Shell.nav.home,
    title: v2.Home.title,
    documentTitle: v2.Home.documentTitle,
  },
  {
    path: "/v2/clients",
    nav: v2.Shell.nav.clients,
    title: v2.Clients.title,
    documentTitle: v2.Clients.documentTitle,
  },
  {
    path: "/v2/sourcing",
    nav: v2.Shell.nav.sourcing,
    title: v2.Sourcing.title,
    documentTitle: v2.Sourcing.documentTitle,
  },
  {
    path: "/v2/candidates",
    nav: v2.Shell.nav.candidates,
    title: v2.Candidates.title,
    documentTitle: v2.Candidates.documentTitle,
  },
  {
    path: "/v2/outreach",
    nav: v2.Shell.nav.outreach,
    title: v2.Outreach.title,
    documentTitle: v2.Outreach.documentTitle,
  },
  {
    path: "/v2/triage",
    nav: "Triage, 2 held replies",
    title: v2.Triage.title,
    documentTitle: v2.Triage.documentTitle,
  },
  {
    path: "/v2/metrics",
    nav: v2.Shell.nav.metrics,
    title: v2.Metrics.title,
    documentTitle: v2.Metrics.documentTitle,
  },
  {
    path: "/v2/database",
    nav: v2.Shell.nav.database,
    title: v2.Database.title,
    documentTitle: v2.Database.documentTitle,
  },
  {
    path: "/v2/mcp",
    nav: v2.Shell.nav.mcp,
    title: v2.Mcp.title,
    documentTitle: v2.Mcp.documentTitle,
  },
  {
    path: "/v2/settings",
    nav: v2.Shell.nav.settings,
    title: v2.Settings.title,
    documentTitle: v2.Settings.documentTitle,
  },
] as const;

function primaryNavigation(page: Page) {
  return page.getByRole("navigation", { name: v2.Shell.navLabel });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

anonymousTest(
  "v2 shell sends an anonymous visitor to the login page",
  async ({ request }) => {
    const response = await request.get("/v2/clients", { maxRedirects: 0 });

    expect(response.status()).toBe(307);
    expect(
      new URL(response.headers()["location"] ?? "", "http://127.0.0.1")
        .pathname,
    ).toBe("/login");
  },
);

test.describe("v2 shell on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 shell opens every screen from the sidebar and follows the route", async ({
    page,
  }) => {
    const first = await page.goto("/v2");
    expect(first?.status()).toBe(200);

    const navigation = primaryNavigation(page);
    await expect(navigation).toBeVisible();

    for (const screen of screens) {
      await navigation
        .getByRole("link", { name: screen.nav, exact: true })
        .click();
      await expect(page).toHaveURL(screen.path);
      await expect(
        page.getByRole("heading", { level: 1, name: screen.title }),
      ).toBeVisible();
      await expect(
        navigation.getByRole("link", { name: screen.nav, exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1);
    }

    await navigation.getByRole("link", { name: v2.Shell.homeLabel }).click();
    await expect(page).toHaveURL("/v2");
  });

  test("v2 shell serves each route with a title and a 200", async ({
    page,
  }) => {
    for (const screen of screens) {
      const response = await page.goto(screen.path);

      expect(response?.status(), screen.path).toBe(200);
      await expect(page, screen.path).toHaveTitle(screen.documentTitle);
    }
  });

  test("v2 shell keeps Clients current with a query and Home current only at /v2", async ({
    page,
  }) => {
    await page.goto("/v2/clients?view=draft");

    const navigation = primaryNavigation(page);
    await expect(
      navigation.getByRole("link", { name: v2.Shell.nav.clients }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      navigation.getByRole("link", { name: v2.Shell.nav.home, exact: true }),
    ).not.toHaveAttribute("aria-current");
  });

  test("v2 shell sets the sidebar at 248px with the refresh type and accent", async ({
    page,
  }) => {
    await page.goto("/v2/clients");

    const navigation = primaryNavigation(page);
    const box = await navigation.boundingBox();
    expect(box?.x).toBe(0);
    expect(box?.width).toBe(248);

    const title = page.getByRole("heading", {
      level: 1,
      name: v2.Clients.title,
    });
    await expect(title).toHaveCSS("font-family", /Fraunces/iu);
    await expect(title).toHaveCSS("font-size", "40px");
    await expect(title).toHaveCSS("font-weight", "350");

    const link = navigation.getByRole("link", { name: v2.Shell.nav.clients });
    await expect(link).toHaveCSS("font-weight", "600");
    await expect(link).toHaveCSS("font-family", /Figtree/iu);
    await expect(link).toHaveCSS("font-size", "14px");
    // The accent is green whatever the environment: tint background, accent text.
    await expect(link).toHaveCSS("background-color", "rgb(231, 236, 228)");
    await expect(link).toHaveCSS("color", "rgb(42, 59, 38)");

    await expect(
      page
        .getByRole("list", {
          name: englishMessages.Product.Roles.table.views.active.title,
        })
        .getByText("Founding Engineer"),
    ).toHaveCSS("font-family", /Figtree/iu);
  });

  test("v2 shell shows the environment badge and the held-reply count", async ({
    page,
  }) => {
    await page.goto("/v2");

    // Browser suites run the test environment, which shares the local accent.
    await expect(
      primaryNavigation(page).getByText(v2.Shell.environment.local),
    ).toBeVisible();
    const triage = primaryNavigation(page).getByRole("link", {
      name: "Triage, 2 held replies",
    });
    await expect(triage).toBeVisible();
    await expect(triage.getByText("2", { exact: true })).toBeVisible();
  });

  test("v2 shell leaves the current app's fonts alone", async ({ page }) => {
    await page.goto("/roles");

    await expect(page.locator("body")).toHaveCSS("font-family", /figtree/iu);
    await expect(page.locator("body")).not.toHaveCSS(
      "font-family",
      /fraunces/iu,
    );
  });

  test("v2 shell shows a visible focus on every nav item, the skip link and the account menu", async ({
    page,
  }) => {
    await page.goto("/v2");
    const navigation = primaryNavigation(page);
    await expect(navigation).toBeVisible();

    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: v2.Shell.skipLink });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();

    const links = navigation.getByRole("link");
    const count = await links.count();
    for (let index = 0; index < count; index += 1) {
      const link = links.nth(index);
      await link.focus();
      await expect(link).toBeFocused();
      await expect(link).toHaveCSS("outline-style", "solid");
      await expect(link).toHaveCSS("outline-width", "2px");
    }

    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#v2-main")).toBeVisible();
  });

  test("v2 shell opens the account menu with the theme options and a way back", async ({
    page,
  }) => {
    await page.goto("/v2");

    const trigger = primaryNavigation(page).getByRole("button", {
      name: /Your Name/u,
    });
    await expect(trigger).toBeEnabled();
    await trigger.click();

    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS("font-family", /Figtree/iu);
    await expect(
      menu.getByRole("menuitem", { name: v2.Shell.account.openCurrentApp }),
    ).toHaveAttribute("href", "/dashboard");

    await menu
      .getByRole("menuitemradio", {
        name: englishMessages.Product.Shell.theme.dark,
      })
      .click();
    await expect(page.locator("html")).toHaveClass(/dark/u);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 shell at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 shell has no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await page.goto("/v2");
        await expect(
          page.getByRole("heading", { level: 1, name: v2.Home.title }),
        ).toBeVisible();
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        } else {
          await expect(page.locator("html")).not.toHaveClass(/dark/u);
        }

        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-shell-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-shell-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      });
    });
  }
}

test.describe("v2 shell on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 shell stacks the sidebar above the content", async ({ page }) => {
    await page.goto("/v2");

    const navigation = await primaryNavigation(page).boundingBox();
    const main = await page.locator("#v2-main").boundingBox();

    expect(navigation).not.toBeNull();
    expect(main).not.toBeNull();
    expect(navigation?.width).toBe(390);
    expect(main?.y).toBeGreaterThanOrEqual(
      (navigation?.y ?? 0) + (navigation?.height ?? 0) - 1,
    );
    await expectNoHorizontalOverflow(page);
  });
});
