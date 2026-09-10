import { randomUUID } from "node:crypto";

import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import {
  createStrategyFixture,
  readStrategyFixtureEvidence,
  retireStrategyFixturePrompt,
} from "./strategy-fixture";
import { settleLatestStrategyJob } from "./strategy-harness-client";
import {
  readLatestSourcingRunId,
  readStrategyFeedbackReviewFixtureEvidence,
  readSourcingRunFixtureEvidence,
  withSourcingRunCapabilityFixture,
} from "./sourcing-run-fixture";
import { createPriorSourcingContact } from "./sourcing-contact-fixture";
import { verifyDurableSourcingWorkflow } from "./sourcing-workflow-client";

test.use({ actionTimeout: 30_000, navigationTimeout: 30_000 });
// This journey deliberately retains durable interruption history. Report its
// first failure instead of rerunning the entire 300-profile fixture in CI.
test.describe.configure({ retries: 0 });
test.afterAll(async () => retireStrategyFixturePrompt());

const roles = englishMessages.Product.Roles;
const strategy = englishMessages.Product.Role.sourcing.strategy;
const sourcing = englishMessages.Product.Role.sourcing.live;
const surface = englishMessages.Product.Role.sourcing.surface;
const imports = englishMessages.Product.Role.sourcing.importsLive;
const expansion = englishMessages.Product.Role.sourcing.expansion;
const feedback = englishMessages.Product.Role.sourcing.feedbackReview;

