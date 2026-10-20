import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { actionFooter, sourcingWorkspace } from "./sourcing-review-locators";
import {
  appendConcurrentStrategyVersion,
  createSourcingFixture,
  failSourcingChatTurn,
  markSourcingChatTurnPreviewing,
  readNewestSourcingChatTurnJob,
  readSourcingAnalysisSuggestions,
  readSourcingChatTurnKinds,
  readSourcingStrategyFootprint,
  readSourcingStrategyVersions,
  seedSourcingStrategy,
  settleSourcingAnalysisTurn,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const analysisCopy = sourcing.analysis;

/** The ticket's example: a title filter on "Growth" with no requirement that
 * checks the person actually does go-to-market work. */
const growthTitleSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include" as const,
      origin: "chosen" as const,
      radiusKm: null,
      values: Object.freeze(["Growth"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

const emptyChange = Object.freeze({
  addValues: null,
  definition: null,
  filterField: null,
  filterMode: null,
  preference: null,
  removePreferenceSignal: null,
  removePreferenceText: null,
  removeRequirementId: null,
  removeValues: null,
  requirement: null,
});

const sellsRequirement = Object.freeze({
  allowance: Object.freeze({ max: null, min: null }),
  id: "sells-for-a-living",
  label: "Current work is selling",
  origin: "agent" as const,
  rule: Object.freeze({
    kind: "judgement" as const,
    text: "Is their current job selling?",
  }),
});

const analysisSummary =
  "A Growth title also matches growth marketers and analysts, and nothing checks the work people actually do.";

/** What the worker stores for a finished analysis: a verdict, facts the code
 * measured and three suggestions, each applying on its own. */
const growthAnalysis = Object.freeze({
  facts: Object.freeze({
    droppedSuggestionCount: 0,
    poolSize: 18_000,
    quantified: true,
    requirementCount: 0,
    sampleSize: 100,
    samplePassCount: 4,
    totalCountRelation: null,
  }),
  suggestions: Object.freeze([
    Object.freeze({
      change: Object.freeze({ ...emptyChange, requirement: sellsRequirement }),
      grounded: Object.freeze([]),
      impact: "narrows" as const,
      kind: "add_requirement" as const,
      ordinal: 1,
      title: "Check that their current work is selling",
      why: "A title word does not show the work a person does.",
    }),
    Object.freeze({
      change: Object.freeze({
        ...emptyChange,
        addValues: Object.freeze(["Growth Marketing", "Intern"]),
        filterField: "current_title",
        filterMode: "exclude" as const,
      }),
      grounded: Object.freeze([]),
      impact: "narrows" as const,
      kind: "change_pool_filter" as const,
      ordinal: 2,
      title: "Leave out growth marketers and interns",
      why: "They carry the word without selling.",
    }),
    Object.freeze({
      change: Object.freeze({
        ...emptyChange,
        preference: Object.freeze({
          companyIds: null,
          kind: "judgement" as const,
          max: null,
          min: null,
          signal: null,
          text: "Has run growth experiments",
          values: null,
          weight: "medium" as const,
        }),
      }),
      grounded: Object.freeze([]),
      impact: "order_only" as const,
      kind: "add_preference" as const,
      ordinal: 3,
      title: "Rank experiment runners higher",
      why: "It keeps the growth signal without filtering on it.",
    }),
  ]),
  summary: analysisSummary,
  verdict: "too_broad" as const,
});

const appliedTitle = (ordinal: number, title: string) =>
  `Applied analysis suggestion ${ordinal}: ${title}`;

async function seedGrowthStrategy(
  syntheticMemberId: string,
): Promise<
  Readonly<{ roleId: string; strategyId: string; versionId: string }>
> {
  const fixture = await createSourcingFixture(syntheticMemberId);
  const strategy = await seedSourcingStrategy(
    fixture.roleId,
    fixture.memberId,
    growthTitleSpec,
    "Current title includes Growth",
    "No ranking criteria yet.",
  );
  return Object.freeze({ roleId: fixture.roleId, ...strategy });
}

function analyzeButton(page: Page) {
  return actionFooter(page).getByRole("button", {
    name: sourcing.footer.analyze,
    exact: true,
  });
}

function analysisDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: analysisCopy.dialog.title });
}

/** The card of suggestion `ordinal`, found by its numbered heading. */
function suggestionCard(page: Page, ordinal: number): Locator {
  return analysisDialog(page)
    .getByRole("listitem")
    .filter({
      has: page.getByRole("heading", {
        name: new RegExp(`^${ordinal}\\. `, "u"),
      }),
    });
}

