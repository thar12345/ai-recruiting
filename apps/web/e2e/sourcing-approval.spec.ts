import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  composer,
  hasHorizontalOverflow,
  sourcingWorkspace,
  transcript,
} from "./sourcing-chat-locators";
import {
  approveButton,
  attachScreenshot,
  proposalCards,
  rangesOf,
  requestChangesButton,
  requestChangesField,
  runProgress,
  submitAction,
} from "./sourcing-component-locators";
import {
  appendConcurrentStrategyVersion,
  completeSourcingProposalTurnV6,
  countSourcingRuns,
  createSourcingFixture,
  exaProposalSpec,
  makeZonelessDraftRole,
  readNewestSourcingChatTurnJob,
  readNewestSourcingRunFacts,
  readRoleActivationFootprint,
  readRoleTimeZone,
  readSourcingStrategyFootprint,
  seedSourcingProposal,
  withdrawRoleBrainApproval,
} from "./sourcing-fixture";

const role = englishMessages.Product.Role;
const sourcing = role.sourcing;
const proposal = sourcing.components.proposal;
const runStatus = sourcing.components.runStatus;

const promptText =
  "Find SDRs from Claimwise, Adjustly and Fairpath, based in New York or willing to move. They should have 1 to 3 years of work experience.";
const additions = rangesOf(promptText, [
  "New York or willing to move",
  "1 to 3 years of work experience",
]);

/** A second search plan, so a later proposal saves a version of its own. */
const narrowedSpec = Object.freeze({
  ...exaProposalSpec,
  queryPlan: Object.freeze({
    schemaVersion: 1,
    variants: Object.freeze([
      Object.freeze({
        numResults: 10,
        query: "SDRs who have sold to insurance companies",
      }),
    ]),
  }),
});

/**
 * PRO-488. The proposal card: what the agent proposes, approving it and what
 * that starts, and asking for changes. These stories run on the production
 * lane, where no worker runs, so every proposal is settled through the real
 * worker-only doors and a search the Member starts stays queued.
 */
