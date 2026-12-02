import { expect, test as anonymousTest, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";

const auth = englishMessages.Product.Auth;
const landing = englishMessages.Product.Landing;
const shell = englishMessages.Product.Shell;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const viewports = [
  { height: 900, label: "desktop", width: 1_440 },
  { height: 568, label: "mobile", width: 320 },
] as const;

async function expectNoHorizontalOverflow(page: Page, viewportWidth: number) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(viewportWidth);
}

for (const viewport of viewports) {
  anonymousTest(
    `login is exactly the product mark and one Google action on ${viewport.label}`,
    async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);

      const response = await page.goto("/login");

      expect(response?.status()).toBe(200);
      await expect(page).toHaveURL("/login");
      const main = page.getByRole("main");
      await expect(
        main.getByRole("img", { name: auth.appName, exact: true }),
      ).toHaveCount(1);
      await expect(
        main.getByRole("img", { name: auth.appName, exact: true }),
      ).toHaveAttribute("src", "/brand/provena-logo-black.svg");
      await expect(
        page.locator('link[rel="icon"][href^="/favicon.ico"]'),
      ).toHaveAttribute("href", /^\/favicon\.ico(?:\?|$)/);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const logoPath =
          colorScheme === "light"
            ? "/brand/provena-logo-black.svg"
            : "/brand/provena-logo.svg";
        const mark = main.getByRole("img", {
          name: auth.appName,
          exact: true,
        });
        await expect(mark).toHaveCount(1);
        await expect(mark).toHaveAttribute("src", logoPath);
        await expect(mark.locator("..")).toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)",
        );
        await expect(
          page.locator(
            `link[rel="icon"][media="(prefers-color-scheme: ${colorScheme})"]`,
          ),
        ).toHaveAttribute("href", logoPath);
      }
      await page.emulateMedia({ colorScheme: "light" });
      const action = main.getByRole("button", {
        name: auth.signIn,
        exact: true,
      });
      await expect(action).toHaveCount(1);
      const googleMark = action.locator(
        ':scope > [data-slot="google-mark"][data-icon="inline-start"]',
      );
      await expect(googleMark).toHaveCount(1);
      await expect(googleMark).toBeVisible();
      await expect(googleMark).toHaveAttribute("alt", "");
      await expect(googleMark).toHaveAttribute("aria-hidden", "true");
      expect(
        await action.evaluate(
          (button) =>
            button.firstElementChild?.getAttribute("data-slot") ===
            "google-mark",
        ),
      ).toBe(true);
      await expect(main.getByRole("button")).toHaveCount(1);
      await expect(main.getByRole("heading")).toHaveCount(0);
      await expect(main.getByRole("link")).toHaveCount(0);
      const form = main.locator("form");
      await expect(form).toHaveCount(1);
      await expect(form).toHaveAttribute("method", /post/i);
      await expect(main.locator(":scope > div > *")).toHaveCount(2);
      const actionBox = await action.boundingBox();
      expect(actionBox).not.toBeNull();
      expect(actionBox?.x).toBeGreaterThanOrEqual(0);
      expect((actionBox?.x ?? 0) + (actionBox?.width ?? 0)).toBeLessThanOrEqual(
        viewport.width,
      );
      await expectNoHorizontalOverflow(page, viewport.width);
      await page.keyboard.press("Tab");
      await expect(action).toBeFocused();
      await expectNoAccessibilityViolations({
        // Axe treats this as a best practice, not a WCAG failure. The PRD's
        // exact public composition deliberately contains only the mark and action.
        allowPageWithoutHeading: true,
        attachmentName: `login-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
    },
  );

  anonymousTest(
    `denial matches the compact explanatory state on ${viewport.label}`,
    async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);

      const response = await page.goto("/not-authorized");

      expect(response?.status()).toBe(200);
      await expect(page).toHaveURL("/not-authorized");
      const main = page.getByRole("main");
      const heading = main.getByRole("heading", {
        level: 1,
        name: auth.notAuthorized.title,
        exact: true,
      });
      await expect(heading).toHaveCount(1);
      const description = main.getByText(auth.notAuthorized.description, {
        exact: true,
      });
      await expect(description).toHaveCount(1);
      const action = main.getByRole("button", {
        name: auth.signOut,
        exact: true,
      });
      await expect(action).toHaveCount(1);
      await expect(main.getByRole("button")).toHaveCount(1);
      await expect(main.getByRole("link")).toHaveCount(0);
      await expect(main.getByRole("img")).toHaveCount(0);
      await expect(main.locator("p")).toHaveCount(1);
      await expect(main.locator("section")).toHaveCSS("text-align", "center");
      await expect(heading).toHaveCSS("font-size", "14px");
      await expect(heading).toHaveCSS("font-weight", "600");
      await expect(description).toHaveCSS("font-size", "13px");
      expect(
        await description.evaluate((element) => {
          const range = element.ownerDocument.createRange();
          range.selectNodeContents(element);

          return range.getClientRects().length;
        }),
      ).toBe(2);
      await expect(action).toHaveCSS("font-size", "12.5px");
      await expect(action).toHaveCSS("text-decoration-line", "underline");
      const form = main.locator("form");
      await expect(form).toHaveCount(1);
      await expect(form).toHaveAttribute("method", /post/i);
      await expectNoHorizontalOverflow(page, viewport.width);
      await page.keyboard.press("Tab");
      await expect(action).toBeFocused();
      await expectNoAccessibilityViolations({
        attachmentName: `not-authorized-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
    },
  );
}

