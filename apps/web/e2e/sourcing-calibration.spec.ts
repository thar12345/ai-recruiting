import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";
import {
  exaCardRows,
  seedExaCardsChat,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  createSourcingFixture,
  drawSourcingLabelSamples,
  labelSourcingSampleAsAnotherMember,
  readSourcingPipelineFootprint,
  readSourcingSampleLabels,
  readSourcingSampleLabelsByMember,
  readSourcingSampleNames,
  redactSourcingSampleProfiles,
  settleSourcingRunEvaluation,
  suppressSourcingSamplePerson,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const copy = sourcing.calibration;
const landingCopy = sourcing.landing;
const verdict = sourcing.results.why.verdict;

const test = authenticatedTest.extend<{ chat: ChatFixture }>({
  chat: async ({ syntheticSession }, provide) => {
    const chat = await createChatFixture(syntheticSession);
    try {
      await provide(chat);
    } finally {
      await chat.dispose();
    }
  },
});

// One chat prompt is active at a time, and a fixture activates its own when the
// database has none, so these stories run one after another.
test.describe.configure({ mode: "serial" });

function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
}

/** The judgement requirement of the judged Exa version, which the sample asks
 * about: the text of the rule, not its label. */
const judgedCriterion = "Led a team of at least five sellers";

/**
 * Three eligible matches and one near miss, each with a saved Exa profile, so
 * the draw takes four samples. The names carry a per-call tag so each Role has
 * its own people and profile snapshots: redacting or suppressing one Role's
 * samples must not reach another spec's rows. They avoid the words the card
 * must never show (band, rank, score), which the spec searches the card for.
 */
function sampledRows(tag: string): readonly ExaCardRow[] {
  return [
    ...exaCardRows(`Ledger ${tag}`, "match", 3),
    ...exaCardRows(`Harbor ${tag}`, "near_miss", 1),
  ];
}

/**
 * A Role whose chat holds a finished, judged Exa search: the version carries one
 * requirement only the judge can decide, so each sample asks one criterion
 * question and the overall one. The judge's verdicts are the worker bridge's
 * defaults; no provider is called.
 */
async function roleWithSearch(memberId: string) {
  const fixture = await createSourcingFixture(memberId);
  await seedExaCardsChat(
    fixture.roleId,
    fixture.memberId,
    sampledRows(randomUUID().slice(0, 8)),
    { judged: true },
  );
  await settleSourcingRunEvaluation(fixture.roleId);
  return fixture;
}

/** The disclosure row that opens the card, named with the count to label. */
function calibrationRow(page: Page): Locator {
  return page.getByRole("button", {
    name: /^Calibration(?: \(\d+ to label\))?$/u,
  });
}

function calibrationRegion(page: Page): Locator {
  return page.getByRole("region", { exact: true, name: copy.title });
}

function countsLine(remaining: number, labelled: number): string {
  return `${String(remaining)} left to label · ${String(labelled)} labelled by you`;
}

function rowName(remaining: number): string {
  return `Calibration (${String(remaining)} to label)`;
}

/** The Sourcing tab of a Member who gets the chat: the landing, with the
 * Calibration row below it. */
async function openSourcing(
  page: Page,
  chat: ChatFixture,
  roleId: string,
): Promise<void> {
  await chat.enroll();
  await page.goto(`/roles/${roleId}/sourcing`);
  await waitForLandmark(
    page.getByRole("region", { exact: true, name: landingCopy.title }),
  );
}