test.describe("the Sourcing tab's proposal card", () => {
  test("renders the proposal with its underlined additions, the note and enabled buttons", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingProposal(fixture, { additions, promptText });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const card = proposalCards(page);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(promptText);
    const added = card.locator("[aria-description]");
    await expect(added).toHaveText([
      "New York or willing to move",
      "1 to 3 years of work experience",
    ]);
    for (const part of await added.all()) {
      await expect(part).toHaveAttribute(
        "aria-description",
        proposal.additionDescription,
      );
      await expect(part).toHaveCSS("text-decoration-line", "underline");
    }
    await expect(card.getByText(proposal.note, { exact: true })).toBeVisible();
    // Approving starts a search that can spend money, and the card says so.
    await expect(
      card.getByText(
        "Approving starts a search with Exa that costs up to $2.50.",
      ),
    ).toBeVisible();
    await expect(approveButton(page)).toBeEnabled();
    await expect(requestChangesButton(page)).toBeEnabled();
    // An active Role has no time zone to choose.
    await expect(
      page.getByRole("combobox", {
        name: sourcing.activation.timeZoneField.label,
      }),
    ).toHaveCount(0);
  });

  test("approves the proposal, survives reload and the run starts", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const saved = await seedSourcingProposal(fixture, {
      additions,
      promptText,
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    expect(await countSourcingRuns(fixture.roleId)).toBe(0);

    await submitAction(page, approveButton(page));

    const card = proposalCards(page);
    await expect(
      card.getByText(proposal.approved, { exact: true }),
    ).toBeVisible();
    // The note goes once the card is approved; the underlines stay.
    await expect(card.getByText(proposal.note, { exact: true })).toHaveCount(0);
    await expect(card.locator("[aria-description]")).toHaveCount(2);
    await expect(approveButton(page)).toHaveCount(0);
    await expect(requestChangesButton(page)).toHaveCount(0);
    // The search is queued, and the transcript shows it before the worker has
    // written a line of its own.
    await expect(
      runProgress(page).getByText(runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.stop }),
    ).toBeEnabled();
    await expect(
      runProgress(page).getByText("Spent $0.00 of $2.50", { exact: true }),
    ).toBeVisible();

    const footprint = await readSourcingStrategyFootprint(saved.strategyId);
    expect(footprint.latestApprovedVersionId).toBe(saved.versionId);
    expect(await countSourcingRuns(fixture.roleId)).toBe(1);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      costCapMicroUsd: "2500000",
      requestedMatchCount: 50,
      source: "exa_search",
      status: "queued",
      strategyVersionId: saved.versionId,
    });
    await attachScreenshot(
      page,
      testInfo,
      "sourcing-proposal-approved-desktop",
    );

    // Durable: a reload reads the same card and the same search.
    await page.reload();
    await sourcingWorkspace(page);
    await expect(
      proposalCards(page).getByText(proposal.approved, { exact: true }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByText(runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();
    expect(await countSourcingRuns(fixture.roleId)).toBe(1);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-proposal-approved-axe",
      page,
      testInfo,
    });
  });

  test.describe("a draft Role", () => {
    test.use({ timezoneId: "America/Chicago" });

    test("is approved and activated with the time zone its Member reviews, and the search starts", async ({
      page,
      syntheticSession,
    }, testInfo) => {
      const fixture = await createSourcingFixture(
        syntheticSession.ids.memberId,
      );
      await makeZonelessDraftRole(fixture.roleId);
      await seedSourcingProposal(fixture, { additions, promptText });
      await page.goto(`/roles/${fixture.roleId}/sourcing`);
      await sourcingWorkspace(page);

      const field = page.getByRole("combobox", {
        name: sourcing.activation.timeZoneField.label,
      });
      await expect(field).toHaveValue("America/Chicago");
      await expect(
        proposalCards(page).getByText(proposal.activationNote, { exact: true }),
      ).toBeVisible();

      // Approve waits for a zone: with none chosen, it cannot be pressed.
      await page
        .getByRole("button", { name: sourcing.activation.timeZoneField.clear })
        .click();
      await expect(field).toHaveValue("");
      await expect(approveButton(page)).toBeDisabled();
      await expect(
        proposalCards(page).getByText(proposal.timeZoneRequired, {
          exact: true,
        }),
      ).toBeVisible();

      await page
        .getByRole("button", {
          name: sourcing.activation.timeZoneField.trigger,
        })
        .click();
      await field.fill("Tokyo");
      await page.getByRole("option", { name: "Asia/Tokyo" }).click();
      await expect(field).toHaveValue("Asia/Tokyo");
      await expect(approveButton(page)).toBeEnabled();
      await expectNoAccessibilityViolations({
        attachmentName: "sourcing-proposal-draft-role-axe",
        page,
        testInfo,
      });
      await attachScreenshot(page, testInfo, "sourcing-proposal-draft-role");

      expect(await readRoleActivationFootprint(fixture.roleId)).toMatchObject({
        activationAudits: 0,
        runCount: 0,
        status: "draft",
      });
      await submitAction(page, approveButton(page));

      await expect(
        page.getByText(role.header.status.active, { exact: true }),
      ).toBeVisible();
      await expect(
        proposalCards(page).getByText(proposal.approved, { exact: true }),
      ).toBeVisible();
      // Active, the card has no zone left to ask for.
      await expect(field).toHaveCount(0);
      expect(await readRoleTimeZone(fixture.roleId)).toBe("Asia/Tokyo");
      expect(await readRoleActivationFootprint(fixture.roleId)).toMatchObject({
        activationAudits: 1,
        runCount: 1,
        status: "active",
      });
      expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
        source: "exa_search",
        status: "queued",
      });
    });
  });

  test("is refused when the Role Brain is no longer approved, and starts nothing", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const saved = await seedSourcingProposal(fixture, {
      additions,
      promptText,
    });
    await withdrawRoleBrainApproval(fixture.roleId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await submitAction(page, approveButton(page));

    const alert = proposalCards(page).getByRole("alert");
    await expect(alert).toHaveText(proposal.errors.roleBrainNotApproved);
    // The card is as it was, and nothing was approved or started.
    await expect(approveButton(page)).toBeEnabled();
    await expect(
      proposalCards(page).getByText(proposal.approved, { exact: true }),
    ).toHaveCount(0);
    expect(
      (await readSourcingStrategyFootprint(saved.strategyId))
        .latestApprovedVersionId,
    ).toBeNull();
    expect(await countSourcingRuns(fixture.roleId)).toBe(0);
  });

  test("Request changes sends the words, closes the composer, and the old card reads Replaced once the new one arrives", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingProposal(fixture, { additions, promptText });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    const change = "Only people who have sold to insurance companies";

    await requestChangesButton(page).click();
    await expect(requestChangesField(page)).toBeFocused();
    await attachScreenshot(page, testInfo, "sourcing-proposal-request-changes");
    await requestChangesField(page).fill(change);
    const sent = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await page
      .getByRole("button", { name: sourcing.components.requestChanges.update })
      .click();

    await expect(
      transcript(page).getByText(change, { exact: true }),
    ).toBeVisible();
    await expect(composer(page)).toBeDisabled();
    expect((await sent).ok()).toBe(true);
    // The input is gone and the old card is still the one it was.
    await expect(requestChangesField(page)).toHaveCount(0);
    await expect(
      transcript(page).getByText(proposal.superseded, { exact: true }),
    ).toHaveCount(0);

    // The agent answers with a new proposal, and the old card is replaced.
    const { jobId } = await readNewestSourcingChatTurnJob(fixture.roleId);
    const newPrompt = `${promptText} ${change}.`;
    await completeSourcingProposalTurnV6(jobId, {
      additions: rangesOf(newPrompt, [`${change}.`]),
      promptText: newPrompt,
      spec: narrowedSpec,
    });
    await expect(
      transcript(page).getByText(proposal.superseded, { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(proposalCards(page)).toHaveCount(2);
    const [older] = await proposalCards(page).all();
    await expect(older!.getByRole("button")).toHaveCount(0);
    // The newest card is the second proposal, and its buttons say so.
    await expect(approveButton(page, 2)).toBeEnabled();
    await expect(composer(page)).toBeEnabled();
  });

  test("a card whose version is older than the chat's has both buttons disabled, with the reason", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const saved = await seedSourcingProposal(fixture, {
      additions,
      promptText,
    });
    await appendConcurrentStrategyVersion(
      fixture.roleId,
      fixture.memberId,
      narrowedSpec,
      "Search plan",
      "No ranking criteria yet.",
      "Narrowed in another tab",
      saved.strategyId,
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const card = proposalCards(page);
    await expect(card.getByText(proposal.stale)).toBeVisible();
    await expect(approveButton(page)).toBeDisabled();
    await expect(requestChangesButton(page)).toBeDisabled();
    await expect(card.getByText(proposal.note, { exact: true })).toHaveCount(0);
    expect(await countSourcingRuns(fixture.roleId)).toBe(0);
  });

  test("is operable by keyboard: Approve, Request changes, the field and Update in order, and Escape returns", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingProposal(fixture, { additions, promptText });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await approveButton(page).focus();
    await page.keyboard.press("Tab");
    await expect(requestChangesButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(requestChangesField(page)).toBeFocused();
    await page.keyboard.type("Only New York");
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", {
        name: sourcing.components.requestChanges.update,
      }),
    ).toBeFocused();

    await requestChangesField(page).focus();
    await page.keyboard.press("Escape");
    await expect(requestChangesField(page)).toHaveCount(0);
    await expect(requestChangesButton(page)).toBeFocused();
    await expect(approveButton(page)).toBeVisible();
    // Nothing was sent by cancelling.
    await expect(
      transcript(page).getByText("Only New York", { exact: true }),
    ).toHaveCount(0);
  });
});