async function pressAnalyze(page: Page, roleId: string): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith(`/roles/${roleId}/sourcing`),
  );
  await analyzeButton(page).click();
  expect((await actionResponse).ok()).toBe(true);
}

/** Asks for an analysis, settles it as the worker would and waits for the
 * results in the open dialog. */
async function analyzeAndSettle(page: Page, roleId: string): Promise<void> {
  await pressAnalyze(page, roleId);
  await expect(analysisDialog(page)).toContainText(analysisCopy.running.title);
  const turn = await readNewestSourcingChatTurnJob(roleId);
  await settleSourcingAnalysisTurn(turn.jobId, growthAnalysis);
  await page.clock.runFor(2_100);
  await expect(
    analysisDialog(page).getByRole("heading", {
      name: analysisCopy.suggestions.title,
    }),
  ).toBeVisible();
}

async function applySuggestion(page: Page, ordinal: number): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.includes("/sourcing"),
  );
  await suggestionCard(page, ordinal)
    .getByRole("button", { name: analysisCopy.suggestion.apply, exact: true })
    .click();
  expect((await saved).ok()).toBe(true);
}

function appliedAs(version: number): string {
  return analysisCopy.suggestion.applied.replace(
    "{version, number}",
    String(version),
  );
}

/**
 * PRO-467. An optional AI analysis of the sourcing strategy before approval.
 * Driven against the production Playwright lane with no worker running: the
 * request goes through the real browser action and request door, and the
 * worker's answer is produced by settling the persisted turn through the real
 * worker-only doors. The model's own judgement is proven separately, against
 * the prompt, by the sourcing chat evaluation.
 */
