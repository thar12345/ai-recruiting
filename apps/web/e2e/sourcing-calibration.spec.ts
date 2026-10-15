import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import { openReviewStep } from "./sourcing-review-locators";
import {
  createSourcingFixture,
  drawSourcingLabelSamples,
  readSourcingPipelineFootprint,
  readSourcingSampleLabels,
  readSourcingSampleNames,
  redactSourcingSampleProfiles,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingRunEvaluation,
  suppressSourcingSamplePerson,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";
import type { SourcingEvaluationOptions } from "./sourcing-worker-bridge";

const sourcing = englishMessages.Product.Role.sourcing;
const copy = sourcing.calibration;
const verdict = sourcing.results.why.verdict;

/**
 * PRO-351. "Tenure 12-24 months in the current role" (code) plus
 * "has worked on payments infrastructure" as an AI-judged requirement and
 * "mentors other engineers" as an AI-judged preference: two criteria to label.
 * Every fixture row passes the code requirement, so each survivor is judged by
 * the fake judge below; no provider is called.
 */
const judgementSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement" as const,
      max: null,
      min: null,
      signal: null,
      text: "mentors other engineers",
      values: null,
      weight: "low" as const,
    }),
  ]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "tenure-in-role",
      label: "12-24 months in current role",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: 12,
        max: 24,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
    Object.freeze({
      id: "payments-infra",
      label: "Has worked on payments infrastructure",
      rule: Object.freeze({
        kind: "judgement" as const,
        text: "has worked on payments infrastructure",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

const preferenceCriterion = "mentors other engineers";
const requirementCriterion = "has worked on payments infrastructure";

function monthsAgo(months: number): Readonly<{
  precision: "day";
  value: string;
}> {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

function judgedRow(
  fullName: string,
  providerRank: number,
  tenureMonths = 18,
): SourcingRunResultFixtureRow {
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    fullName,
    linkedinUrl: `https://www.linkedin.com/in/${fullName
      .toLowerCase()
      .replaceAll(" ", "-")}`,
    providerRank,
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          title: "Account Executive",
          startDate: monthsAgo(tenureMonths),
        }),
      ]),
    }),
  });
}

// The judge sees only code survivors, in provider-rank order (refs p1..p4).
// One month in role fails the code requirement outright: never judged.
// Names carry a per-call tag so each Role gets its own people and profile
// snapshots: redacting one Role's samples must not reach another spec's rows.
function judgedRows(tag: string): readonly SourcingRunResultFixtureRow[] {
  return Object.freeze([
    judgedRow(`Riley Rejected ${tag}`, 1),
    judgedRow(`Morgan Judged ${tag}`, 2),
    judgedRow(`Pat Partly ${tag}`, 3),
    judgedRow(`Nora Noevidence ${tag}`, 4),
    judgedRow(`Harper Codehidden ${tag}`, 5, 1),
  ]);
}

const judgedVerdicts: NonNullable<SourcingEvaluationOptions["verdicts"]> =
  Object.freeze({
    p1: "not",
    p2: "met",
    p3: "partly",
    p4: "not_enough_evidence",
  });

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
  expect((await actionResponse).ok()).toBe(true);
}

/** A Role with an approved judged strategy and a finished, judged run. */
async function judgedRun(
  page: Page,
  memberId: string,
): Promise<Readonly<{ roleId: string; memberId: string }>> {
  const fixture = await createSourcingFixture(memberId);
  await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    judgementSpec,
    "Current title includes Account Executive",
    "Requirements: 12-24 months in current role; has worked on payments infrastructure (AI-judged); Preferences: mentors other engineers (AI-judged)",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page
    .getByRole("button", { name: sourcing.footer.approveChecklist })
    .click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page);
  await settleQueuedSourcingRun(
    fixture.roleId,
    judgedRows(randomUUID().slice(0, 8)),
  );
  await settleSourcingRunEvaluation(fixture.roleId, {
    verdicts: judgedVerdicts,
  });
  return fixture;
}

function calibrationRegion(page: Page): Locator {
  return page.getByRole("region", { exact: true, name: copy.title });
}

function countsLine(remaining: number, labelled: number): string {
  return `${remaining} left to label · ${labelled} labelled by you`;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const hasHorizontalOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
}