test.describe("the Sourcing tab's proposal card at phone width", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("stacks full-width buttons of at least 44 pixels without horizontal overflow, and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingProposal(fixture, { additions, promptText });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const approve = await approveButton(page).boundingBox();
    const request = await requestChangesButton(page).boundingBox();
    expect(approve!.height).toBeGreaterThanOrEqual(44);
    expect(request!.height).toBeGreaterThanOrEqual(44);
    // Stacked: one above the other, and the same width.
    expect(request!.y).toBeGreaterThan(approve!.y + approve!.height - 1);
    expect(Math.abs(request!.width - approve!.width)).toBeLessThanOrEqual(1);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-proposal-phone-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-proposal-card-phone");

    await requestChangesButton(page).click();
    await expect(requestChangesField(page)).toBeFocused();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-proposal-phone-request-changes-axe",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's proposal card in dark mode", () => {
  test.use({ colorScheme: "dark", viewport: { height: 844, width: 390 } });

  test("renders pending and approved cards without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingProposal(fixture, { additions, promptText });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-proposal-dark-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-proposal-dark-pending");

    await submitAction(page, approveButton(page));
    await expect(
      proposalCards(page).getByText(proposal.approved, { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-proposal-dark-approved-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-proposal-dark-approved");
  });
});