test("creates a Role and resumes a real 300-profile sourcing workflow after evaluation 200", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(480_000);
  await withSourcingRunCapabilityFixture(
    async () => {
      const suffix = randomUUID().slice(0, 8);
      await page.goto("/roles");
      await page.getByRole("button", { name: roles.create.trigger }).click();
      const create = page.getByRole("dialog", { name: roles.create.title });
      await create
        .getByRole("button", { name: roles.create.company.triggerLabel })
        .click();
      await create
        .getByLabel(roles.create.company.label)
        .fill(`Synthetic A5 Acceptance Company ${suffix}`);
      await page
        .getByRole("option", { name: roles.create.company.add })
        .click();
      await expect(
        create.getByLabel(roles.create.company.newName.label),
      ).toBeFocused();
      await create
        .getByLabel(roles.create.roleTitle.label)
        .fill(`Synthetic A5 Acceptance ${suffix}`);
      await expect(create.getByLabel(roles.create.roleTitle.label)).toHaveValue(
        `Synthetic A5 Acceptance ${suffix}`,
      );
      await create
        .getByPlaceholder(roles.create.jd.pastePlaceholder)
        .fill(
          "Synthetic role: build outbound pipeline systems in early-stage companies. Prioritize small-company experience; Account Executive experience is a ranking penalty.",
        );
      await Promise.all([
        page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
        create.getByRole("button", { name: roles.create.submit }).click(),
      ]);
      const roleId = new URL(page.url()).pathname.split("/").at(-1);
      expect(roleId).toMatch(/^[0-9a-f-]{36}$/u);
      if (roleId === undefined)
        throw new Error("Synthetic Role was not created.");
      const fixture = await createStrategyFixture(syntheticSession.ids, {
        existingRoleId: roleId,
        prerequisite: "approved",
        roleStatus: "draft",
      });
      await page.goto(`/roles/${roleId}/sourcing`);
      await page
        .getByRole("button", { name: strategy.actions.generate, exact: true })
        .click();
      await settleLatestStrategyJob(roleId, "sourcing_acceptance");
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Strategy v1", exact: true }),
      ).toBeVisible();
      const execution = page.getByRole("region", {
        name: strategy.execution.title,
      });
      await execution
        .getByRole("button", { name: strategy.execution.repair.open })
        .click();
      const repair = page.getByRole("dialog", {
        name: strategy.execution.repair.title,
      });
      await repair
        .getByLabel(strategy.execution.repair.reasonLabel)
        .fill(
          "Review the bounded integer-only company-size filter against the stored source evidence.",
        );
      await repair
        .getByRole("button", { name: strategy.execution.repair.confirm })
        .click();
      await expect(
        page.getByRole("heading", { name: "Strategy v2", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Approve Strategy v2", exact: true })
        .click();
      const approval = page.getByRole("dialog", {
        name: "Approve Strategy v2",
      });
      await approval
        .getByLabel(
          "I reviewed Filters and Criteria and approve exact Strategy v2.",
        )
        .check();
      await approval
        .getByRole("button", { name: strategy.review.approval.approve })
        .click();
      await expect
        .poll(
          async () =>
            (await readStrategyFixtureEvidence(fixture)).approvalCount,
        )
        .toBe(1);
      await page.reload();
      await page
        .getByRole("button", { name: sourcing.activation.open })
        .click();
      const activation = page.getByRole("dialog", {
        name: sourcing.activation.dialogTitle,
      });
      await activation
        .getByLabel(sourcing.activation.timeZoneLabel)
        .fill("America/Toronto");
      await activation
        .getByRole("button", { name: sourcing.activation.confirm })
        .click();
      await expect(activation).not.toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByRole("button", { name: sourcing.request.open }),
      ).toBeEnabled();
      await page.getByRole("button", { name: sourcing.request.open }).click();
      const request = page.getByRole("dialog", {
        name: sourcing.request.dialogTitle,
      });
      await expect(
        request.getByText(/Maximum scoring reservation:/u),
      ).toContainText("52.80");
      await request.screenshot({
        path: testInfo.outputPath("scoring-reservation-desktop.png"),
      });
      const desktopViewport = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(390);
      await request.screenshot({
        path: testInfo.outputPath("scoring-reservation-mobile.png"),
      });
      if (desktopViewport !== null) await page.setViewportSize(desktopViewport);
      await request
        .getByRole("button", { name: sourcing.request.confirm, exact: true })
        .click();
      // The click starts a Server Action. Wait for its successful dialog close
      // under this journey's action bound before checking persisted evidence.
      await request.waitFor({ state: "hidden" });
      await expect.poll(() => readLatestSourcingRunId(roleId)).not.toBeNull();
      const runId = await readLatestSourcingRunId(roleId);
      if (runId === null) throw new Error("Synthetic Run was not requested.");
      const runPhase = (
        phase: NonNullable<Parameters<typeof verifyDurableSourcingWorkflow>[2]>,
      ) =>
        test.step(`Execute private sourcing phase: ${phase}`, () =>
          verifyDurableSourcingWorkflow(roleId, runId, phase));
      const report = await runPhase("search");
      expect(report).toMatchObject({
        checkpointEvaluations: 200,
        committedEvaluationsRetained: 200,
        fakeSearchCalls: 1,
        fakeScoringCalls: 300,
        resumedFakeSearchCalls: 0,
        resumedFakeScoringCalls: 100,
        evaluated: 300,
        qualified: 19,
        status: "completed",
        receipts: 1,
      });
      await testInfo.attach("a5-durable-interruption-evidence", {
        body: Buffer.from(JSON.stringify(report, null, 2)),
        contentType: "application/json",
      });
      await page.reload();
      const results = page.locator('[data-slot="sourcing-results-panel"]');
      await expect(
        results.getByRole("link", { name: surface.review, exact: true }),
      ).toBeVisible();
      await testInfo.attach("a5-generated-results-desktop", {
        body: await results.screenshot(),
        contentType: "image/png",
      });
      await results
        .getByRole("link", { name: surface.review, exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`/roles/${roleId}/review`));
      await expect(
        page.getByText("Synthetic Sourcing Person", { exact: false }).first(),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByText("Synthetic Sourcing Person", { exact: false }).first(),
      ).toBeVisible();
      await page.goto(`/roles/${roleId}/sourcing`);
      const recentUrl = `https://www.linkedin.com/in/a5-${runId}-recent`;
      await createPriorSourcingContact(roleId, recentUrl);
      const importPanel = page.getByTestId("candidate-import-panel");
      await importPanel.getByLabel(imports.csvLabel).setInputFiles({
        name: "synthetic-acceptance.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          [
            "linkedin_url,full_name,company,title,location,profile_text",
            `https://www.linkedin.com/in/a5-${runId}-0,Synthetic Sourcing Person 0,Synthetic Early Stage Company,A5_PRIVATE_SYNTHETIC_EVIDENCE qualified import duplicate,Toronto,Explicit synthetic professional evidence`,
            `https://www.linkedin.com/in/a5-${runId}-import,Synthetic A5 Imported Person,Synthetic Early Stage Company,A5_PRIVATE_SYNTHETIC_EVIDENCE qualified import new,Toronto,Explicit synthetic professional evidence`,
            `${recentUrl},Synthetic A5 Recent Contact,Synthetic Early Stage Company,A5_PRIVATE_SYNTHETIC_EVIDENCE qualified recent,Toronto,Explicit synthetic professional evidence`,
          ].join("\n"),
        ),
      });
      await importPanel
        .getByRole("button", { name: imports.preview, exact: true })
        .click();
      await expect(
        importPanel.getByText(imports.selection, { exact: true }),
      ).toBeVisible();
      await importPanel
        .getByRole("button", { name: imports.confirm, exact: true })
        .click();
      await expect(importPanel.getByText(/Import queued/u)).toBeVisible();
      expect(await runPhase("imports")).toMatchObject({
        fakeImportLookupCalls: 3,
        fakeScoringCalls: 1,
      });
      await page.reload();
      await page
        .getByRole("button", { name: surface.override.open, exact: true })
        .click();
      const override = page.getByRole("dialog", {
        name: "Override recent contact for Synthetic A5 Recent Contact?",
      });
      await override
        .getByLabel(surface.override.reasonLabel)
        .fill(
          "Review this synthetic Person for this separate Role after checking the exact prior contact.",
        );
      await override
        .getByRole("button", { name: surface.override.confirm, exact: true })
        .click();
      await expect(override).not.toBeVisible();
      expect(await runPhase("recover")).toMatchObject({
        fakeImportLookupCalls: 0,
        fakeScoringCalls: 1,
      });
      await page.reload();
      await importPanel
        .getByLabel(imports.inputType)
        .selectOption("linkedin_urls");
      await importPanel
        .getByLabel(imports.urlsLabel)
        .fill(`https://www.linkedin.com/in/a5-${runId}-url-only`);
      await importPanel
        .getByRole("button", { name: imports.preview, exact: true })
        .click();
      await expect(
        importPanel.getByRole("button", { name: imports.confirm, exact: true }),
      ).toBeVisible();
      await expect(importPanel.getByLabel(imports.inputType)).toHaveValue(
        "linkedin_urls",
      );
      await expect(importPanel.getByLabel(imports.urlsLabel)).toHaveValue(
        `https://www.linkedin.com/in/a5-${runId}-url-only`,
      );
      await importPanel
        .getByRole("button", { name: imports.confirm, exact: true })
        .click();
      await expect(importPanel.getByText(/Import queued/u)).toBeVisible();
      const imported = await runPhase("imports");
      expect(imported).toMatchObject({
        fakeImportLookupCalls: 0,
        fakeScoringCalls: 0,
      });
      await page.reload();
      await expect(
        importPanel.getByText(imports.blockedTitle, { exact: true }),
      ).toBeVisible();
      await expect(
        importPanel.getByRole("button", { name: imports.retry, exact: true }),
      ).toBeVisible();

      await importPanel
        .getByLabel(imports.inputType)
        .selectOption("candidate_csv");
      await importPanel.getByLabel(imports.csvLabel).setInputFiles({
        name: "synthetic-ambiguous.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "full_name,company\nSynthetic A5 Ambiguous Person,Synthetic Early Stage Company\n",
        ),
      });
      await importPanel
        .getByRole("button", { name: imports.preview, exact: true })
        .click();
      await importPanel
        .getByRole("button", { name: imports.confirm, exact: true })
        .click();
      await expect(importPanel.getByText(/Import queued/u)).toBeVisible();
      expect(await runPhase("imports")).toMatchObject({
        fakeImportLookupCalls: 1,
        fakeScoringCalls: 0,
      });
      await page.reload();
      await expect(
        importPanel.getByText(imports.chooseMatch, { exact: true }),
      ).toBeVisible();
      const intended = importPanel.getByRole("radio", {
        name: "Synthetic A5 Ambiguous Person · Founding SDR · Synthetic Early Stage Company",
        exact: true,
      });
      await expect(intended).not.toBeChecked();
      await importPanel.screenshot({
        path: testInfo.outputPath("a15-import-choice-desktop.png"),
      });
      await intended.check();
      await importPanel
        .getByRole("button", { name: imports.useMatch, exact: true })
        .click();
      await expect(
        importPanel.getByText(imports.chooseMatch, { exact: true }),
      ).not.toBeVisible();
      expect(await runPhase("imports")).toMatchObject({
        fakeImportLookupCalls: 0,
        fakeScoringCalls: 1,
        selectedImportAcknowledgmentsLost: 1,
      });
      await page.reload();
      await expect(
        importPanel.getByText(imports.chooseMatch, { exact: true }),
      ).not.toBeVisible();

      // The same completed Search first accepts a no-change review. Expansion
      // then invalidates that base, requiring a new exact changed review.
      const acceptFeedback = async (
        phase: "feedback_no_change" | "feedback_changed",
      ) => {
        await page
          .getByRole("button", {
            name:
              phase === "feedback_no_change"
                ? feedback.request
                : feedback.retry,
            exact: true,
          })
          .click();
        await expect
          .poll(() => readStrategyFeedbackReviewFixtureEvidence(roleId))
          .toMatchObject({ status: "generating" });
        expect(await runPhase(phase)).toMatchObject({ fakeProposalCalls: 1 });
        await page.reload();
        const card = page.locator(
          '[aria-labelledby="strategy-feedback-review-title"]',
        );
        await card
          .getByRole("button", { name: feedback.acceptOpen, exact: true })
          .click();
        const dialog = page.getByRole("dialog", { name: feedback.acceptTitle });
        await dialog
          .getByLabel(feedback.reasonLabel)
          .fill(
            "Reviewed the exact feedback and completion before the next Search.",
          );
        await dialog
          .getByRole("button", { name: feedback.accept, exact: true })
          .click();
        await expect
          .poll(() => readStrategyFeedbackReviewFixtureEvidence(roleId))
          .toMatchObject({ status: "accepted" });
      };
      const approveVersion = async (version: number) => {
        await page.reload();
        await page
          .getByRole("button", {
            name: `Approve Strategy v${version}`,
            exact: true,
          })
          .click();
        const dialog = page.getByRole("dialog", {
          name: `Approve Strategy v${version}`,
        });
        await dialog
          .getByLabel(
            `I reviewed Filters and Criteria and approve exact Strategy v${version}.`,
          )
          .check();
        await dialog
          .getByRole("button", { name: strategy.review.approval.approve })
          .click();
        await expect
          .poll(
            async () =>
              (await readStrategyFixtureEvidence(fixture)).approvalCount,
          )
          .toBe(version - 1);
      };
      await acceptFeedback("feedback_no_change");
      await page.reload();
      await page
        .getByRole("button", { name: expansion.request, exact: true })
        .click();
      expect(await runPhase("expansion")).toMatchObject({
        fakeProposalCalls: 1,
      });
      await page.reload();
      await page
        .getByRole("button", { name: expansion.review, exact: true })
        .click();
      const expansionDialog = page.getByRole("dialog", {
        name: expansion.dialogTitle,
      });
      await expansionDialog
        .getByLabel(expansion.reason)
        .fill(
          "Broaden the size preference after reviewing nineteen qualified candidates.",
        );
      await expansionDialog
        .getByRole("button", { name: expansion.apply, exact: true })
        .click();
      await expect(expansionDialog).not.toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Strategy v3", exact: true }),
      ).toBeVisible();
      await approveVersion(3);
      await page.reload();
      await acceptFeedback("feedback_changed");
      await approveVersion(4);
      await page.reload();
      await page
        .getByRole("button", { name: sourcing.request.open, exact: true })
        .click();
      const secondRequest = page.getByRole("dialog", {
        name: sourcing.request.dialogTitle,
      });
      await secondRequest
        .getByRole("button", { name: sourcing.request.confirm, exact: true })
        .click();
      await secondRequest.waitFor({ state: "hidden" });
      await expect
        .poll(() => readSourcingRunFixtureEvidence(roleId))
        .toMatchObject({ runCount: 2 });
      await expect.poll(() => readLatestSourcingRunId(roleId)).not.toBe(runId);
      await page.reload();
      await expect(
        page
          .locator('[data-slot="sourcing-run-panel"]')
          .getByText(sourcing.statuses.queued, { exact: true }),
      ).toBeVisible();
    },
    { scoring: true },
  );
});
