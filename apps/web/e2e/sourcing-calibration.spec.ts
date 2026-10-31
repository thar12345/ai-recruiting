import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  exaCardRows,
  seedExaCardsChat,
  type ExaCardRow,
} from "./sourcing-cards-fixture";
import {
  chatList,
  drawerStrip,
  hasHorizontalOverflow,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  createSourcingFixture,
  drawSourcingLabelSamples,
  readSourcingPipelineFootprint,
  readSourcingSampleLabels,
  readSourcingSampleNames,
  redactSourcingSampleProfiles,
  suppressSourcingSamplePerson,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const copy = sourcing.calibration;
const threads = sourcing.threads;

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

/** A Role whose chat holds a finished Exa search. */
async function roleWithSearch(memberId: string) {
  const fixture = await createSourcingFixture(memberId);
  await seedExaCardsChat(
    fixture.roleId,
    fixture.memberId,
    sampledRows(randomUUID().slice(0, 8)),
  );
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

async function openSourcing(page: Page, roleId: string): Promise<void> {
  await page.goto(`/roles/${roleId}/sourcing`);
  await sourcingWorkspace(page);
}

test.describe("the Calibration card in the chat list column (PRO-491)", () => {
  test("labels a sampled profile from the Calibration card and stores independent labels", async ({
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
    await openSourcing(page, fixture.roleId);

    // The card closes the chat list column and is closed until asked for.
    const region = await waitForLandmark(
      chatList(page).getByRole("region", { exact: true, name: copy.title }),
    );
    const row = calibrationRow(page);
    await expect(row).toHaveText(rowName(sampled.length));
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(region.getByRole("article")).toHaveCount(0);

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
    await expect(region.getByText(sourcing.candidateCard.evidence)).toHaveCount(
      0,
    );
    await expect(region.locator("[data-slot=badge]")).toHaveCount(0);
    await expect(region.getByRole("radio", { checked: true })).toHaveCount(0);
    await testInfo.attach("calibration-card-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    // Fully by keyboard: Space on the overall answer, Tab to the note and Save.
    const card = articles.first();
    const labelledName = await card
      .getByRole("heading", { level: 3 })
      .innerText();
    const overall = card.getByRole("group", { name: copy.overall.legend });
    await expect(overall.getByRole("radio")).toHaveCount(2);
    const save = card.getByRole("button", { name: copy.submit });
    await expect(save).toBeDisabled();

    await overall.getByRole("radio", { name: copy.overall.yes }).focus();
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

    // One overall row for the Member and none for the others, the sample's
    // retention shortened to 30 days from the label, and nothing in the review
    // pipeline touched.
    const stored = await readSourcingSampleLabels(fixture.roleId);
    expect(stored.filter((sample) => sample.labelled)).toEqual([
      {
        criterionRows: 0,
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

    // A reload lists one fewer sample, counts this label and closes the card.
    await page.reload();
    await sourcingWorkspace(page);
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

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-card-axe-results",
      include: '[data-slot="calibration-disclosure"]',
      page,
      testInfo,
    });
  });

  test("shows an empty state, not an error, before the draw and once every profile is redacted", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSourcing(page, fixture.roleId);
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
    await sourcingWorkspace(page);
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
    await openSourcing(page, fixture.roleId);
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
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await roleWithSearch(syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);

    await page.setViewportSize({ width: 390, height: 844 });
    await openSourcing(page, fixture.roleId);
    // The list is a drawer below the lg breakpoint; the row is at its foot.
    await drawerStrip(page).click();
    const drawer = page.getByRole("dialog", {
      exact: true,
      name: threads.navLabel,
    });
    await expect(drawer).toBeVisible();
    const row = drawer.getByRole("button", { name: rowName(sampled.length) });
    await expect(row).toBeVisible();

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

    // Escape closes the sheet alone and returns focus to the row that opened it.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(drawer).toBeVisible();
    await expect(row).toBeFocused();
  });
});
