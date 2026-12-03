import { expect, test, type Page } from "@playwright/test";

import { expectNoAccessibilityViolations } from "./accessibility";

const endpoints = [
  "/search",
  "/companies",
  "/flows",
  "/roles",
  "/signals",
] as const;
const demo = (page: Page) =>
  page.getByRole("region", { name: "Built for agents." });

function progress(page: Page) {
  return demo(page)
    .locator('[aria-current="true"] .agent-demo-progress span')
    .evaluate(
      (fill) => new DOMMatrixReadOnly(getComputedStyle(fill).transform).a,
    );
}

async function openPlayingDemo(page: Page) {
  await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#agent-demo");
  await expect(demo(page).getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(async () => {
      await page.clock.runFor(16);
      return progress(page);
    })
    .toBeGreaterThan(0);
}

test("types, calls, and streams five public home agent demos in a 47.5-second loop", async ({
  page,
}) => {
  await openPlayingDemo(page);
  const active = demo(page).getByRole("article");
  const query = active.locator(".agent-demo-query");
  const response = active.locator(".agent-demo-response");
  const note = active.locator(".agent-demo-note");
  const question =
    "Find account executives who built outbound sales from scratch at fintech startups.";
  await page.clock.fastForward(1_200);
  const partialQuery = await query.innerText();
  expect(partialQuery.length).toBeGreaterThan(0);
  expect(partialQuery.length).toBeLessThan(question.length);
  expect(question.startsWith(partialQuery.trim())).toBe(true);
  await expect(active).toContainText("Connecting to Provena...");
  await expect(response).toHaveText("Awaiting response...");
  await expect(note).toBeHidden();

  await page.clock.fastForward(1_400);
  await expect(query).toHaveText(question);
  await expect(active).toContainText("Calling POST /search...");
  await page.clock.fastForward(1_200);
  await expect(active).toContainText("Called Provena · POST /search");
  const partialResponse = await response.innerText();
  expect(partialResponse.trimStart()).toMatch(/^\{/);
  await expect(note).toBeHidden();
  await page.clock.fastForward(1_500);
  const completeResponse = await response.innerText();
  expect(completeResponse.startsWith(partialResponse)).toBe(true);
  expect(completeResponse.length).toBeGreaterThan(partialResponse.length);
  expect(JSON.parse(completeResponse).results[0].name).toBe("Alex Morgan");
  await expect(note).toBeVisible();
  const tokenColor = (selector: string) =>
    response
      .locator(selector)
      .first()
      .evaluate((token) => getComputedStyle(token).color);
  expect(await tokenColor(".agent-json-key")).not.toBe(
    await tokenColor(".agent-json-string"),
  );

  await page.clock.fastForward(4_000);
  expect(await progress(page)).toBeGreaterThan(0.97);
  await expect(active).toHaveAttribute("data-endpoint", endpoints[0]);
  await page.clock.fastForward(400);
  for (const endpoint of endpoints.slice(1)) {
    await expect(active).toHaveAttribute("data-endpoint", endpoint);
    await expect(
      demo(page).getByRole("link", { name: new RegExp(endpoint) }),
    ).toHaveAttribute("aria-current", "true");
    await page.clock.fastForward(9_500);
  }
  await expect(active).toHaveAttribute("data-endpoint", endpoints[0]);
});

test("freezes public home agent demo progress when paused, offscreen, or in a hidden tab", async ({
  page,
}) => {
  await openPlayingDemo(page);
  await page.clock.fastForward(800);
  const section = demo(page);
  const expectFrozen = async () => {
    const before = await progress(page);
    await page.clock.fastForward(12_000);
    expect(await progress(page)).toBe(before);
  };
  await section.getByRole("button", { name: "Pause" }).press("Space");
  await expectFrozen();
  await section.getByRole("link", { name: /\/flows/ }).press("Enter");
  await expect(
    section.getByRole("article").locator(".agent-demo-response"),
  ).toContainText("observed_transitions");
  await section.getByRole("button", { name: "Play" }).press("Space");

  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect(section).not.toBeInViewport();
  await page.clock.runFor(32);
  await expectFrozen();
  await section
    .locator(".agent-demo-panel")
    .evaluate((panel) =>
      panel.scrollIntoView({ behavior: "instant", block: "center" }),
    );
  await expect(section).toBeInViewport();
  await page.clock.runFor(32);
  const setTabHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: value ? "hidden" : "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setTabHidden(true);
  await expectFrozen();
  await setTabHidden(false);
  await page.clock.runFor(32);
  const resumed = await progress(page);
  await page.clock.fastForward(500);
  expect(await progress(page)).toBeGreaterThan(resumed);
});

test("shows completed selectable public home agent responses with reduced motion on a phone", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#agent-demo");
  const section = demo(page);
  await expect(section.getByRole("heading", { level: 2 })).toBeVisible();
  await expect(section.getByRole("navigation").getByRole("link")).toHaveText([
    ...endpoints,
  ]);
  const active = section.getByRole("article");
  await page.clock.fastForward(12_000);
  await expect(active).toHaveAttribute("data-endpoint", "/search");
  const expectedResponse = {
    "/search": { results: [expect.objectContaining({ name: "Alex Morgan" })] },
    "/companies": { sales_headcount: [18, 37, 64] },
    "/flows": { observed_transitions: 240 },
    "/roles": { source: "Archived job description" },
    "/signals": {
      signals: expect.arrayContaining([
        expect.objectContaining({ company: "Fieldwork Labs" }),
      ]),
    },
  };
  for (const endpoint of endpoints) {
    const link = section.getByRole("link", { name: new RegExp(endpoint) });
    await link.press("Enter");
    await expect(link).toHaveAttribute("aria-current", "true");
    await expect(
      active.getByRole("region", { name: `JSON response for ${endpoint}` }),
    ).toBeFocused();
    await expect(active).toContainText(`Called Provena · POST ${endpoint}`);
    const response = active.locator(".agent-demo-response");
    const note = active
      .getByRole("region", { name: `JSON response for ${endpoint}` })
      .locator(".agent-demo-note");
    await expect(note).toBeVisible();
    await expect(response).not.toContainText(await note.innerText());
    expect(JSON.parse(await response.innerText())).toMatchObject(
      expectedResponse[endpoint],
    );
    if (endpoint === "/companies") {
      await expect(response.locator(".agent-json-number")).toHaveText([
        "18",
        "37",
        "64",
        "22",
      ]);
    }
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    include: "#agent-demo",
    attachmentName: "agent-demo-mobile-accessibility",
  });
});

