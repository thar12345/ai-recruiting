import { expect, test as anonymousTest, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";

const auth = englishMessages.Product.Auth;
const landing = englishMessages.Product.Landing;
const intelligence = englishMessages.Product.IntelligenceLanding;
const shell = englishMessages.Product.Shell;
const sidebar = englishMessages.Product.Chat.shell.sidebar;
const viewports = [
  { height: 900, label: "desktop", width: 1_440 },
  { height: 568, label: "mobile", width: 320 },
] as const;
const globeCards = [
  {
    category: "Talent Discovery",
    metric: "100M+",
    description:
      "Professional profiles connected by experience, skills and career context.",
    endpoint: "/search",
    request: {
      query: "Early-stage AEs who built outbound sales",
    },
  },
  {
    category: "Company Intelligence",
    metric: "93K+",
    description:
      "Startups mapped across organizational structures, growth and workforce composition.",
    endpoint: "/companies",
    request: {
      company: "Ramp",
      include: ["headcount", "teams", "growth"],
    },
  },
  {
    category: "Talent Flows",
    metric: "50M+",
    description:
      "Career transitions connecting people, companies and industries.",
    endpoint: "/flows",
    request: {
      source: "Stripe",
      role: "Engineering",
      direction: "outbound",
    },
  },
  {
    category: "Career Intelligence",
    metric: "250M+",
    description:
      "Career events revealing professional progression, promotions and tenure.",
    endpoint: "/careers",
    request: {
      company: "Ramp",
      transition: "SDR to AE",
      include: ["tenure", "promotion_time"],
    },
  },
  {
    category: "Role Intelligence",
    metric: "10M+",
    description:
      "Historical job descriptions revealing the experience behind every role.",
    endpoint: "/roles",
    request: {
      company: "Stripe",
      title: "Account Executive",
      as_of: "2024-01-01",
    },
  },
  {
    category: "Market Signals",
    metric: "24/7",
    description:
      "Continuous intelligence on the events reshaping the workforce.",
    endpoint: "/signals",
    request: {
      industry: "AI Infrastructure",
      signals: ["hiring", "funding", "leadership"],
      period: "7d",
    },
  },
  {
    category: "Compensation Intelligence",
    metric: "5M+",
    description:
      "Compensation observations illuminating the economics of talent.",
    endpoint: "/compensation",
    request: {
      role: "Founding Account Executive",
      location: "New York",
      stage: "Series A",
    },
  },
  {
    category: "Historical Intelligence",
    metric: "10+ years",
    description:
      "Historical workforce intelligence connecting past decisions with emerging trends.",
    endpoint: "/history",
    request: {
      company: "Datadog",
      from: "2018-01-01",
      to: "2026-01-01",
      metric: "engineering_headcount",
    },
  },
  {
    category: "Outcome Intelligence",
    metric: "100K+",
    description:
      "Hiring outcomes connecting professional experience with real-world decisions.",
    endpoint: "/outcomes",
    request: {
      role: "Founding AE",
      stage: "Series A",
      group_by: "previous_employer",
      metric: "offer_rate",
    },
  },
  {
    category: intelligence.insightsCategory,
    metric: intelligence.insightsMetric,
    description: intelligence.insightsDescription,
    endpoint: "/insights",
    request: {
      query:
        "Where should a Series A fintech startup recruit its first enterprise account executive, and why?",
    },
  },
] as const;

async function readCardProgress(page: Page) {
  const offset = await page
    .getByRole("progressbar")
    .locator(".intelligence-card-progress-fill")
    .getAttribute("stroke-dashoffset");
  expect(offset).not.toBeNull();
  return 1 - Number(offset);
}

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
        page.locator('link[rel="icon"][href^="/favicon.ico"]'),
      ).toHaveAttribute("href", /^\/favicon\.ico(?:\?|$)/);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const faviconPath =
          colorScheme === "light"
            ? "/brand/provena-logo-black.svg"
            : "/brand/provena-logo.svg";
        const mark = main.getByRole("img", {
          name: auth.appName,
          exact: true,
        });
        await expect(mark).toHaveCount(1);
        // The page sits on the landing page's night sky in both themes.
        await expect(mark).toHaveAttribute("src", "/brand/provena-logo.svg");
        await expect(mark.locator("..")).toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)",
        );
        await expect(
          page.locator(
            `link[rel="icon"][media="(prefers-color-scheme: ${colorScheme})"]`,
          ),
        ).toHaveAttribute("href", faviconPath);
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
      .getByRole("region", { name: landing.closingTitle })
      .getByRole("button", { name: landing.startSearch });
    await expect(page.getByRole("contentinfo")).toContainText(
      landing.footerTagline,
    );
    await start.press("Enter");
    const dialog = page.getByRole("dialog", { name: landing.startSearch });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: landing.searchName }),
    ).toBeFocused();
    await expect(
      dialog.getByRole("textbox", { name: landing.searchWebsite }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(start).toBeFocused();
    await expectNoHorizontalOverflow(page, 390);
  },
);