test.describe("the Calibration card on the Sourcing tab (PRO-491)", () => {
  test("labels a sampled profile from the Calibration card and stores independent labels", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);
    expect(sampled.length).toBeGreaterThan(0);
    expect(sampled.length).toBeLessThanOrEqual(5);
    const pipelineBefore = await readSourcingPipelineFootprint(fixture.roleId);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSourcing(page, chat, fixture.roleId);

    // The card sits below the landing and is closed until asked for.
    const region = await waitForLandmark(calibrationRegion(page));
    const row = calibrationRow(page);
    await expect(row).toHaveText(rowName(sampled.length));
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(region.getByRole("article")).toHaveCount(0);

    // The row is server-rendered; until it hydrates the click opens nothing.
    await expectHydrated(row);
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(region.getByText(copy.description)).toBeVisible();
    await expect(
      region.getByText(countsLine(sampled.length, 0), { exact: true }),
    ).toBeVisible();
    const articles = region.getByRole("article");
    await expect(articles).toHaveCount(sampled.length);

    // The sample shows the saved profile and the questions, never what the
    // pipeline decided: no band, rank, evidence, score or judge verdict.
    await expect(region).not.toHaveText(
      /near.miss|\bmatch\b|\bhidden\b|\brank\b|\bscore\b|\btier\b/iu,
    );
    await expect(region.getByText("Match evidence")).toHaveCount(0);
    await expect(region.locator("[data-slot=badge]")).toHaveCount(0);
    await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);
    // The sample fits the card: nothing in it scrolls sideways.
    expect(
      await region.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    ).toBe(false);
    await testInfo.attach("calibration-card-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Fully by keyboard: Space on the criterion, Tab to the overall answer, the
    // note and Save.
    const card = articles.first();
    const labelledName = await card
      .getByRole("heading", { level: 3 })
      .innerText();
    const criterion = card.getByRole("group", { name: judgedCriterion });
    const overall = card.getByRole("group", { name: copy.overall.legend });
    await expect(criterion.getByRole("radio")).toHaveCount(4);
    await expect(overall.getByRole("radio")).toHaveCount(2);
    const save = card.getByRole("button", { name: copy.submit });
    await expect(save).toBeDisabled();

    await criterion
      .getByRole("radio", { exact: true, name: verdict.met })
      .focus();
    await page.keyboard.press("Space");
    await expect(
      criterion.getByRole("radio", { exact: true, name: verdict.met }),
    ).toBeChecked();
    await expect(save).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(
      overall.getByRole("radio", { name: copy.overall.yes }),
    ).toBeFocused();
    await page.keyboard.press("Space");
    await expect(
      overall.getByRole("radio", { name: copy.overall.yes }),
    ).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(
      card.getByRole("textbox", { name: copy.note.label }),
    ).toBeFocused();
    await page.keyboard.type("Strong profile for the Role.");
    await expect(save).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(card.getByRole("status")).toHaveText(copy.labelled);
    await expect(card.getByRole("radio")).toHaveCount(0);
    // The row and the counts move without waiting for a reload.
    await expect(row).toHaveText(rowName(sampled.length - 1));
    await expect(
      region.getByText(countsLine(sampled.length - 1, 1), { exact: true }),
    ).toBeVisible();
    await testInfo.attach("calibration-labelled-1280", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Closing the card and opening it again keeps the confirmation: the sample
    // is not offered a second time.
    await row.click();
    await row.click();
    await expect(
      articles.filter({ hasText: labelledName }).getByRole("status"),
    ).toHaveText(copy.labelled);
    await expect(
      articles.filter({ hasText: labelledName }).getByRole("radio"),
    ).toHaveCount(0);

    // A refresh without a reload (the tab's own link asks the server for the
    // page again): the count stays what the door says, so the label is not
    // taken off it a second time.
    const refreshed = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).searchParams.has("_rsc"),
    );
    await page
      .getByRole("link", {
        exact: true,
        name: englishMessages.Product.Role.header.tabs.sourcing,
      })
      .click();
    await refreshed;
    await expect(row).toHaveText(rowName(sampled.length - 1));
    await expect(
      region.getByText(countsLine(sampled.length - 1, 1), { exact: true }),
    ).toBeVisible();

    // One row for the judgement criterion plus the overall row for the Member
    // and none for the others, the sample's retention shortened to 30 days from
    // the label, and nothing in the review pipeline touched.
    const stored = await readSourcingSampleLabels(fixture.roleId);
    expect(stored.filter((sample) => sample.labelled)).toEqual([
      {
        criterionRows: 1,
        fullName: labelledName,
        labelled: true,
        note: "Strong profile for the Role.",
        overallRows: 1,
        retainsThirtyDays: true,
        wouldApprove: true,
      },
    ]);
    for (const sample of stored.filter((entry) => !entry.labelled)) {
      expect(sample.criterionRows).toBe(0);
      expect(sample.overallRows).toBe(0);
    }
    expect(await readSourcingPipelineFootprint(fixture.roleId)).toEqual(
      pipelineBefore,
    );

    // A second Member labels the same person, and another one the first
    // Member has not labelled, through the same door. Each label is a set of
    // its own: nothing of the first Member's is overwritten or shared.
    const others = sampled.filter((name) => name !== labelledName);
    const [alsoLabelled] = others;
    expect(alsoLabelled).toBeDefined();
    const second = await labelSourcingSampleAsAnotherMember(
      fixture.roleId,
      labelledName,
      { verdict: "not", wouldApprove: false },
    );
    expect(second.outcome).toBe("labelled");
    const secondOther = await labelSourcingSampleAsAnotherMember(
      fixture.roleId,
      alsoLabelled!,
      { verdict: "partly", wouldApprove: true },
    );
    expect(secondOther.outcome).toBe("labelled");
    const byMember = await readSourcingSampleLabelsByMember(fixture.roleId);
    const firstMemberRows = byMember.filter(
      (entry) => entry.actorMemberId === fixture.memberId,
    );
    expect(firstMemberRows).toEqual([
      {
        actorMemberId: fixture.memberId,
        criterionRows: 1,
        fullName: labelledName,
        overallRows: 1,
        wouldApprove: true,
      },
    ]);
    expect(
      byMember.filter((entry) => entry.fullName === labelledName),
    ).toHaveLength(2);
    expect(
      byMember.find((entry) => entry.actorMemberId === second.actorMemberId),
    ).toMatchObject({
      criterionRows: 1,
      fullName: labelledName,
      overallRows: 1,
      wouldApprove: false,
    });

    // A reload lists one fewer sample for the first Member, counts only the
    // first Member's label, and closes the card. The person the second Member
    // labelled is still the first Member's to label.
    await page.reload();
    await waitForLandmark(
      page.getByRole("region", { exact: true, name: landingCopy.title }),
    );
    await expect(calibrationRow(page)).toHaveText(rowName(sampled.length - 1));
    await expect(calibrationRow(page)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await calibrationRow(page).click();
    const reloaded = calibrationRegion(page);
    await expect(
      reloaded.getByText(countsLine(sampled.length - 1, 1), { exact: true }),
    ).toBeVisible();
    await expect(reloaded.getByRole("article")).toHaveCount(sampled.length - 1);
    await expect(
      reloaded.getByRole("heading", { level: 3, name: labelledName }),
    ).toHaveCount(0);
    await expect(
      reloaded.getByRole("heading", { level: 3, name: alsoLabelled! }),
    ).toHaveCount(1);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-card-axe-results",
      include: '[data-slot="calibration-disclosure"]',
      page,
      testInfo,
    });
  });

  test("shows an empty state, not an error, before the draw and once every profile is redacted", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSourcing(page, chat, fixture.roleId);
    await expect(calibrationRow(page)).toHaveText(rowName(0));
    await calibrationRow(page).click();
    let region = calibrationRegion(page);
    await expect(region.getByText(copy.empty.noSamples.title)).toBeVisible();
    await expect(region.getByRole("article")).toHaveCount(0);
    await expect(region.getByRole("alert")).toHaveCount(0);
    await testInfo.attach("calibration-no-samples-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    expect(await redactSourcingSampleProfiles(fixture.roleId)).toBeGreaterThan(
      0,
    );
    await page.reload();
    await waitForLandmark(
      page.getByRole("region", { exact: true, name: landingCopy.title }),
    );
    await calibrationRow(page).click();
    region = calibrationRegion(page);
    await expect(region.getByText(copy.empty.unavailable.title)).toBeVisible();
    await expect(region.getByRole("article")).toHaveCount(0);
    await expect(region.getByRole("alert")).toHaveCount(0);
    await testInfo.attach("calibration-redacted-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-empty-axe-results",
      include: '[data-slot="calibration-disclosure"]',
      page,
      testInfo,
    });
  });

  test("withholds a suppressed person's sample and leaves the others to label", async ({
    chat,
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);
    expect(sampled.length).toBeGreaterThan(1);
    const [suppressed] = sampled;
    await suppressSourcingSamplePerson(
      fixture.roleId,
      fixture.memberId,
      suppressed!,
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSourcing(page, chat, fixture.roleId);
    await expect(calibrationRow(page)).toHaveText(rowName(sampled.length - 1));
    await calibrationRow(page).click();
    const region = calibrationRegion(page);
    await expect(region.getByRole("article")).toHaveCount(sampled.length - 1);
    await expect(
      region.getByRole("heading", { level: 3, name: suppressed! }),
    ).toHaveCount(0);
    await expect(
      region.getByText(countsLine(sampled.length - 1, 0), { exact: true }),
    ).toBeVisible();
    await expect(region.getByRole("alert")).toHaveCount(0);
  });

  test("opens as a sheet at phone width, traps focus and returns it on Escape, with no horizontal overflow and no axe violations", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);

    await page.setViewportSize({ width: 390, height: 844 });
    await openSourcing(page, chat, fixture.roleId);
    const row = page.getByRole("button", { name: rowName(sampled.length) });
    await expect(row).toBeVisible();
    await expectHydrated(row);

    await row.click();
    const sheet = page.getByRole("dialog", {
      exact: true,
      name: copy.disclosure.sheetTitle,
    });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("article")).toHaveCount(sampled.length);
    await expect(
      sheet.getByRole("button", { name: copy.disclosure.close }),
    ).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await testInfo.attach("calibration-sheet-390", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Focus stays inside the sheet however far Tab goes.
    for (let press = 0; press < 12; press += 1) {
      await page.keyboard.press("Tab");
      expect(
        await sheet.evaluate((element) =>
          element.contains(document.activeElement),
        ),
      ).toBe(true);
    }
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-sheet-axe-results",
      include: '[data-slot="sheet-content"][data-side="right"]',
      page,
      testInfo,
    });

    // Escape closes the sheet and returns focus to the row that opened it.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(row).toBeFocused();

    // Labels are held above the sheet: label a sample, close the sheet, open it
    // again, and the sample is confirmed, not offered again.
    await row.click();
    const card = sheet.getByRole("article").first();
    const labelledName = await card
      .getByRole("heading", { level: 3 })
      .innerText();
    await card
      .getByRole("group", { name: judgedCriterion })
      .getByRole("radio", { exact: true, name: verdict.met })
      .check();
    await card
      .getByRole("group", { name: copy.overall.legend })
      .getByRole("radio", { name: copy.overall.yes })
      .check();
    await card.getByRole("button", { name: copy.submit }).click();
    await expect(card.getByRole("status")).toHaveText(copy.labelled);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    const reopenedRow = page.getByRole("button", {
      name: rowName(sampled.length - 1),
    });
    await expect(reopenedRow).toBeVisible();
    await reopenedRow.click();
    const again = page.getByRole("dialog", {
      exact: true,
      name: copy.disclosure.sheetTitle,
    });
    const confirmed = again
      .getByRole("article")
      .filter({ hasText: labelledName });
    await expect(confirmed.getByRole("status")).toHaveText(copy.labelled);
    await expect(confirmed.getByRole("radio")).toHaveCount(0);
  });
});
