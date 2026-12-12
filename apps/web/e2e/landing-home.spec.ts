import { expect, test, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

import { expectNoAccessibilityViolations } from "./accessibility";

const landing = englishMessages.Product.Landing;

const cardCategories = [
  "Past · Career paths",
  "Past · Your team",
  "Present · Talent pools",
  "Present · Live signals",
  "Future · Move prediction",
  "Future · Your match",
] as const;

const consoleSteps = [
  { tab: "Signals", step: "Talent intelligence", shows: "2,140 AEs" },
  { tab: "Sourcing", step: "Sourcing agent", shows: "Sofia Kim" },
  {
    tab: "Outreach",
    step: "Outreach agent",
    shows: "Subject: Building sales from zero",
  },
  { tab: "Replies", step: "Reply agent", shows: "want to talk to you" },
  { tab: "Booking", step: "Scheduling agent", shows: "Ashby updated" },
] as const;

const agents = (page: Page) =>
  page.getByRole("region", { name: landing.agentsTitle, exact: true });

function progress(page: Page) {
  return agents(page)
    .locator('[aria-current="true"] .agent-demo-progress span')
    .evaluate(
      (fill) => new DOMMatrixReadOnly(getComputedStyle(fill).transform).a,
    );
}

async function expectNoHorizontalOverflow(page: Page, width: number) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
}

test("tells the public home recruiting story from intelligence to results on a phone", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#intel");

  const introduction = page.locator("#intel");
  await expect(
    introduction.getByRole("heading", { level: 2 }),
  ).toHaveAccessibleName(
    [
      landing.introductionTitlePast,
      landing.introductionTitlePresent,
      landing.introductionTitleFuture,
    ].join(" "),
  );
  await expect(introduction).toContainText(landing.introductionKicker);
  await expect(introduction).toContainText(landing.introductionDescription);
  const dots = introduction
    .getByRole("group", { name: "Choose a card" })
    .getByRole("button");
  await expect(dots).toHaveCount(cardCategories.length);
  for (const [index, category] of cardCategories.entries()) {
    await expect(dots.nth(index)).toHaveAccessibleName(category);
  }

  const engine = page.getByRole("region", {
    name: landing.engineTitle,
    exact: true,
  });
  await expect(engine).toContainText(landing.engineDescription);
  const inputs = engine
    .getByRole("list", { name: landing.engineInputs })
    .getByRole("listitem");
  await expect(inputs).toHaveCount(3);
  for (const [index, [label, detail]] of [
    [landing.engineFit, landing.engineFitDetail],
    [landing.engineWillingness, landing.engineWillingnessDetail],
    [landing.engineDecisions, landing.engineDecisionsDetail],
  ].entries()) {
    await expect(inputs.nth(index)).toContainText(label ?? "");
    await expect(inputs.nth(index)).toContainText(detail ?? "");
  }
  await expect(engine.locator(".engine-prompt")).toHaveText(
    landing.engineOutput,
  );

  const agentsSection = agents(page);
  await expect(agentsSection).toContainText(landing.agentsDescription);
  const tabs = agentsSection.getByRole("navigation").getByRole("link");
  await expect(tabs).toHaveCount(consoleSteps.length);
  for (const [index, { tab, step }] of consoleSteps.entries()) {
    await expect(tabs.nth(index)).toHaveAccessibleName(`${tab}, ${step}`);
  }

  const results = page.getByRole("region", {
    name: landing.resultsTitle,
    exact: true,
  });
  await expect(results.getByRole("term")).toHaveText([
    landing.resultCostLabel,
    landing.resultSpeedLabel,
    landing.resultRetentionLabel,
  ]);
  for (const note of [
    landing.resultCostNote,
    landing.resultSpeedNote,
    landing.resultRetentionNote,
    landing.resultsPricing,
  ]) {
    await expect(results.getByText(note, { exact: true })).toBeVisible();
  }

  const closing = page.getByRole("region", {
    name: landing.closingTitle,
    exact: true,
  });
  await expect(closing.getByText(landing.closingDescription)).toBeVisible();
  await expect(
    closing.getByRole("button", { name: landing.startSearch }),
  ).toBeVisible();

  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page, width);
  }
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    attachmentName: "public-home-story-accessibility",
  });
});

test("plays, holds on hover, and stops on a chosen public home agent console step", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2030-01-01T00:00:01Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/#agent-demo");
  const section = agents(page);
  const active = section.getByRole("article");
  const query = active.locator(".agent-demo-query");
  const status = active.locator(".agent-demo-status");
  const note = active.locator(".agent-demo-note");
  await expect
    .poll(async () => {
      await page.clock.runFor(16);
      return progress(page);
    })
    .toBeGreaterThan(0);

  await page.clock.fastForward(1_200);
  const question = "Where should we look for a founding AE?";
  const partialQuery = await query.innerText();
  expect(question.startsWith(partialQuery.trim())).toBe(true);
  expect(partialQuery.length).toBeLessThan(question.length);
  await expect(status).toHaveText("Sending to Provena...");
  await expect(note).toBeHidden();
  await page.clock.fastForward(4_000);
  await expect(query).toHaveText(question);
  await expect(status).toHaveText("Provena · Talent intelligence");
  await expect(active).toContainText(consoleSteps[0].shows);
  await expect(note).toBeVisible();

  await section.locator(".agent-demo-panel").hover();
  await page.clock.fastForward(20_000);
  await expect(active).toHaveAccessibleName("Talent intelligence");
  await page.mouse.move(0, 0);
  await page.clock.fastForward(5_000);
  await expect(active).toHaveAccessibleName("Sourcing agent");

  const outreach = section.getByRole("link", {
    name: "Outreach, Outreach agent",
  });
  await outreach.click();
  await expect(outreach).toHaveAttribute("aria-current", "true");
  await expect(active).toHaveAccessibleName("Outreach agent");
  await expect(query).toHaveText("Reach out to Jordan.");
  await expect(status).toHaveText("Provena · Outreach agent");
  await page.clock.fastForward(2_100);
  await expect(active).toContainText(consoleSteps[2].shows);
  await expect(note).toBeVisible();

  // A chosen step stays put after the pointer leaves, so a visitor without
  // a mouse can stop the rotation by picking a step.
  await page.mouse.move(0, 0);
  await page.clock.fastForward(30_000);
  await expect(active).toHaveAccessibleName("Outreach agent");
  await expect(outreach).toHaveAttribute("aria-current", "true");
  expect(await progress(page)).toBe(1);
});

test("shows every completed public home agent step with reduced motion on a phone", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#agent-demo");
  const section = agents(page);
  const active = section.getByRole("article");

  for (const { tab, step, shows } of consoleSteps) {
    const link = section.getByRole("link", { name: `${tab}, ${step}` });
    await link.press("Enter");
    await expect(link).toHaveAttribute("aria-current", "true");
    const result = active.getByRole("region", { name: `${step} result` });
    await expect(result).toBeFocused();
    await expect(active.locator(".agent-demo-status")).toHaveText(
      `Provena · ${step}`,
    );
    await expect(result).toContainText(shows);
    await expect(result.locator(".agent-demo-note")).toBeVisible();
    expect(
      await result.evaluate(
        (element) => element.scrollHeight - element.clientHeight,
      ),
    ).toBeLessThanOrEqual(1);
  }
  await expectNoHorizontalOverflow(page, 320);
  await expectNoAccessibilityViolations({
    page,
    testInfo,
    include: "#agent-demo",
    attachmentName: "public-home-agents-mobile-accessibility",
  });
});