anonymousTest(
  "keeps the public hero portal visible with reduced motion or unavailable WebGL",
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();

    const hero = main.locator('[aria-labelledby="hero-title"]');
    const art = hero.locator(".hero-art");
    const canvas = art.locator("canvas");
    const still = new URL(
      "/landing-assets/assets/portal-night-still.webp",
      page.url(),
    );
    await expect(art).toHaveAttribute("aria-hidden", "true");
    await expect(art).toHaveCSS("background-image", `url("${still.href}")`);
    await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
    }, still.href);
    await expect(canvas).toHaveCSS("opacity", "0");

    await canvas.evaluate((element) => {
      Object.defineProperty(element, "getContext", {
        value: (kind: string) => {
          element.setAttribute("data-requested-context", kind);
          return null;
        },
      });
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(canvas).toHaveAttribute("data-requested-context", /^webgl/);
    await expect(canvas).toHaveCSS("opacity", "0");
    await expect(art).toBeInViewport();
    await hero.getByRole("link").click({ trial: true });
  },
);

anonymousTest(
  "opens the public hero portal in place on scroll and reverses at the top",
  async ({ page }) => {
    const viewport = { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const hero = page.locator(".hero");
    const art = hero.locator(".hero-art");
    const header = page.getByRole("banner");
    const destination = page.locator(".hero-destination");
    const introduction = page.locator("#intel");
    const sectionHeading = introduction.getByRole("heading", { level: 2 });
    const more = hero.getByRole("link", { name: "See more" });
    const scrollPosition = () => page.evaluate(() => scrollY);

    await expect(more).toBeInViewport();
    await expect(destination).toHaveJSProperty("inert", true);
    await expect(art).toHaveCSS("opacity", "1");
    await expect(header).toHaveCSS("position", "fixed");
    const headerAtTop = await header.boundingBox();

    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    await page.mouse.wheel(0, 90);
    await expect(destination).toHaveCSS("opacity", "1");
    await expect(art).toHaveCSS("opacity", "0");
    expect(await scrollPosition()).toBe(0);
    await expect(page).toHaveURL("/");
    await expect(header).toHaveClass(/is-on-content/);
    expect(await header.boundingBox()).toEqual(headerAtTop);
    await expect(destination).toHaveJSProperty("inert", false);
    await expect(sectionHeading).toBeInViewport();

    await page.evaluate(() => {
      document.addEventListener(
        "wheel",
        () => {
          // Exercise a wheel event timestamped later than the next frame's timestamp.
          const readTime = performance.now.bind(performance);
          performance.now = () => {
            performance.now = readTime;
            return readTime() + 250;
          };
        },
        { capture: true, once: true },
      );
    });
    await page.mouse.wheel(0, -90);
    await expect(art).toHaveCSS("opacity", "1");
    await expect(more).toBeVisible();
    await expect(destination).toHaveJSProperty("inert", true);
    await expect(more).toHaveCSS("opacity", "1");
    expect(await scrollPosition()).toBe(0);
    await expect
      .poll(async () => {
        // Sample unobstructed artwork below the header, including the static fallback.
        const sample = await page.screenshot({
          clip: { x: 16, y: 120, width: 4, height: 4 },
        });
        return page.evaluate(
          async (bytes) => {
            const image = await createImageBitmap(
              new Blob([new Uint8Array(bytes)]),
            );
            const context = new OffscreenCanvas(1, 1).getContext("2d");
            if (!context) throw new Error("Cannot sample portal artwork");
            context.drawImage(image, 0, 0, 1, 1);
            image.close();
            const pixel = context.getImageData(0, 0, 1, 1).data;
            return Math.max(...pixel.subarray(0, 3));
          },
          [...sample],
        );
      })
      .toBeLessThan(220);

    await more.press("Enter");
    await expect(page).toHaveURL(/#intel$/);
    await expect(introduction).toBeFocused();
    await expect(art).toHaveCSS("opacity", "0");
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 90);
        return scrollPosition();
      })
      .toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page, viewport.width);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(hero).toHaveCSS("position", "relative");
    await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
    await more.click();
    await expect(page).toHaveURL(/#intel$/);
    await expect(sectionHeading).toBeInViewport();
    expect(await scrollPosition()).toBeGreaterThan(0);
  },
);

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  anonymousTest(
    `returns to the public home hero from the mobile introduction with motion preference ${reducedMotion}`,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion });
      await page.goto("/");
      const main = page.getByRole("main");
      const heading = main.getByRole("heading", { level: 1 });
      const more = main.getByRole("link", { name: "See more", exact: true });
      const back = main.getByRole("link", {
        name: landing.goBack,
        exact: true,
      });

      await expect(heading).toBeInViewport();
      await more.click();
      await expect(page).toHaveURL(/#intel$/);
      await expect(back).toBeInViewport();
      await back.click();
      await expect(page).toHaveURL(/#top$/);
      await expect(heading).toBeInViewport();
      await expect(more).toBeInViewport();
      await expect(more).toHaveCSS("opacity", "1");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    },
  );
}