test.describe("the Calibration card on the Sourcing tab (PRO-351)", () => {
  test("holds its place below the results, so the results card does not move when it arrives", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await judgedRun(page, syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);
    await page.addInitScript(() => {
      type Shift = { nodes: Node[]; value: number };
      const shifts: Shift[] = [];
      // Kept on `document`, so the script never needs the global object.
      Object.defineProperty(document, "layoutShifts", { value: shifts });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            hadRecentInput: boolean;
            sources: readonly { node: Node | null }[];
            value: number;
          };
          if (shift.hadRecentInput) continue;
          shifts.push({
            nodes: shift.sources.flatMap((source) =>
              source.node === null ? [] : [source.node],
            ),
            value: shift.value,
          });
        }
      }).observe({ buffered: true, type: "layout-shift" });
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);

    const resultsCard = await waitForLandmark(
      page.locator('[data-slot="card"]').filter({
        has: page.getByRole("heading", {
          exact: true,
          level: 2,
          name: sourcing.results.title,
        }),
      }),
    );
    await expect(
      page.getByRole("region", { name: sourcing.review.listLabel }),
    ).toBeVisible();
    const before = await resultsCard.boundingBox();

    const region = await waitForLandmark(calibrationRegion(page));
    await expect(region.getByRole("article")).toHaveCount(sampled.length);
    const after = await resultsCard.boundingBox();

    expect(before).not.toBeNull();
    expect(after).toEqual(before);
    const shiftsInResults = await resultsCard.evaluate(
      (card) =>
        (
          document as unknown as {
            layoutShifts: readonly { nodes: readonly Node[] }[];
          }
        ).layoutShifts.filter((shift) =>
          shift.nodes.some((node) => card.contains(node)),
        ).length,
    );
    expect(shiftsInResults).toBe(0);
  });

  test("labels a sampled profile from the Calibration card and stores independent labels", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await judgedRun(page, syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);
    expect(sampled.length).toBeGreaterThan(0);
    expect(sampled.length).toBeLessThanOrEqual(5);
    const pipelineBefore = await readSourcingPipelineFootprint(fixture.roleId);

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);
    const region = await waitForLandmark(calibrationRegion(page));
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

    await page.setViewportSize({ width: 1280, height: 900 });
    await testInfo.attach("calibration-card-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("calibration-card-320", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    // Fully by keyboard: Tab between groups, Space and the arrow keys inside.
    const card = articles.first();
    const labelledName = await card
      .getByRole("heading", { level: 3 })
      .innerText();
    const preference = card.getByRole("group", { name: preferenceCriterion });
    const requirement = card.getByRole("group", { name: requirementCriterion });
    const overall = card.getByRole("group", { name: copy.overall.legend });
    await expect(preference.getByRole("radio")).toHaveCount(4);
    await expect(overall.getByRole("radio")).toHaveCount(2);
    const save = card.getByRole("button", { name: copy.submit });
    await expect(save).toBeDisabled();

    await preference
      .getByRole("radio", { exact: true, name: verdict.met })
      .focus();
    await page.keyboard.press("Space");
    await expect(
      preference.getByRole("radio", { exact: true, name: verdict.met }),
    ).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(
      requirement.getByRole("radio", { exact: true, name: verdict.met }),
    ).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(
      requirement.getByRole("radio", { exact: true, name: verdict.partly }),
    ).toBeChecked();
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
    await expect(
      card.getByText("28 of 2,000 characters", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();
    await testInfo.attach("calibration-picker-1280", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.keyboard.press("Enter");

    await expect(card.getByRole("status")).toHaveText(copy.labelled);
    await expect(card.getByRole("radio")).toHaveCount(0);
    await expect(
      region.getByText(countsLine(sampled.length - 1, 1), { exact: true }),
    ).toBeVisible();
    await testInfo.attach("calibration-labelled-1280", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("calibration-labelled-320", {
      body: await card.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    // One criterion row per judgement criterion and one overall row, the
    // sample's retention shortened to 30 days from the label, and nothing in
    // the review pipeline touched.
    const stored = await readSourcingSampleLabels(fixture.roleId);
    const labelled = stored.filter((sample) => sample.labelled);
    expect(labelled).toEqual([
      {
        criterionRows: 2,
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

    // A reload lists one fewer sample and counts this label.
    await page.reload();
    await openReviewStep(page);
    const reloaded = await waitForLandmark(calibrationRegion(page));
    await expect(
      reloaded.getByText(countsLine(sampled.length - 1, 1), { exact: true }),
    ).toBeVisible();
    await expect(reloaded.getByRole("article")).toHaveCount(sampled.length - 1);
    await expect(
      reloaded.getByRole("heading", { level: 3, name: labelledName }),
    ).toHaveCount(0);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-card-axe-results",
      include: "[aria-labelledby]",
      page,
      testInfo,
    });
  });

  test("shows an empty state, not an error, before the draw and once every profile is redacted", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.slow();
    const fixture = await judgedRun(page, syntheticSession.ids.memberId);

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);
    let region = await waitForLandmark(calibrationRegion(page));
    await expect(region.getByText(copy.empty.noSamples.title)).toBeVisible();
    await expect(region.getByRole("article")).toHaveCount(0);
    await testInfo.attach("calibration-no-samples-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("calibration-no-samples-320", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    expect(await redactSourcingSampleProfiles(fixture.roleId)).toBeGreaterThan(
      0,
    );
    await page.reload();
    await openReviewStep(page);
    region = await waitForLandmark(calibrationRegion(page));
    await expect(region.getByText(copy.empty.unavailable.title)).toBeVisible();
    await expect(region.getByRole("article")).toHaveCount(0);
    await expect(region.getByRole("alert")).toHaveCount(0);
    await testInfo.attach("calibration-redacted-1280", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalOverflow(page);
    await testInfo.attach("calibration-redacted-320", {
      body: await region.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-calibration-empty-axe-results",
      include: "[aria-labelledby]",
      page,
      testInfo,
    });
  });

  test("withholds a suppressed person's sample and leaves the others to label", async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    const fixture = await judgedRun(page, syntheticSession.ids.memberId);
    expect(await drawSourcingLabelSamples()).toBeGreaterThan(0);
    const sampled = await readSourcingSampleNames(fixture.roleId);
    expect(sampled.length).toBeGreaterThan(1);
    const [suppressed] = sampled;
    await suppressSourcingSamplePerson(
      fixture.roleId,
      fixture.memberId,
      suppressed!,
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await openReviewStep(page);
    const region = await waitForLandmark(calibrationRegion(page));
    await expect(region.getByRole("article")).toHaveCount(sampled.length - 1);
    await expect(
      region.getByRole("heading", { level: 3, name: suppressed! }),
    ).toHaveCount(0);
    await expect(
      region.getByText(countsLine(sampled.length - 1, 0), { exact: true }),
    ).toBeVisible();
    await expect(region.getByRole("alert")).toHaveCount(0);
  });
});
