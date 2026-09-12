import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { waitForLandmark } from "./landmarks";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
  retireStrategyFixturePrompt,
} from "./strategy-fixture";
import { settleLatestStrategyJob } from "./strategy-harness-client";
import {
  completeSyntheticSourcingRun,
  readSourcingEnrichmentFixtureEvidence,
  readSourcingRunFixtureEvidence,
  readStrategyFeedbackReviewFixtureEvidence,
  seedSourcingEnrichmentEvidence,
  seedSourcingResultEvidence,
  withSourcingRunCapabilityFixture,
} from "./sourcing-run-fixture";
import {
  createSyntheticPendingSourcingRun,
  settleSyntheticStrategyFeedbackReview,
} from "./sourcing-run-harness-client";

const strategy = englishMessages.Product.Role.sourcing.strategy;
const feedbackReview = englishMessages.Product.Role.sourcing.feedbackReview;
const sourcing = englishMessages.Product.Role.sourcing.live;
const surface = englishMessages.Product.Role.sourcing.surface;

test.afterAll(async () => retireStrategyFixturePrompt());

test("activates a prepared Draft, refuses unavailable execution, and reloads a persisted pending Run", async ({
  page,
  syntheticSession,
}) => {
  test.slow();
  await withSourcingRunCapabilityFixture(async () => {
    const fixture = await createStrategyFixture(syntheticSession.ids, {
      prerequisite: "approved",
      roleStatus: "draft",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const resultsPanel = page.locator('[data-slot="sourcing-results-panel"]');
    await expect(
      resultsPanel.getByRole("heading", { level: 2, name: surface.title }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.empty.title, { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: strategy.actions.generate, exact: true })
      .click();
    await settleLatestStrategyJob(fixture.roleId, "success");
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", { level: 2, name: "Strategy v1" }),
    );

    const execution = page.getByRole("region", {
      name: strategy.execution.title,
    });
    await execution
      .getByRole("button", { name: strategy.execution.repair.open })
      .click();
    const repairDialog = page.getByRole("dialog", {
      name: strategy.execution.repair.title,
    });
    await repairDialog
      .getByLabel(strategy.execution.repair.reasonLabel)
      .fill("Use the reviewed executable Filters contract for this Role");
    await repairDialog
      .getByRole("button", { name: strategy.execution.repair.confirm })
      .click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Strategy v2" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: strategy.blocks.filters.title })
        .getByText(strategy.routes.single, { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Approve Strategy v2", exact: true })
      .click();
    const approvalDialog = page.getByRole("dialog", {
      name: "Approve Strategy v2",
    });
    await approvalDialog
      .getByLabel(
        "I reviewed Filters and Criteria and approve exact Strategy v2.",
      )
      .check();
    await approvalDialog
      .getByRole("button", { name: strategy.review.approval.approve })
      .click();
    await expect
      .poll(
        async () => (await readStrategyFixtureEvidence(fixture)).approvalCount,
      )
      .toBe(1);
    await page.reload();
    await waitForLandmark(
      page.getByRole("heading", {
        exact: true,
        level: 2,
        name: sourcing.title,
      }),
    );

    await page.getByRole("button", { name: sourcing.activation.open }).click();
    const activationDialog = page.getByRole("dialog", {
      name: sourcing.activation.dialogTitle,
    });
    await activationDialog
      .getByLabel(sourcing.activation.timeZoneLabel)
      .fill("America/Toronto");
    await activationDialog
      .getByRole("button", { name: sourcing.activation.confirm })
      .click();
    await expect
      .poll(async () => readSourcingRunFixtureEvidence(fixture.roleId))
      .toMatchObject({
        executeJobCount: 0,
        executeOutboxCount: 0,
        roleStatus: "active",
        roleTimeZone: "America/Toronto",
        runCount: 0,
      });
    await expect(
      page.getByRole("button", { name: sourcing.request.open }),
    ).toBeDisabled();
    await expect(
      page.getByText(sourcing.executionUnavailable.title, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.request.scoringUnavailable, { exact: true }),
    ).toBeVisible();

    const created = await createSyntheticPendingSourcingRun(
      syntheticSession.ids,
      fixture.roleId,
    );
    expect(created).toMatchObject({ runNumber: 1 });
    await expect(
      readSourcingRunFixtureEvidence(fixture.roleId),
    ).resolves.toMatchObject({
      executeJobCount: 1,
      executeOutboxCount: 1,
      roleStatus: "active",
      runCount: 1,
    });

    await page.reload();
    const runPanel = page.locator('[data-slot="sourcing-run-panel"]');
    await expect(runPanel.getByText("Run 1", { exact: true })).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.statuses.queued, { exact: true }),
    ).toBeVisible();
    // The summary field; the routes table repeats the batch as the route limit.
    await expect(
      runPanel.getByText("300", { exact: true }).and(page.locator("span")),
    ).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.summary.progressTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      runPanel.getByText(
        sourcing.summary.generationValue.replace("{number, number}", "1"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      runPanel.getByText(sourcing.summary.costTitle, { exact: true }),
    ).toBeVisible();
    const routesTable = runPanel.getByRole("table", {
      name: sourcing.routes.tableLabel,
    });
    await expect(routesTable).toBeVisible();
    const routeRows = routesTable.getByRole("row");
    // A Strategy without named routes runs as one whole-root route.
    await expect(routeRows).toHaveCount(2);
    await expect(
      routeRows.nth(1).getByText(sourcing.routes.wholeStrategy, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      routeRows.nth(1).getByRole("cell", { name: "300", exact: true }),
    ).toBeVisible();
    await expect(
      routeRows
        .nth(1)
        .getByText(strategy.routes.sorts.profile_updated, { exact: true }),
    ).toBeVisible();
    await expect(
      routeRows
        .nth(1)
        .getByText(sourcing.routes.searchStates.not_started, { exact: true }),
    ).toBeVisible();
    await expect(
      runPanel.getByRole("button", { name: sourcing.request.active }),
    ).toBeDisabled();
    await expect(
      runPanel.getByRole("button", { name: sourcing.lifecycle.retry.open }),
    ).toBeDisabled();
    await expect(
      runPanel.getByRole("button", { name: sourcing.lifecycle.close.open }),
    ).toBeDisabled();
    await runPanel
      .getByRole("button", { name: sourcing.lifecycle.cancelRun.open })
      .click();
    const cancelRunDialog = page.getByRole("dialog", {
      name: sourcing.lifecycle.cancelRun.title,
    });
    await cancelRunDialog
      .getByLabel(sourcing.lifecycle.reasonLabel)
      .fill("Check the reviewed cancellation boundary without submitting");
    await expect(
      cancelRunDialog.getByRole("button", {
        name: sourcing.lifecycle.cancelRun.confirm,
      }),
    ).toBeEnabled();
    await cancelRunDialog
      .getByRole("button", { name: sourcing.cancel, exact: true })
      .click();
    await expect(cancelRunDialog).not.toBeVisible();
    await expect(
      readSourcingRunFixtureEvidence(fixture.roleId),
    ).resolves.toMatchObject({ runCount: 1 });
    await expect(
      runPanel.getByText(sourcing.polling, { exact: true }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.run.replace("{number, number}", "1"), {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(surface.pending.title, { exact: true }),
    ).toBeVisible();

    const evidence = await seedSourcingResultEvidence(
      fixture.roleId,
      created.runId,
    );
    await page.reload();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: englishMessages.Product.Role.sourcing.history.title,
      }),
    ).toBeVisible();
    await expect(resultsPanel.getByText(evidence.tierOneName)).toBeVisible();
    await expect(resultsPanel.getByText(evidence.limitedName)).toBeVisible();
    const tierThree = resultsPanel.getByText(evidence.ordinaryTierThreeName);
    await expect(tierThree).toBeHidden();
    await resultsPanel
      .getByText(
        englishMessages.Product.Role.sourcing.surface.groups.tierThree.replace(
          "{count, number}",
          "1",
        ),
        { exact: true },
      )
      .click();
    await expect(tierThree).toBeVisible();

    const tierOneCard = resultsPanel
      .locator("article")
      .filter({ hasText: evidence.tierOneName });
    await expect(
      tierOneCard.getByText(surface.receptivity.flags.between_jobs, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      tierOneCard.getByText(surface.quadrant.labels.strong_fit_likely_to_move, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      resultsPanel
        .locator('[data-slot="sourcing-results-summary"]')
        .getByRole("heading", { name: surface.summary.title }),
    ).toBeVisible();
    const sortNav = resultsPanel.getByRole("navigation", {
      name: surface.sort.label,
    });
    await expect(
      sortNav.getByRole("link", {
        name: surface.sort.options.fit,
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
    await sortNav
      .getByRole("link", { name: surface.sort.options.quadrant, exact: true })
      .click();
    await expect(page).toHaveURL(/[?&]resultsSort=quadrant(?:&|$)/u);
    await expect(
      sortNav.getByRole("link", {
        name: surface.sort.options.quadrant,
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
    const quadrantSections = resultsPanel.locator(
      '[data-slot="sourcing-results-quadrant-section"]',
    );
    await expect(quadrantSections.first()).toHaveAttribute(
      "data-quadrant",
      "strong_fit_likely_to_move",
    );
    await expect(
      quadrantSections.first().getByRole("heading", {
        exact: true,
        name: surface.quadrant.sectionHeading
          .replace("{label}", surface.quadrant.labels.strong_fit_likely_to_move)
          .replace("{count, number}", "1"),
      }),
    ).toBeVisible();
    await expect(
      resultsPanel.getByText(evidence.ordinaryTierThreeName),
    ).toBeVisible();
    await expect(
      resultsPanel
        .locator("article")
        .filter({ hasText: evidence.limitedName })
        .getByText(surface.receptivity.needsEnrichedEvidence, { exact: true }),
    ).toBeVisible();
    await resultsPanel.screenshot({
      path: test.info().outputPath("receptivity-quadrant-desktop.png"),
    });
    const resultsViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      tierOneCard.getByText(surface.receptivity.flags.between_jobs, {
        exact: true,
      }),
    ).toBeVisible();
    await resultsPanel.screenshot({
      path: test.info().outputPath("receptivity-quadrant-mobile.png"),
    });
    if (resultsViewport) await page.setViewportSize(resultsViewport);

    await resultsPanel
      .getByRole("link", { name: surface.review, exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(
        `/roles/${fixture.roleId}/review\\?runId=${created.runId}$`,
        "u",
      ),
    );
    const tierOneReview = page
      .locator("[data-result-id]")
      .filter({ hasText: evidence.tierOneName });
    await expect(tierOneReview).toHaveCount(1);
    await expect(tierOneReview.getByText(evidence.tierOneName)).toBeVisible();
    await expect(
      page.getByText("Strong persisted outbound evidence."),
    ).toBeVisible();
    await expect(
      tierOneReview.getByText("employment.current.0.title", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Skip" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /LinkedIn/u })).toHaveCount(0);
    await expect(
      page.getByRole("link", {
        name: englishMessages.Product.Role.sourcing.review.back.replace(
          "{run, number}",
          "1",
        ),
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/sourcing?runId=${created.runId}&resultsPage=1`,
    );

    const enrichment = await seedSourcingEnrichmentEvidence(
      fixture.roleId,
      created.runId,
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing?runId=${created.runId}`);
    const enrichedCard = resultsPanel
      .locator("article")
      .filter({ hasText: enrichment.enrichedName });
    await expect(
      enrichedCard.getByText(surface.enrichment.stage.enriched, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      enrichedCard.getByRole("heading", {
        name: surface.enrichment.evidence.title,
      }),
    ).toBeVisible();
    await expect(
      enrichedCard.getByText(enrichment.enrichedSummary, { exact: true }),
    ).toBeVisible();
    await expect(
      enrichedCard.getByText(
        surface.enrichment.evidence.githubLanguages.replace(
          "{languages}",
          "TypeScript and Go",
        ),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      enrichedCard.getByRole("button", { name: surface.enrichment.open }),
    ).toHaveCount(0);

    const enrichableCard = resultsPanel
      .locator("article")
      .filter({ hasText: enrichment.enrichableName });
    await expect(
      enrichableCard.getByText(surface.enrichment.stage.search, {
        exact: true,
      }),
    ).toBeVisible();
    await enrichableCard
      .getByRole("button", { name: surface.enrichment.open })
      .click();
    const enrichmentDialog = page.getByRole("dialog", {
      name: surface.enrichment.dialog.title.replace(
        "{name}",
        enrichment.enrichableName,
      ),
    });
    await expect(
      enrichmentDialog.getByText(surface.enrichment.dialog.priceTitle, {
        exact: true,
      }),
    ).toBeVisible();
    await resultsPanel.page().screenshot({
      path: test.info().outputPath("enrichment-dialog-desktop.png"),
    });
    await enrichmentDialog
      .getByRole("button", { name: surface.enrichment.dialog.confirm })
      .click();
    await expect(enrichmentDialog).not.toBeVisible();
    await expect
      .poll(async () => readSourcingEnrichmentFixtureEvidence(created.runId))
      .toMatchObject({ manualItemCount: 1 });
    await expect(
      enrichableCard.getByText(surface.enrichment.states.pending, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      enrichableCard.getByRole("button", { name: surface.enrichment.open }),
    ).toHaveCount(0);
    const enrichmentViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      enrichedCard.getByRole("heading", {
        name: surface.enrichment.evidence.title,
      }),
    ).toBeVisible();
    await resultsPanel.screenshot({
      path: test.info().outputPath("enrichment-results-mobile.png"),
    });
    if (enrichmentViewport) await page.setViewportSize(enrichmentViewport);
  });
});

for (const scenario of ["no_change", "changed"] as const) {
  test(`accepts a grounded ${scenario} feedback review before a second Crust Run`, async ({
    page,
    syntheticSession,
  }) => {
    test.slow();
    await withSourcingRunCapabilityFixture(async () => {
      const fixture = await createStrategyFixture(syntheticSession.ids, {
        prerequisite: "approved",
        roleStatus: "active",
      });
      await page.goto(`/roles/${fixture.roleId}/sourcing`);
      await page
        .getByRole("button", { name: strategy.actions.generate, exact: true })
        .click();
      await settleLatestStrategyJob(fixture.roleId, "success");
      await page.reload();
      await expect(
        page.getByRole("heading", { level: 2, name: "Strategy v1" }),
      ).toBeVisible();

      const execution = page.getByRole("region", {
        name: strategy.execution.title,
      });
      await execution
        .getByRole("button", { name: strategy.execution.repair.open })
        .click();
      const repairDialog = page.getByRole("dialog", {
        name: strategy.execution.repair.title,
      });
      await repairDialog
        .getByLabel(strategy.execution.repair.reasonLabel)
        .fill("Use the exact executable Filters contract before the first Run");
      await repairDialog
        .getByRole("button", { name: strategy.execution.repair.confirm })
        .click();
      await expect(
        page.getByRole("heading", { level: 2, name: "Strategy v2" }),
      ).toBeVisible();

      await page
        .getByRole("button", { name: "Approve Strategy v2", exact: true })
        .click();
      const approvalDialog = page.getByRole("dialog", {
        name: "Approve Strategy v2",
      });
      await approvalDialog
        .getByLabel(
          "I reviewed Filters and Criteria and approve exact Strategy v2.",
        )
        .check();
      await approvalDialog
        .getByRole("button", { name: strategy.review.approval.approve })
        .click();
      await expect
        .poll(
          async () =>
            (await readStrategyFixtureEvidence(fixture)).approvalCount,
        )
        .toBe(1);

      const first = await createSyntheticPendingSourcingRun(
        syntheticSession.ids,
        fixture.roleId,
      );
      expect(first.runNumber).toBe(1);
      await completeSyntheticSourcingRun(fixture.roleId, first.runId);

      await page.reload();
      await expect(
        page.getByRole("heading", {
          level: 2,
          name: feedbackReview.title,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(feedbackReview.readiness.ready, { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: feedbackReview.request, exact: true })
        .click();
      await expect
        .poll(() => readStrategyFeedbackReviewFixtureEvidence(fixture.roleId))
        .toMatchObject({ inputCount: 1, status: "generating" });

      const pendingReview = await readStrategyFeedbackReviewFixtureEvidence(
        fixture.roleId,
      );
      if (pendingReview === null || pendingReview.outboxEventId === null)
        throw new Error("Feedback review worker fixture unavailable");
      await settleSyntheticStrategyFeedbackReview({
        correlationId: pendingReview.correlationId,
        outboxEventId: pendingReview.outboxEventId,
        reviewId: pendingReview.reviewId,
        scenario,
      });
      await expect
        .poll(() => readStrategyFeedbackReviewFixtureEvidence(fixture.roleId))
        .toMatchObject({ inputCount: 1, status: "pending" });

      await page.reload();
      await expect(
        page.getByText("Strategy edit", { exact: true }),
      ).toBeVisible();
      if (scenario === "no_change") {
        await expect(
          page.getByText(feedbackReview.noChange, { exact: true }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole("heading", {
            name: feedbackReview.diffTitle,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Feedback 1" }),
        ).toBeVisible();
        const reviewCard = page.locator(
          '[aria-labelledby="strategy-feedback-review-title"]',
        );
        await reviewCard.screenshot({
          path: test.info().outputPath("feedback-review-desktop.png"),
        });
        const viewport = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(
          page.getByRole("button", {
            name: feedbackReview.acceptOpen,
            exact: true,
          }),
        ).toBeVisible();
        await reviewCard.screenshot({
          path: test.info().outputPath("feedback-review-mobile.png"),
        });
        if (viewport) await page.setViewportSize(viewport);
      }
      await page
        .getByRole("button", { name: feedbackReview.acceptOpen, exact: true })
        .click();
      const acceptDialog = page.getByRole("dialog", {
        name: feedbackReview.acceptTitle,
      });
      await acceptDialog
        .getByLabel(feedbackReview.reasonLabel)
        .fill("Reviewed the exact grounded feedback set before continuing");
      await acceptDialog
        .getByRole("button", { name: feedbackReview.accept, exact: true })
        .click();
      await expect
        .poll(() => readStrategyFeedbackReviewFixtureEvidence(fixture.roleId))
        .toMatchObject({ inputCount: 1, status: "accepted" });

      if (scenario === "changed") {
        await page.reload();
        await expect(
          page.getByRole("heading", { level: 2, name: "Strategy v3" }),
        ).toBeVisible();
        await expect(
          page.getByText("Confirmed feedback review", { exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Approve Strategy v3", exact: true })
          .click();
        const changedApproval = page.getByRole("dialog", {
          name: "Approve Strategy v3",
        });
        await changedApproval
          .getByLabel(
            "I reviewed Filters and Criteria and approve exact Strategy v3.",
          )
          .check();
        await changedApproval
          .getByRole("button", { name: strategy.review.approval.approve })
          .click();
        await expect
          .poll(
            async () =>
              (await readStrategyFixtureEvidence(fixture)).approvalCount,
          )
          .toBe(2);
      }

      const review = await readStrategyFeedbackReviewFixtureEvidence(
        fixture.roleId,
      );
      if (review === null)
        throw new Error("Feedback review fixture unavailable");
      const second = await createSyntheticPendingSourcingRun(
        syntheticSession.ids,
        fixture.roleId,
        review.reviewId,
      );
      expect(second.runNumber).toBe(2);
      await expect(
        readSourcingRunFixtureEvidence(fixture.roleId),
      ).resolves.toMatchObject({ runCount: 2 });

      await page.reload();
      const runPanel = page.locator('[data-slot="sourcing-run-panel"]');
      await expect(runPanel.getByText("Run 2", { exact: true })).toBeVisible();
      await expect(
        runPanel.getByText(sourcing.statuses.queued, { exact: true }),
      ).toBeVisible();
    });
  });
}