anonymousTest(
  "opens and closes the public home closing search CTA",
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByRole("main")).toBeVisible();

    const start = page
      .getByRole("region")
      .and(page.locator('[aria-labelledby="search-cta-title"]'))
      .getByRole("button");
    await start.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(start).toBeFocused();
    await expectNoHorizontalOverflow(page, 390);
  },
);

anonymousTest(
  "matches the public home hero artwork to the next section on scroll",
  async ({ page }) => {
    const viewport = { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 }),
    ).toBeVisible();

    const art = page.locator(".hero-art");
    const destination = page.locator(".introduction-art");
    const initial = await art.boundingBox();
    expect(initial).toMatchObject({ x: 0, y: 0, width: viewport.width });
    expect(initial?.height).toBeGreaterThanOrEqual(viewport.height);
    await expect(destination).toBeVisible();

    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    await page.mouse.wheel(0, viewport.height / 2);
    await expect
      .poll(async () => (await art.boundingBox())?.width)
      .toBeLessThan(viewport.width);
    await page
      .locator("#intel")
      .evaluate((section) => section.scrollIntoView());
    await expect
      .poll(async () => {
        const [image, slot] = await Promise.all([
          art.boundingBox(),
          destination.boundingBox(),
        ]);
        if (!image || !slot) return Infinity;
        return Math.max(
          Math.abs(image.x - slot.x),
          Math.abs(image.y - slot.y),
          Math.abs(image.width - slot.width),
          Math.abs(image.height - slot.height),
        );
      })
      .toBeLessThan(1);
    await expectNoHorizontalOverflow(page, viewport.width);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(destination).toBeHidden();
    await expect(art).toHaveCSS("transform", "none");
  },
);