anonymousTest(
  "shows a static Talent Intelligence introduction on the archived intelligence page",
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/intelligence#intel");
    const introduction = page.locator("#intel");
    const copy = introduction.locator(".introduction-copy");
    const heading = copy.getByRole("heading", { level: 2 });
    const back = introduction.getByRole("link", {
      name: intelligence.goBack,
      exact: true,
    });
    await expect(back).toBeInViewport();
    const backBottom = await back.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    const kickerTop = await copy
      .getByText("Introducing", { exact: true })
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(backBottom).toBeLessThanOrEqual(kickerTop);
    await expect(heading).toBeInViewport();
    await expect(heading).toHaveAccessibleName("Talent Intelligence");
    await expect(copy.getByRole("paragraph")).toHaveText([
      "Introducing",
      intelligence.introductionDescription,
    ]);
    expect(
      await heading.evaluate(
        (title) => title.getAnimations({ subtree: true }).length,
      ),
    ).toBe(0);
    await expect(
      introduction.getByRole("button", { name: "Start a search" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Capabilities" }),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 320);
    await page.setViewportSize({ width: 1_440, height: 900 });
    await expect(heading).toBeInViewport();
    await expect(back).toBeHidden();
  },
);

anonymousTest(
  "rotates the archived intelligence page talent globe automatically and on demand",
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/intelligence#intel");
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    await globe.scrollIntoViewIfNeeded();
    await expect(globe).toHaveAttribute("aria-pressed", "false");
    const canvas = globe.locator("canvas");
    await expect(canvas).toBeInViewport();
    const frame = () =>
      canvas.evaluate((surface: HTMLCanvasElement) => surface.toDataURL());
    const expectNewFrame = (before: string) =>
      expect.poll(async () => (await frame()) !== before).toBe(true);

    const beforeRotation = await frame();
    await expectNewFrame(beforeRotation);
    await globe.press("Space");
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    await globe.press("Space");
    await expect(globe).toHaveAttribute("aria-pressed", "false");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await globe.scrollIntoViewIfNeeded();
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    await globe.hover({ position: { x: 80, y: 80 } });
    await page.mouse.down();
    const beforeDrag = await frame();
    const beforeDragProgress = await readCardProgress(page);
    await globe.hover({ position: { x: 80, y: 120 } });
    expect((await frame()) === beforeDrag).toBe(true);
    await globe.hover({ position: { x: 130, y: 120 } });
    await expectNewFrame(beforeDrag);
    expect(await readCardProgress(page)).toBeGreaterThan(beforeDragProgress);
    await page.mouse.up();
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    const beforeKey = await frame();
    await globe.press("ArrowRight");
    await expectNewFrame(beforeKey);
    await expectNoHorizontalOverflow(page, 320);
  },
);

anonymousTest(
  "shows the matching marker card as the archived intelligence page globe turns",
  async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/intelligence#intel");
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    await expect(globe).toHaveAttribute("aria-controls", "globe-cards");
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    const cards = page.locator("#globe-cards .intelligence-card");
    await expect(cards).toHaveCount(globeCards.length);
    await expect(cards.filter({ visible: true })).toHaveCount(1);
    const colors = await cards.evaluateAll((items) =>
      items.map((item) => getComputedStyle(item).backgroundColor),
    );
    expect(new Set(colors).size).toBe(1);
    const active = page.locator("#globe-cards").getByRole("article");
    await expect(active).toHaveCount(1);
    const heading = active.getByRole("heading", { level: 3 });
    await expect(heading).toHaveText(globeCards[0].category);
    await globe.press("ArrowRight");
    await expect(heading).toHaveText(globeCards[1].category);
    await page.clock.fastForward(7_000);
    await expect(heading).toHaveText(globeCards[1].category);
    await globe.press("ArrowLeft");
    await expect(heading).toHaveText(globeCards[0].category);
  },
);

