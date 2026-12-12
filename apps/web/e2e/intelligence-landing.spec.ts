import { expect, test, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

import { expectNoAccessibilityViolations } from "./accessibility";

const landing = englishMessages.Product.IntelligenceLanding;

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
  await page.goto("/intelligence#agent-demo");
  await expect(demo(page).getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(async () => {
      await page.clock.runFor(16);
      return progress(page);
    })
    .toBeGreaterThan(0);
}

test("types, calls, and streams five archived intelligence page agent demos in a 47.5-second loop", async ({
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

test("freezes archived intelligence page agent demo progress when paused, offscreen, or in a hidden tab", async ({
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

test("shows completed selectable archived intelligence page agent responses with reduced motion on a phone", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/intelligence#agent-demo");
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
  await page.emulateMedia({ reducedMotion });
  await page.goto("/intelligence#intelligence-engine");
  await page.evaluate(() => document.fonts.ready);
  const engine = page.getByRole("region", {
    name: landing.engineTitle,
    exact: true,
  });
  const card = engine.locator(".engine-visual");
  const prompt = card.locator(".engine-prompt");
  await card.evaluate((el) =>
    el.scrollIntoView({ behavior: "instant", block: "center" }),
  );
  await expect(prompt).toBeInViewport({ ratio: 0.5 });
  return { engine, card, prompt };
}

test("reveals the archived intelligence page prediction diagram from top to bottom before typing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
  const { card, prompt } = await openEngine(page, "no-preference");
  const fullText = prompt.locator(".engine-prompt-text");
  const typing = prompt.locator(".engine-prompt-typing");
  const initialBox = await card.boundingBox();

  await expect(card).toHaveClass(/is-flowing/);
  const revealDelays = await card
    .locator(
      ".engine-sources, .engine-wire-branches, .engine-wire-arrow, .engine-graph, .engine-prompt",
    )
    .evaluateAll((elements) =>
      elements.map((element) =>
        parseFloat(getComputedStyle(element).animationDelay),
      ),
    );
  expect(revealDelays).toHaveLength(6);
  expect(
    revealDelays.every(
      (delay, index) => index === 0 || delay > revealDelays[index - 1]!,
    ),
  ).toBe(true);
  await expect(fullText).toHaveText(landing.predictionPrompt);
  await expect(typing).toHaveAttribute("aria-hidden", "true");
  await expect
    .poll(async () => {
      await page.clock.runFor(32);
      return typing.textContent();
    })
    .not.toBe("");
  const partialPrompt = (await typing.textContent()) ?? "";
  expect(landing.predictionPrompt.startsWith(partialPrompt)).toBe(true);
  expect(partialPrompt.length).toBeLessThan(landing.predictionPrompt.length);
  expect(await card.boundingBox()).toEqual(initialBox);

  await page.clock.runFor(2_650);
  await expect(typing).toHaveCount(0);
  await expect(fullText).toHaveCSS("opacity", "1");
  await expect(fullText).toHaveText(landing.predictionPrompt);
  expect(await card.boundingBox()).toEqual(initialBox);
});

test("shows the prediction inputs and complete prompt on a phone with reduced motion", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const { engine, card, prompt } = await openEngine(page, "reduce");
  await expect(engine.getByText(landing.engineDescription)).toBeVisible();
  const inputs = card.getByRole("list", { name: landing.predictionInputs });
  await expect(inputs.getByRole("listitem")).toHaveCount(3);
  for (const path of ["/careers", "/roles", "/flows"]) {
    await expect(inputs.getByText(path, { exact: true })).toBeVisible();
  }
  await expect(
    card.getByRole("heading", { name: landing.predictionEngineTitle }),
  ).toBeVisible();
  await expect(card.getByText("/insights", { exact: true })).toBeVisible();
  await expect(prompt).toHaveText(landing.predictionPrompt);
  await expect(card).not.toContainText("Example prompt");
  await expect(prompt.locator(".engine-prompt-typing")).toHaveCount(0);
  expect(await engine.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
    320,
  );
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    include: "#intelligence-engine",
    attachmentName: "intelligence-engine-mobile-accessibility",
  });
});
