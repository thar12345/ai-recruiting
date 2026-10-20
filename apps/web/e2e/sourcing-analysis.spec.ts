import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { actionFooter, sourcingWorkspace } from "./sourcing-review-locators";
import {
  createSourcingFixture,
  failSourcingChatTurn,
  readNewestSourcingChatTurnJob,
  readSourcingChatTurnKinds,
  readSourcingStrategyFootprint,
  seedSourcingStrategy,
  settleSourcingChatTurn,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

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

const analysisReply = [
  'The title filter "Growth" matches anyone whose title carries the word, including engineers and analysts on a growth team.',
  "1. Add a requirement that the person does go-to-market work, such as selling or acquiring customers. This narrows the search.",
].join("\n\n");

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

/**
 * PRO-467. An optional AI analysis of the sourcing strategy before approval.
 * Driven against the production Playwright lane with no worker running: the
 * request goes through the real browser action and request door, and the
 * worker's answer is produced by settling the persisted turn through the real
 * worker-only doors. The model's own judgement is proven separately, against
 * the prompt, by the sourcing chat evaluation.
 */
test.describe("analyzing a sourcing strategy before approving it", () => {
  test("Analyze sits beside Approve, queues an analysis that changes nothing, and shows its reply as an Analysis", async ({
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

    await expect(
      workspace.getByText(sourcing.chat.analysisRequested, { exact: true }),
    ).toBeVisible();
    await expect(
      workspace.getByText(sourcing.chat.thinking.analyzing, { exact: true }),
    ).toBeVisible();
    await expect(analyzeButton(page)).toBeDisabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analyzing,
    );

    // Persisted intent: one analysis turn, pinned to the version assessed,
    // carrying the server's own sentence and nothing the browser sent.
    const queued = await readSourcingChatTurnKinds(roleId);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "analysis",
      resultVersionId: null,
      status: "pending",
    });
    await expect(
      page.getByText(queued[0]!.memberMessage, { exact: true }),
    ).toHaveCount(0);

    const turn = await readNewestSourcingChatTurnJob(roleId);
    await settleSourcingChatTurn(turn.jobId, null, null, null, analysisReply);

    await page.clock.runFor(2_100);
    await expect(
      workspace.getByText(sourcing.chat.analysisLabel, { exact: true }),
    ).toBeVisible();
    await expect(
      workspace.getByText(/anyone whose title carries the word/u),
    ).toBeVisible();
    await expect(
      workspace.getByText(
        /Add a requirement that the person does go-to-market/u,
      ),
    ).toBeVisible();
    await expect(analyzeButton(page)).toBeEnabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analysisReady.replace("{version, number}", "1"),
    );

    // The strategy is exactly as the Member left it.
    expect(await readSourcingStrategyFootprint(strategyId)).toEqual(before);

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        /anyone whose title carries the word/u,
      ),
    ).toBeVisible();
  });

  test("an analysis never withdraws or grants an approval, and Approve works with or without one", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId, strategyId, versionId } = await seedGrowthStrategy(
      syntheticSession.ids.memberId,
    );

    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await actionFooter(page)
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
    await expect(
      actionFooter(page).getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    const approved = await readSourcingStrategyFootprint(strategyId);
    expect(approved.latestApprovedVersionId).toBe(versionId);

    // Analyzing an approved version is allowed and leaves the approval alone.
    await pressAnalyze(page, roleId);
    const turn = await readNewestSourcingChatTurnJob(roleId);
    await settleSourcingChatTurn(turn.jobId, null, null, null, analysisReply);
    await page.clock.runFor(2_100);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        /anyone whose title carries the word/u,
      ),
    ).toBeVisible();

    expect(await readSourcingStrategyFootprint(strategyId)).toEqual(approved);
    await expect(
      actionFooter(page).getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    await expect(actionFooter(page).getByText(/^Approved by /u)).toBeVisible();
  });

  test("a failed analysis offers no Resend and is retried through Analyze", async ({
    page,
    syntheticSession,
  }) => {
    const { roleId } = await seedGrowthStrategy(syntheticSession.ids.memberId);

    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await pressAnalyze(page, roleId);
    const first = await readNewestSourcingChatTurnJob(roleId);
    await failSourcingChatTurn(first.jobId, "provider_timeout");

    await page.clock.runFor(2_100);
    const workspace = await sourcingWorkspace(page);
    await expect(
      workspace.getByText(sourcing.chat.errors.providerTimeout, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      workspace.getByRole("button", { name: sourcing.chat.resend }),
    ).toHaveCount(0);
    await expect(analyzeButton(page)).toBeEnabled();
    await expect(analyzeButton(page)).toHaveAccessibleDescription(
      sourcing.footer.analysisFailed,
    );

    await pressAnalyze(page, roleId);
    const turns = await readSourcingChatTurnKinds(roleId);
    expect(turns.map((turn) => [turn.kind, turn.status])).toEqual([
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
      sourcing.analysis.blocked.emptyStrategy,
    );
    expect(await readSourcingChatTurnKinds(fixture.roleId)).toEqual([]);
  });

  test("Analyze and its reply fit a phone and pass the accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { roleId } = await seedGrowthStrategy(syntheticSession.ids.memberId);
    await page.setViewportSize({ height: 800, width: 320 });
    await page.clock.install();
    await page.goto(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);

    await pressAnalyze(page, roleId);
    const turn = await readNewestSourcingChatTurnJob(roleId);
    await settleSourcingChatTurn(turn.jobId, null, null, null, analysisReply);
    await page.clock.runFor(2_100);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        /anyone whose title carries the word/u,
      ),
    ).toBeVisible();

    await analyzeButton(page).scrollIntoViewIfNeeded();
    const box = await analyzeButton(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

    await testInfo.attach("analysis-phone", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "analysis-phone-accessibility",
      page,
      testInfo,
    });
  });
});