anonymousTest(
  "cycles all ten archived intelligence page globe cards at six-second intervals",
  async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/intelligence#intel");
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    await globe.scrollIntoViewIfNeeded();
    await globe.press("Space");
    await expect(globe).toHaveAttribute("aria-pressed", "false");
    const activeCard = page.locator("#globe-cards").getByRole("article");
    const expectCard = async ({
      category,
      metric,
      description,
      endpoint,
      request,
    }: (typeof globeCards)[number]) => {
      await expect(activeCard).toHaveCount(1);
      await expect(activeCard.getByRole("heading", { level: 3 })).toHaveText(
        category,
      );
      await expect(activeCard.getByRole("paragraph")).toHaveText([
        metric,
        description,
      ]);
      await expect(
        activeCard.locator(".intelligence-request-endpoint"),
      ).toHaveText(`POST ${endpoint}`);
      const example = await activeCard.locator("pre code").innerText();
      expect(JSON.parse(example)).toEqual(request);
      await expect(
        activeCard.getByRole("button", {
          name: `Copy ${category} request JSON`,
          exact: true,
        }),
      ).toBeVisible();
    };
    const progress = page.getByRole("progressbar");
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("aria-valuemax", "6");
    await page.clock.runFor(32);
    await page.clock.fastForward(5_768);
    expect(await readCardProgress(page)).toBeCloseTo(5.8 / 6, 1);
    await expect(progress).toHaveAttribute("aria-valuenow", "5");
    await expect(progress).toHaveAttribute(
      "aria-valuetext",
      "1 second remaining",
    );
    await expectCard(globeCards[0]);
    await page.clock.fastForward(400);
    expect(await readCardProgress(page)).toBeCloseTo(0.2 / 6, 1);
    await expect(progress).toHaveAttribute("aria-valuenow", "0");
    await expect(progress).toHaveAttribute(
      "aria-valuetext",
      "6 seconds remaining",
    );
    for (const card of globeCards.slice(1)) {
      await expectCard(card);
      await page.clock.fastForward(6_000);
    }
    await expectCard(globeCards[0]);
  },
);

anonymousTest(
  "keeps the archived intelligence page globe rotating on hover and controls it from the card timer",
  async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/intelligence#intel");
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    const deck = page.locator("#globe-cards");
    const heading = deck
      .getByRole("article")
      .getByRole("heading", { level: 3 });
    const play = deck.getByRole("button", {
      name: "Play card rotation",
      exact: true,
    });
    const pause = deck.getByRole("button", {
      name: "Pause card rotation",
      exact: true,
    });

    await expect(play).toBeVisible();
    await expect(deck.getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "6 seconds remaining",
    );
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    await play.click();
    await expect(pause).toBeFocused();
    await expect(globe).toHaveAttribute("aria-pressed", "false");
    await heading.hover();
    await page.clock.runFor(32);
    await page.clock.fastForward(6_000);
    await expect(heading).toHaveText(globeCards[1].category);

    await pause.click();
    await expect(play).toBeFocused();
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    const held = await readCardProgress(page);
    await page.clock.fastForward(7_000);
    expect(await readCardProgress(page)).toBe(held);
    await expect(heading).toHaveText(globeCards[1].category);

    await play.press("Space");
    await expect(pause).toBeFocused();
    await expect(globe).toHaveAttribute("aria-pressed", "false");
    await page.clock.runFor(32);
    await page.clock.fastForward(6_000);
    await expect(heading).toHaveText(globeCards[2].category);
    await globe.press("Space");
    await expect(play).toBeVisible();
    await expect(globe).toHaveAttribute("aria-pressed", "true");
  },
);