anonymousTest(
  "submits a search request from the public home",
  async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const submissions: unknown[] = [];
    await page.route("**/api/search-requests", async (route) => {
      expect(route.request().method()).toBe("POST");
      submissions.push(route.request().postDataJSON());
      await route.fulfill({
        status: submissions.length === 1 ? 503 : 201,
        json: {
          outcome: submissions.length === 1 ? "unavailable" : "accepted",
        },
      });
    });
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    expect(response?.headers()["cache-control"]).toContain("no-store");
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 }),
    ).toBeVisible();
    const header = page.getByRole("banner");
    const footer = page.getByRole("contentinfo");
    await expect(
      footer.getByRole("link", { name: landing.memberSignIn }),
    ).toHaveAttribute("href", "/login");
    const startSearch = header
      .getByRole("button")
      .and(page.locator('[aria-controls="start"]'));
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeHidden();
    await expect(startSearch).toBeEnabled();
    await startSearch.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL("/");
    const form = dialog.getByRole("form");
    const close = dialog
      .getByRole("button")
      .and(dialog.locator("[data-close-search]"));
    const button = form.getByRole("button");
    const field = (name: string) =>
      form.getByRole("textbox").and(form.locator(`[name="${name}"]`));
    await expect(form).toBeVisible();
    await button.click();
    await expect(field("name")).toBeFocused();
    await expect(form.getByRole("link")).toHaveCount(0);

    await field("name").fill("Alex Example");
    await field("email").fill("alex@example.invalid");
    await field("company").fill("Example & Co");
    await field("role").fill("Founding AE");
    await field("notes").fill("New market\nFlexible location");
    await button.click();

    const status = form.getByRole("status");
    await expect(status).toHaveText(landing.searchRequestUnavailable);
    await expect(field("name")).toHaveValue("Alex Example");
    await button.click();
    await expect(status).toHaveText(landing.searchRequestReceived);
    expect(submissions).toHaveLength(2);
    expect(submissions[0]).toEqual(submissions[1]);
    expect(submissions[1]).toEqual({
      requestId: expect.any(String),
      request: {
        name: "Alex Example",
        email: "alex@example.invalid",
        company: "Example & Co",
        website: "",
        role: "Founding AE",
        stage: "Pre-seed / Seed",
        timing: "As soon as possible",
        location: "",
        notes: "New market\nFlexible location",
      },
    });
    await expect(page).toHaveURL("/");
    await expect(field("name")).toHaveValue("");
    await expect(form.getByRole("link")).toHaveCount(0);
    await field("notes").fill("Updated notes");
    await expect(status).toHaveText("");

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expectNoHorizontalOverflow(page, viewport.width);
      await expectNoAccessibilityViolations({
        attachmentName: `public-home-${viewport.label}-axe-results`,
        page,
        testInfo,
      });
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(startSearch).toBeFocused();

    const introductionTrigger = page
      .locator("#intel")
      .getByRole("button")
      .and(page.locator('[aria-controls="start"]'));
    await introductionTrigger.click();
    await expect(dialog).toBeVisible();
    await expect(field("notes")).toHaveValue("Updated notes");
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(introductionTrigger).toBeFocused();
  },
);

anonymousTest(
  "guards every private page and human API",
  async ({ page, request }) => {
    for (const path of [
      "/dashboard",
      "/roles",
      "/chat",
      `/roles/${crypto.randomUUID()}/sourcing`,
      "/settings",
      "/does-not-exist",
    ]) {
      await page.goto(path);
      await expect(page, path).toHaveURL("/login");
      await expect(
        page.getByRole("button", { name: auth.signIn, exact: true }),
        path,
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: sidebar.newChat }),
        path,
      ).toHaveCount(0);
    }

    const apiResponse = await request.get("/api/private-fixture");
    expect(apiResponse.status()).toBe(401);
    expect(apiResponse.headers()["cache-control"]).toContain("no-store");
    expect(await apiResponse.json()).toEqual({
      status: "unauthenticated",
    });
  },
);

anonymousTest(
  "keeps only narrow operational and static exceptions",
  async ({ request }) => {
    const healthResponse = await request.get("/api/health");
    expect(healthResponse.status()).toBe(200);
    expect(await healthResponse.json()).toEqual({ status: "ok" });

    const readyResponse = await request.get("/api/ready");
    expect(readyResponse.status()).toBe(401);

    const markResponse = await request.get("/brand/provena-logo.svg");
    expect(markResponse.status()).toBe(200);
    expect(markResponse.headers()["content-type"]).toContain("image/svg+xml");

    const blackMarkResponse = await request.get(
      "/brand/provena-logo-black.svg",
    );
    expect(blackMarkResponse.status()).toBe(200);
    expect(blackMarkResponse.headers()["content-type"]).toContain(
      "image/svg+xml",
    );

    const faviconResponse = await request.get("/favicon.ico");
    expect(faviconResponse.status()).toBe(200);
    expect(faviconResponse.headers()["content-type"]).toContain("image/");

    const googleMarkResponse = await request.get("/brand/google-g.png");
    expect(googleMarkResponse.status()).toBe(200);
    expect(googleMarkResponse.headers()["content-type"]).toContain("image/png");
  },
);