test.describe("analyzing a sourcing strategy before approving it", () => {
  test("Analyze opens a dialog that runs, then shows a verdict, facts and one card per suggestion, and changes nothing", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId, strategyId, versionId } = await seedGrowthStrategy(
      syntheticSession.ids.memberId,
    );
    const before = await readSourcingStrategyFootprint(strategyId);
    expect(before.currentVersionId).toBe(versionId);

    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    const workspace = await sourcingWorkspace(page);

    // Visible and optional before any approval: Approve is not gated on it.
    await expect(analyzeButton(page)).toBeEnabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analyzeHint,
    );
    await expect(
      actionFooter(page).getByRole("button", {
        name: sourcing.footer.approveChecklist,
      }),
    ).toBeEnabled();

    await pressAnalyze(page, roleId);

    // Running: a modal of its own, the chat's composer closed and no bubble.
    const dialog = analysisDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(analysisCopy.running.title);
    await expect(dialog).toContainText(
      analysisCopy.running.description.replace("{version, number}", "1"),
    );
    await expect(
      dialog.getByText(analysisCopy.running.closeNote),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Apply/u })).toHaveCount(
      0,
    );
    await expect(
      page.getByText(sourcing.chat.notEditableAnalysisRunning, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("#sourcing-chat-input")).toBeDisabled();

    // Persisted intent: one analysis turn, pinned to the version assessed.
    const queued = await readSourcingChatTurnKinds(roleId);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "analysis",
      resultVersionId: null,
      status: "pending",
    });

    // The worker is sampling; the dialog moves its step on.
    const turn = await readNewestSourcingChatTurnJob(roleId);
    const claim = await markSourcingChatTurnPreviewing(turn.jobId);
    await page.clock.runFor(2_100);
    await expect(
      dialog
        .getByRole("listitem")
        .filter({ hasText: analysisCopy.running.stepSample }),
    ).toContainText(analysisCopy.running.stepInProgress);

    await settleSourcingAnalysisTurn(turn.jobId, growthAnalysis, claim);
    await page.clock.runFor(2_100);

    const verdict = dialog.getByRole("region", {
      name: analysisCopy.verdict.label,
    });
    await expect(verdict).toContainText(analysisCopy.verdict.tooBroad);
    await expect(verdict).toContainText(analysisSummary);
    await expect(verdict).toContainText(
      analysisCopy.facts.pool.replace("{count, number}", "18,000"),
    );
    await expect(verdict).toContainText("4 of 100 sampled passed");
    await expect(dialog.getByRole("heading", { level: 4 })).toHaveText([
      `1. ${growthAnalysis.suggestions[0]!.title}`,
      `2. ${growthAnalysis.suggestions[1]!.title}`,
      `3. ${growthAnalysis.suggestions[2]!.title}`,
    ]);
    await expect(
      suggestionCard(page, 1).getByRole("list", {
        name: analysisCopy.suggestion.changeLabel,
      }),
    ).toContainText("Requirement (AI judged): Current work is selling");
    await expect(
      suggestionCard(page, 2).getByRole("list", {
        name: analysisCopy.suggestion.changeLabel,
      }),
    ).toContainText("Growth Marketing, Intern");
    await expect(
      dialog.getByRole("button", { name: "Apply", exact: true }),
    ).toHaveCount(3);
    await expect(dialog.getByText(/apply all/iu)).toHaveCount(0);

    // Nothing of it is in the chat, and the strategy is exactly as left.
    await dialog
      .getByRole("button", { name: analysisCopy.dialog.done })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(workspace.getByText(sourcing.chat.emptyState)).toBeVisible();
    await expect(workspace.getByText(analysisSummary)).toHaveCount(0);
    await expect(page.locator("#sourcing-chat-input")).toBeEnabled();
    expect(await readSourcingStrategyFootprint(strategyId)).toEqual(before);

    // The footer says where it stands, and a press reopens it instead of
    // asking the model again.
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      "Analysis ready: 3 suggestions",
    );
    await analyzeButton(page).click();
    await expect(analysisDialog(page)).toContainText(
      analysisCopy.suggestions.title,
    );
    expect(await readSourcingChatTurnKinds(roleId)).toHaveLength(1);

    await page.reload();
    await sourcingWorkspace(page);
    await analyzeButton(page).click();
    await expect(
      analysisDialog(page).getByRole("region", {
        name: analysisCopy.verdict.label,
      }),
    ).toContainText(analysisSummary);
  });

  test("applies two suggestions in a row, each saved as its own version, and withdraws the approval", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId, strategyId, versionId } = await seedGrowthStrategy(
      syntheticSession.ids.memberId,
    );
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await actionFooter(page)
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
    await expect(
      actionFooter(page).getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    expect(
      (await readSourcingStrategyFootprint(strategyId)).latestApprovedVersionId,
    ).toBe(versionId);

    await analyzeAndSettle(page, roleId);

    await applySuggestion(page, 1);
    await expect(suggestionCard(page, 1)).toContainText(appliedAs(2));
    await expect(
      analysisDialog(page).getByText(
        analysisCopy.suggestions.progress
          .replace("{reviewed, number}", "1")
          .replace("{total, number}", "3")
          .replace("{applied, number}", "1"),
      ),
    ).toBeVisible();
    // The checklist behind the dialog moved to version 2 with the requirement.
    await expect(page.getByText(/^Version 2 · edited by /u)).toBeVisible();
    await expect(
      page.getByText("Current work is selling").first(),
    ).toBeVisible();

    await applySuggestion(page, 2);
    await expect(suggestionCard(page, 2)).toContainText(appliedAs(3));
    await expect(page.getByText(/^Version 3 · edited by /u)).toBeVisible();

    // Two ordinary human_edit versions, each chained on the one before, the
    // second holding what the first added: the second applied onto version 2.
    const versions = await readSourcingStrategyVersions(strategyId);
    expect(versions.map((version) => version.versionNumber)).toEqual([1, 2, 3]);
    expect(versions[1]).toMatchObject({
      changeReason: appliedTitle(1, growthAnalysis.suggestions[0]!.title),
      createdByMemberId: syntheticSession.ids.memberId,
      requirementLabels: ["Current work is selling"],
      requirementOrigins: ["member"],
      source: "human_edit",
    });
    expect(versions[2]).toMatchObject({
      changeReason: appliedTitle(2, growthAnalysis.suggestions[1]!.title),
      requirementLabels: ["Current work is selling"],
      source: "human_edit",
    });
    expect(await readSourcingAnalysisSuggestions(roleId)).toEqual([
      {
        appliedVersionNumber: 2,
        kind: "add_requirement",
        ordinal: 1,
        status: "applied",
      },
      {
        appliedVersionNumber: 3,
        kind: "change_pool_filter",
        ordinal: 2,
        status: "applied",
      },
      {
        appliedVersionNumber: null,
        kind: "add_preference",
        ordinal: 3,
        status: "pending",
      },
    ]);
    const footprint = await readSourcingStrategyFootprint(strategyId);
    expect(footprint).toMatchObject({
      latestApprovedVersionId: versionId,
      versionCount: 3,
    });
    expect(footprint.currentVersionId).not.toBe(versionId);

    // The approval was of version 1, so it is withdrawn from the current one.
    await analysisDialog(page)
      .getByRole("button", { name: analysisCopy.dialog.done })
      .click();
    await expect(
      actionFooter(page).getByRole("button", {
        name: sourcing.footer.approveChecklist,
      }),
    ).toBeEnabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analysisApplied
        .replace("{applied, number}", "2")
        .replace("{total, number}", "3"),
    );
    await expect(
      page.getByText(
        sourcing.approval.status.stale.replace("{version, number}", "1"),
      ),
    ).toBeVisible();
  });

  test("dismisses a suggestion without changing the strategy, and Undo brings it back", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId, strategyId } = await seedGrowthStrategy(
      syntheticSession.ids.memberId,
    );
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await analyzeAndSettle(page, roleId);
    const before = await readSourcingStrategyFootprint(strategyId);

    await suggestionCard(page, 2)
      .getByRole("button", { name: analysisCopy.suggestion.dismiss })
      .click();

    await expect(suggestionCard(page, 2)).toContainText(
      analysisCopy.suggestion.dismissed,
    );
    await expect(
      suggestionCard(page, 2).getByText(growthAnalysis.suggestions[1]!.why),
    ).toHaveCount(0);
    expect((await readSourcingAnalysisSuggestions(roleId))[1]?.status).toBe(
      "dismissed",
    );
    await expect(
      analysisDialog(page).getByText(
        analysisCopy.suggestions.progress
          .replace("{reviewed, number}", "1")
          .replace("{total, number}", "3")
          .replace("{applied, number}", "0"),
      ),
    ).toBeVisible();

    await suggestionCard(page, 2)
      .getByRole("button", { name: analysisCopy.suggestion.undo })
      .click();

    await expect(
      suggestionCard(page, 2).getByText(growthAnalysis.suggestions[1]!.why),
    ).toBeVisible();
    await expect(
      suggestionCard(page, 2).getByRole("button", {
        name: analysisCopy.suggestion.apply,
        exact: true,
      }),
    ).toBeEnabled();
    expect((await readSourcingAnalysisSuggestions(roleId))[1]?.status).toBe(
      "pending",
    );
    expect(await readSourcingStrategyFootprint(strategyId)).toEqual(before);
  });

  test("a suggestion that no longer fits is refused with nothing written, and one that still fits applies onto the newer version", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId, strategyId } = await seedGrowthStrategy(
      syntheticSession.ids.memberId,
    );
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await analyzeAndSettle(page, roleId);

    // Another tab saves a version that already holds suggestion 1's
    // requirement, so adding it again no longer fits.
    await appendConcurrentStrategyVersion(
      roleId,
      syntheticSession.ids.memberId,
      {
        ...growthTitleSpec,
        requirements: [{ ...sellsRequirement, origin: "member" }],
      },
      "Current title includes Growth",
      "Current work is selling",
      "Edited in another tab",
    );
    const before = await readSourcingStrategyFootprint(strategyId);
    expect(before.versionCount).toBe(2);

    await suggestionCard(page, 1)
      .getByRole("button", { name: analysisCopy.suggestion.apply, exact: true })
      .click();

    await expect(suggestionCard(page, 1).getByRole("alert")).toContainText(
      analysisCopy.suggestion.errors.stale,
    );
    await expect(
      suggestionCard(page, 1).getByRole("button", {
        name: analysisCopy.suggestion.apply,
        exact: true,
      }),
    ).toBeEnabled();
    expect(await readSourcingStrategyFootprint(strategyId)).toEqual(before);
    expect((await readSourcingAnalysisSuggestions(roleId))[0]?.status).toBe(
      "pending",
    );

    // Suggestion 2 still fits, so it applies onto the version that is current
    // now, which keeps the other tab's requirement.
    await applySuggestion(page, 2);
    await expect(suggestionCard(page, 2)).toContainText(appliedAs(3));
    const versions = await readSourcingStrategyVersions(strategyId);
    expect(versions.map((version) => version.versionNumber)).toEqual([1, 2, 3]);
    expect(versions[2]).toMatchObject({
      changeReason: appliedTitle(2, growthAnalysis.suggestions[1]!.title),
      requirementLabels: ["Current work is selling"],
    });

    // Version 3 is one of this analysis's own applied versions, so it still
    // counts as current: Analyze reopens it instead of asking again.
    await analysisDialog(page)
      .getByRole("button", { name: analysisCopy.dialog.done })
      .click();
    await analyzeButton(page).click();
    await expect(analysisDialog(page)).toContainText(
      analysisCopy.suggestions.title,
    );
    expect(await readSourcingChatTurnKinds(roleId)).toHaveLength(1);
  });

  test("an analysis of an earlier version is replaced by a new one instead of reopened", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId } = await seedGrowthStrategy(syntheticSession.ids.memberId);
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await analyzeAndSettle(page, roleId);
    await analysisDialog(page)
      .getByRole("button", { name: analysisCopy.dialog.done })
      .click();

    await appendConcurrentStrategyVersion(
      roleId,
      syntheticSession.ids.memberId,
      {
        ...growthTitleSpec,
        requirements: [{ ...sellsRequirement, origin: "member" }],
      },
      "Current title includes Growth",
      "Current work is selling",
      "Edited in another tab",
    );
    await page.reload();
    await sourcingWorkspace(page);

    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analysisOutdated.replace("{version, number}", "1"),
    );
    await pressAnalyze(page, roleId);
    await expect(analysisDialog(page)).toContainText(
      analysisCopy.running.title,
    );
    expect(
      (await readSourcingChatTurnKinds(roleId)).map((turn) => [
        turn.kind,
        turn.status,
      ]),
    ).toEqual([
      ["analysis", "succeeded"],
      ["analysis", "pending"],
    ]);
  });

  test("a failed analysis explains itself in the dialog and is retried from there", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId } = await seedGrowthStrategy(syntheticSession.ids.memberId);
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await pressAnalyze(page, roleId);
    const first = await readNewestSourcingChatTurnJob(roleId);
    await failSourcingChatTurn(first.jobId, "provider_timeout");
    await page.clock.runFor(2_100);

    const alert = analysisDialog(page).getByRole("alert");
    await expect(alert).toContainText(analysisCopy.failed.title);
    await expect(alert).toContainText(
      analysisCopy.failed.errors.providerTimeout,
    );
    // The chat shows nothing of it and offers no Resend.
    await expect(
      page.getByRole("button", { name: sourcing.chat.resend }),
    ).toHaveCount(0);

    const retried = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(`/roles/${roleId}/sourcing`),
    );
    await analysisDialog(page)
      .getByRole("button", { name: analysisCopy.failed.tryAgain })
      .click();
    expect((await retried).ok()).toBe(true);

    await expect(analysisDialog(page)).toContainText(
      analysisCopy.running.title,
    );
    expect(
      (await readSourcingChatTurnKinds(roleId)).map((turn) => [
        turn.kind,
        turn.status,
      ]),
    ).toEqual([
      ["analysis", "failed"],
      ["analysis", "pending"],
    ]);
  });

  test("Analyze is disabled with its reason while the chat has no strategy to assess", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await expect(analyzeButton(page)).toBeDisabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      analysisCopy.blocked.emptyStrategy,
    );
    expect(await readSourcingChatTurnKinds(fixture.roleId)).toEqual([]);
  });

  for (const viewport of [
    { height: 844, name: "phone", width: 390 },
    { height: 800, name: "desktop", width: 1280 },
  ] as const) {
    test(`the analysis dialog fits a ${viewport.name} and passes the accessibility scan`, async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const { roleId } = await seedGrowthStrategy(
        syntheticSession.ids.memberId,
      );
      await page.setViewportSize({
        height: viewport.height,
        width: viewport.width,
      });
      await page.clock.install();
      await page.goto(`/roles/${roleId}/sourcing`);
      await sourcingWorkspace(page);

      await pressAnalyze(page, roleId);
      await testInfo.attach(`analysis-running-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        attachmentName: `analysis-running-${viewport.name}-accessibility`,
        page,
        testInfo,
      });

      const turn = await readNewestSourcingChatTurnJob(roleId);
      await settleSourcingAnalysisTurn(turn.jobId, growthAnalysis);
      await page.clock.runFor(2_100);
      await expect(suggestionCard(page, 3)).toBeAttached();

      const dialog = analysisDialog(page);
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      if (viewport.name === "phone") {
        // A bottom sheet: it sits on the bottom edge and its body scrolls
        // inside it, so the footer's Done stays in reach.
        expect(box!.y + box!.height).toBeCloseTo(viewport.height, 0);
        const body = dialog.locator(".overflow-y-auto").first();
        const scrolls = await body.evaluate(
          (element) => element.scrollHeight > element.clientHeight,
        );
        expect(scrolls).toBe(true);
        await body.evaluate((element) => {
          element.scrollTo({ top: element.scrollHeight });
        });
        await expect(suggestionCard(page, 3)).toBeInViewport();
        for (const button of await dialog
          .getByRole("button", {
            name: analysisCopy.suggestion.apply,
            exact: true,
          })
          .all()) {
          expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(
            44,
          );
        }
        const done = dialog.getByRole("button", {
          name: analysisCopy.dialog.done,
        });
        await expect(done).toBeInViewport();
        expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);

      await testInfo.attach(`analysis-results-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expectNoAccessibilityViolations({
        attachmentName: `analysis-results-${viewport.name}-accessibility`,
        page,
        testInfo,
      });
    });
  }
});