anonymousTest(
  "selects archived intelligence page globe cards with labeled dots and preserves playback",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/intelligence#intel");
    const group = page.getByRole("group", {
      name: "Choose a talent intelligence card",
    });
    const dots = group.getByRole("button");
    const activeDot = group.locator('[aria-current="true"]');
    const heading = page
      .locator("#globe-cards")
      .getByRole("article")
      .getByRole("heading", { level: 3 });
    const expectSelection = async (category: string) => {
      await expect(activeDot).toHaveAccessibleName(category);
      await expect(heading).toHaveText(category);
    };
    await expect(dots).toHaveCount(globeCards.length);
    expect(
      await dots.evaluateAll((items) =>
        items.map((item) => item.getAttribute("aria-label")),
      ),
    ).toEqual(globeCards.map((card) => card.category));
    await expectSelection("Talent Discovery");
    const last = group.getByRole("button", {
      name: intelligence.insightsCategory,
    });
    await last.hover();
    await expect(last.locator(".intelligence-dot-label")).toHaveText(
      intelligence.insightsCategory,
    );
    await expect(last.locator(".intelligence-dot-label")).toBeVisible();
    await last.click();
    await expectSelection(intelligence.insightsCategory);
    expect(await readCardProgress(page)).toBeCloseTo(0, 3);
    await page.clock.fastForward(7_000);
    await expectSelection(intelligence.insightsCategory);
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    await globe.press("ArrowRight");
    await expectSelection("Talent Discovery");
    await page.getByRole("button", { name: "Play card rotation" }).click();
    const company = group.getByRole("button", { name: "Company Intelligence" });
    await company.press("Enter");
    await expect(company.locator(".intelligence-dot-label")).toBeVisible();
    await expectSelection("Company Intelligence");
    await expect(
      page.getByRole("button", { name: "Pause card rotation" }),
    ).toBeVisible();
    await company.hover();
    await page.clock.runFor(32);
    await page.clock.fastForward(5_800);
    await expectSelection("Company Intelligence");
    await page.clock.fastForward(400);
    await expectSelection("Talent Flows");
    await expectNoHorizontalOverflow(page, 320);
  },
);

anonymousTest(
  "animates an archived intelligence page globe dot jump while paused and keeps dragging in sync",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/intelligence#intel");
    await page.getByRole("button", { name: "Pause card rotation" }).click();
    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    const canvas = globe.locator("canvas");
    const group = page.getByRole("group", {
      name: "Choose a talent intelligence card",
    });
    const last = group.getByRole("button", {
      name: intelligence.insightsCategory,
    });
    const frame = () =>
      canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    const before = await frame();
    await last.click();
    await page.clock.runFor(64);
    const turning = await frame();
    expect(turning === before).toBe(false);
    await page.clock.runFor(160);
    await expect(group.locator('[aria-current="true"]')).toHaveAccessibleName(
      /^(Talent Discovery|Talent Insights)$/,
    );
    await page.clock.fastForward(740);
    await expect(last).toHaveAttribute("aria-current", "true");
    expect((await frame()) === turning).toBe(false);
    await expect(globe).toHaveAttribute("aria-pressed", "true");
    await globe.scrollIntoViewIfNeeded();
    const bounds = await globe.boundingBox();
    if (!bounds) throw new Error("The globe must be visible to drag.");
    const startX = bounds.x + bounds.width * 0.25;
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(startX + bounds.width * 0.35, y, { steps: 8 });
    await page.mouse.up();
    const active = group.locator('[aria-current="true"]');
    await expect(active).not.toHaveAccessibleName(
      intelligence.insightsCategory,
    );
    await expect(
      page
        .locator("#globe-cards")
        .getByRole("article")
        .getByRole("heading", { level: 3 }),
    ).toHaveText((await active.getAttribute("aria-label")) ?? "");
  },
);