anonymousTest(
  "callback failures reveal no provider detail",
  async ({ page }) => {
    const hostileDetail = "provider-secret-detail";

    await page.goto(
      `/auth/callback?error=access_denied&error_description=${hostileDetail}`,
    );

    await expect(page).toHaveURL("/not-authorized");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: auth.notAuthorized.title,
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText(hostileDetail)).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("access_denied");
  },
);

anonymousTest(
  "the denial sign-out action returns to login",
  async ({ page }) => {
    await page.goto("/not-authorized");
    await page.getByRole("button", { name: auth.signOut, exact: true }).click();

    await expect(page).toHaveURL("/login");
    await expect(
      page.getByRole("button", { name: auth.signIn, exact: true }),
    ).toBeVisible();
  },
);

authenticatedTest(
  "redirects an authenticated login visit to the chat",
  async ({ page }) => {
    await page.goto("/login");

    await expect(page).toHaveURL("/chat");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.Product.Chat.shell.home.heading,
      }),
    ).toBeVisible();
  },
);

authenticatedTest(
  "renders the bound Member identity and signs out operatively",
  async ({ member, page }) => {
    const desktopViewport = viewports[0];
    await page.setViewportSize(desktopViewport);
    await page.goto("/roles");
    const memberMenu = page.getByRole("button", {
      name: member.displayName,
      exact: true,
    });

    await expect(memberMenu).toBeVisible();
    await expect(memberMenu).toBeEnabled();
    await expectNoHorizontalOverflow(page, desktopViewport.width);
    await memberMenu.press("Enter");
    const signOutItem = page.getByRole("menuitem", {
      name: shell.signOut,
      exact: true,
    });
    await expect(signOutItem).toBeVisible();
    await signOutItem.click();

    await expect(page).toHaveURL("/login");
    await page.goto("/roles");
    await expect(page).toHaveURL("/login");
  },
);

authenticatedTest(
  "renders the bound Member identity in keyboard-operable mobile navigation",
  async ({ member, page }) => {
    const mobileViewport = viewports[1];
    await page.setViewportSize(mobileViewport);
    await page.goto("/roles");

    const navigationTrigger = page.getByRole("button", {
      name: shell.mobile.toggle,
      exact: true,
    });
    const memberMenu = page.getByRole("button", {
      name: member.displayName,
      exact: true,
    });
    await expect(navigationTrigger).toBeVisible();
    // CSS hides the server's desktop branch; its removal proves mobile hydration settled.
    await expect(page.locator('aside[data-slot="sidebar"]')).toHaveCount(0);
    await expect(memberMenu).not.toBeVisible();
    await expectNoHorizontalOverflow(page, mobileViewport.width);

    await page.keyboard.press("Tab");
    await expect(navigationTrigger).toBeFocused();
    await navigationTrigger.press("Enter");

    await expect(memberMenu).toBeVisible();
    await expectNoHorizontalOverflow(page, mobileViewport.width);
  },
);

authenticatedTest(
  "fails a revoked Member closed on the next request",
  async ({ page, revokeMember }) => {
    await page.goto("/roles");
    await revokeMember();
    await page.goto("/roles");

    await expect(page).toHaveURL("/not-authorized");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: auth.notAuthorized.title,
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: sidebar.newChat })).toHaveCount(
      0,
    );

    await page.goto("/chat");
    await expect(page).toHaveURL("/not-authorized");

    await page.goto("/does-not-exist");
    await expect(page).toHaveURL("/not-authorized");
  },
);