async function openEngine(
  page: Page,
  reducedMotion: "no-preference" | "reduce",
) {
  await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
  await page.emulateMedia({ reducedMotion });
  await page.goto("/#intelligence-engine");
  const engine = page.getByRole("region", {
    name: "Greater than the sum of its parts.",
    exact: true,
  });
  const card = engine.locator(".engine-visual");
  await card.evaluate((el) =>
    el.scrollIntoView({ behavior: "instant", block: "center" }),
  );
  await expect(card).toBeInViewport({ ratio: 0.25 });
  await expect(card.locator(".engine-diagram")).toHaveClass(/is-flowing/);
  return { engine, card };
}

test("automatically flips the public home intelligence card for six and twelve seconds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  const { card } = await openEngine(page, "no-preference");
  const faces = card.locator(".engine-faces");
  const sources = card.locator(".engine-diagram");
  const insight = card.locator(".engine-terminal");
  const sourceBox = await card.boundingBox();
  expect(sourceBox).not.toBeNull();
  await expect(card.getByRole("button", { includeHidden: true })).toHaveCount(
    0,
  );
  await expect(
    card.getByRole("progressbar", { includeHidden: true }),
  ).toHaveCount(0);
  await expect(sources).toHaveCSS("backface-visibility", "hidden");
  await expect(insight).toHaveCSS("backface-visibility", "hidden");
  await expect(faces).toHaveCSS("transform-style", "preserve-3d");
  await expect(sources.locator(".engine-graph")).not.toHaveCSS(
    "animation-name",
    "none",
  );
  for (let cycle = 0; cycle < 2; cycle += 1) {
    await expect(sources).toHaveJSProperty("inert", false);
    await expect(insight).toHaveJSProperty("inert", true);
    await page.clock.fastForward(5_999);
    await expect(card).toHaveAttribute("data-view", "sources");
    await page.clock.fastForward(1);
    await expect(card).toHaveAttribute("data-view", "insight");
    await expect(sources).toHaveJSProperty("inert", true);
    await expect(insight).toHaveJSProperty("inert", false);
    expect(await card.boundingBox()).toEqual(sourceBox);
    await page.clock.fastForward(11_999);
    await expect(card).toHaveAttribute("data-view", "insight");
    await page.clock.fastForward(1);
    await expect(card).toHaveAttribute("data-view", "sources");
    expect(await card.boundingBox()).toEqual(sourceBox);
  }
});

test("shows the nine public home intelligence sources and their combined insight on a phone", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const { engine, card } = await openEngine(page, "reduce");
  for (const path of [
    "/search",
    "/companies",
    "/flows",
    "/careers",
    "/roles",
    "/signals",
    "/compensation",
    "/history",
    "/outcomes",
  ]) {
    await expect(engine.getByText(path, { exact: true })).toBeVisible();
  }
  await expect(
    engine.getByRole("heading", { name: "Provena Intelligence", exact: true }),
  ).toBeVisible();
  await expect(engine.locator(".engine-graph code")).toHaveText("/insights");
  await expect(card.locator(".engine-terminal")).toBeHidden();
  await page.clock.fastForward(6_000);
  await expect(card).toHaveAttribute("data-view", "insight");
  await expect(card.locator(".engine-diagram")).toBeHidden();
  await expect(card.locator(".engine-faces")).toHaveCSS("transform", "none");
  await expect(
    engine
      .getByRole("list", { name: "Synthesizing intelligence" })
      .getByRole("listitem"),
  ).toHaveCount(5);
  await expect(
    engine.getByText("Illustrative response", { exact: true }),
  ).toHaveCSS("opacity", "1");
  await expect(engine.locator(".engine-response code")).toBeVisible();
  const fullyRevealed = await card
    .locator(".intelligence-command, .engine-steps li, .engine-json-line")
    .evaluateAll((items) =>
      items.every((item) => getComputedStyle(item).opacity === "1"),
    );
  expect(fullyRevealed).toBe(true);
  expect(
    JSON.parse(await engine.locator("pre code").innerText()),
  ).toMatchObject({
    target_pool: "High-growth fintech",
    target_companies: ["Ramp", "Mercury"],
    experience: "Full-cycle enterprise sales",
    ote_usd: [180000, 240000],
  });
  const overflows = await engine
    .locator(".engine-visual")
    .evaluate((card) =>
      [
        card,
        ...card.querySelectorAll(
          ".engine-terminal, .intelligence-terminal-body, pre",
        ),
      ].some(
        (el) =>
          el.scrollHeight > el.clientHeight + 1 ||
          el.scrollWidth > el.clientWidth + 1,
      ),
    );
  expect(overflows).toBe(false);
  expect(await engine.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
    320,
  );
  await page.clock.resume();
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    include: "#intelligence-engine",
    attachmentName: "intelligence-engine-mobile-accessibility",
  });
});