anonymousTest(
  "copies the focused archived intelligence page globe card’s request JSON",
  async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/intelligence#intel");

    const globe = page.getByRole("button", {
      name: "Talent intelligence globe",
    });
    await globe.press("Space");
    await globe.press("ArrowRight");
    const active = page.locator("#globe-cards").getByRole("article");
    const copy = active.getByRole("button", {
      name: "Copy Company Intelligence request JSON",
      exact: true,
    });
    await globe.press("Tab");
    const playback = page.getByRole("button", { name: "Pause card rotation" });
    await expect(playback).toBeFocused();
    await playback.press("Tab");
    await expect(copy).toBeFocused();
    const heldProgress = await readCardProgress(page);
    await page.clock.fastForward(7_000);
    await expect(copy).toBeFocused();
    expect(await readCardProgress(page)).toBe(heldProgress);

    const json = await active.locator("pre code").innerText();
    expect(JSON.parse(json)).toEqual(globeCards[1].request);
    await copy.press("Enter");
    await expect(page.locator("#intel").getByRole("status")).toHaveText(
      "Request JSON copied.",
    );
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(json);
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
    const join = header.getByRole("button", { name: landing.startSearch });
    const dialog = page.getByRole("dialog", { name: landing.startSearch });
    await expect(dialog).toBeHidden();
    await expect(join).toBeEnabled();
    await join.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL("/");
    const form = dialog.getByRole("form");
    const name = form.getByRole("textbox", { name: landing.searchName });
    const email = form.getByRole("textbox", { name: landing.searchEmail });
    const website = form.getByRole("textbox", {
      name: landing.searchWebsite,
    });
    const button = form.getByRole("button", { name: landing.startSearch });
    const close = dialog.getByRole("button", { name: landing.closeSearch });
    await expect(form.getByRole("textbox")).toHaveCount(3);
    await expect(form.getByRole("combobox")).toHaveCount(0);
    await expect(name).toBeFocused();
    await name.press("Tab");
    await expect(email).toBeFocused();
    await expect(name).toHaveJSProperty("required", true);
    await expect(email).toHaveJSProperty("required", true);
    await expect(website).toHaveJSProperty("required", false);
    await email.fill("alex@example.invalid");
    await button.click();
    await expect(name).toBeFocused();
    expect(submissions).toHaveLength(0);
    await name.fill("Alex Example");
    await email.fill("invalid-email");
    await button.click();
    await expect(email).toBeFocused();
    expect(
      await email.evaluate(
        (field: HTMLInputElement) => field.validity.typeMismatch,
      ),
    ).toBe(true);
    expect(submissions).toHaveLength(0);

    await email.fill("alex@example.invalid");
    await button.click();

    const status = form.getByRole("status");
    await expect(status).toHaveText(landing.searchUnavailable);
    await expect(name).toHaveValue("Alex Example");
    await expect(email).toHaveValue("alex@example.invalid");
    await button.click();
    await expect(status).toHaveText(landing.searchReceived);
    expect(submissions).toHaveLength(2);
    expect(submissions[0]).toEqual(submissions[1]);
    expect(submissions[1]).toEqual({
      requestId: expect.any(String),
      request: { name: "Alex Example", email: "alex@example.invalid" },
    });
    await expect(page).toHaveURL("/");
    await expect(name).toHaveValue("");
    await expect(email).toHaveValue("");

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
    await expect(join).toBeFocused();

    const closingTrigger = page
      .getByRole("region", { name: landing.closingTitle })
      .getByRole("button", { name: landing.startSearch });
    await closingTrigger.click();
    await expect(dialog).toBeVisible();
    await name.fill("Sam Example");
    await email.fill("sam@example.invalid");
    await website.fill("https://example.invalid/");
    await expect(status).toHaveText("");
    await button.click();
    await expect(status).toHaveText(landing.searchReceived);
    expect(submissions).toHaveLength(3);
    expect(submissions[2]).toEqual({
      requestId: expect.any(String),
      request: {
        name: "Sam Example",
        email: "sam@example.invalid",
        website: "https://example.invalid/",
      },
    });
    await close.click();
    await expect(dialog).toBeHidden();
    await expect(closingTrigger).toBeFocused();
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

for (const viewport of viewports) {
  anonymousTest(
    `opens the public privacy policy from the home footer on ${viewport.label}`,
    async ({ page }, testInfo) => {
      const privacy = englishMessages.Product.Privacy;
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });

      await page.goto("/");
      const link = page
        .getByRole("contentinfo")
        .getByRole("link", { name: landing.privacyPolicy, exact: true });
      await expect(link).toHaveAttribute("href", "/privacy");
      await link.click();

      await expect(page).toHaveURL("/privacy");
      await expect(page).toHaveTitle(privacy.metaTitle);
      await expect(
        page.getByRole("heading", { level: 1, name: privacy.title }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { level: 2, name: privacy.google.title }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: "Google API Services User Data Policy",
          exact: true,
        }),
      ).toHaveAttribute(
        "href",
        "https://developers.google.com/terms/api-services-user-data-policy",
      );
      await expectNoHorizontalOverflow(page, viewport.width);
      await expectNoAccessibilityViolations({
        attachmentName: `privacy-${viewport.label}-axe-results`,
        page,
        testInfo,
      });

      const reload = await page.reload();
      expect(reload?.status()).toBe(200);
      await expect(page).toHaveURL("/privacy");
    },
  );
}
