import { randomUUID } from "node:crypto";

import { expect } from "@playwright/test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { insertCompanyBrainFixtureVersion } from "./company-brain-fixture";
import { settleActivationJourneyJob } from "./sourcing-activation-worker-bridge";
import {
  composer,
  hasHorizontalOverflow,
  sendButton,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  approveButton,
  attachScreenshot,
  proposalCards,
  runProgress,
  submitAction,
} from "./sourcing-component-locators";
import { approvalTags, approveCandidate } from "./candidate-decision";
import { expectHydrated } from "./hydration";
import {
  exaCardRows,
  readRunRequirementId,
  settleExaScanRun,
} from "./sourcing-cards-fixture";
import {
  approvedText,
  candidateCard,
  cardsRegion,
  matchesHeading,
} from "./sourcing-cards-locators";
import {
  countSourcingRuns,
  readCandidateApprovalFootprint,
  readCandidateDecisionContexts,
  readNewestSourcingRunFacts,
  readRoleActivationFootprint,
  readRoleTimeZone,
  seedSourcingSystemTurn,
} from "./sourcing-fixture";

const roles = englishMessages.Product.Roles;
const role = englishMessages.Product.Role;
const sourcing = role.sourcing;
const proposal = sourcing.components.proposal;
const runStatus = sourcing.components.runStatus;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

async function createSyntheticCompany(memberId: string) {
  const id = randomUUID();
  const suffix = id.slice(0, 8);
  const company = {
    id,
    name: `Activation Journey ${suffix}`,
    slug: `activation-journey-${suffix}`,
  };
  const owner = new Client({
    application_name: "provena_e2e_activation_journey_prerequisite",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'active', 'America/Toronto', $4::uuid)`,
      [company.id, company.name, company.slug, memberId],
    );
    const brainId = randomUUID();
    await owner.query(
      `insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)`,
      [brainId, company.id],
    );
    await insertCompanyBrainFixtureVersion(owner, {
      brainId,
      memberId,
      state: "nine",
    });
    await owner.query("commit");
    return company;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await owner.end().catch(() => undefined);
  }
}

test.describe("a created Draft", () => {
  test("a created Draft crosses Brain, proposal approval with time zone, search and saved candidate review", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const company = await createSyntheticCompany(syntheticSession.ids.memberId);
    const title = `Synthetic Engineer ${randomUUID().slice(0, 8)}`;

    await page.goto("/roles");
    // The trigger is server-rendered; until it hydrates the click opens nothing.
    const createTrigger = page.getByRole("button", {
      name: roles.create.trigger,
    });
    await expectHydrated(createTrigger);
    await createTrigger.click();
    const create = page.getByRole("dialog", { name: roles.create.title });
    await create
      .getByRole("button", { name: roles.create.company.triggerLabel })
      .click();
    await create.getByLabel(roles.create.company.label).fill(company.name);
    const companyOption = page
      .getByRole("option")
      .filter({ hasText: company.name });
    await expect(companyOption).toHaveCount(1);
    await companyOption.click();
    await create.getByLabel(roles.create.roleTitle.label).fill(title);
    await Promise.all([
      page.waitForURL(/\/roles\/[0-9a-f-]+$/u),
      create.getByRole("button", { name: roles.create.submit }).click(),
    ]);
    const roleId = new URL(page.url()).pathname.split("/").at(-1);
    if (!roleId || !uuid.test(roleId))
      throw new Error("Create Role did not return a Role ID");
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();
    expect(await readRoleActivationFootprint(roleId)).toMatchObject({
      activationAudits: 0,
      runCount: 0,
      searchJobs: 0,
      status: "draft",
    });

    const transcriptCard = page
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.transcript.liveDescription });
    await transcriptCard
      .getByLabel(role.overview.transcript.pasteLabel)
      .fill(
        "Manager: TypeScript is required for this synthetic engineering role.",
      );
    await submitAction(
      page,
      transcriptCard.getByRole("button", {
        name: role.overview.transcript.savePaste,
      }),
    );
    const brain = page
      .locator('[data-slot="card"]')
      .filter({ hasText: role.overview.brain.title });
    await submitAction(
      page,
      brain.getByRole("button", {
        name: role.overview.brain.generation.extract,
      }),
    );
    await expect(
      brain.getByText(role.overview.brain.generation.processingTitle),
    ).toBeVisible();
    expect((await settleActivationJourneyJob("brain", roleId)).portCalls).toBe(
      1,
    );
    await page.reload();
    await expect(brain.getByText("Draft (v1)")).toBeVisible();
    const approveBrain = brain.getByRole("button", {
      name: role.overview.brain.approve,
    });
    await expectHydrated(approveBrain);
    await approveBrain.click();
    const brainApproval = page.getByRole("dialog", {
      name: role.overview.brain.approvalDialog.title,
    });
    await submitAction(
      page,
      brainApproval.getByRole("button", {
        name: role.overview.brain.approvalDialog.confirm,
      }),
    );
    await expect(brain.getByText("Approved (v1)")).toBeVisible();

    await page.getByRole("link", { name: role.header.tabs.sourcing }).click();
    await expect(page).toHaveURL(`/roles/${roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expect(
      page.getByText(role.header.status.draft, { exact: true }),
    ).toBeVisible();

    await composer(page).fill(
      "Find synthetic engineers with TypeScript experience",
    );
    await submitAction(page, sendButton(page));
    expect((await settleActivationJourneyJob("chat", roleId)).portCalls).toBe(
      1,
    );
    await page.reload();
    await sourcingWorkspace(page);
    const card = proposalCards(page);
    await expect(card).toContainText("Engineers.");

    // A draft Role asks for its time zone on the card, and Approve is what
    // activates it: nothing is activated or searched before that.
    const zone = page.getByRole("combobox", {
      name: sourcing.activation.timeZoneField.label,
    });
    // The Role stores no zone of its own, so the Company's is suggested.
    await expect(zone).toHaveValue("America/Toronto");
    await expect(approveButton(page)).toBeEnabled();
    expect(await readRoleActivationFootprint(roleId)).toMatchObject({
      activationAudits: 0,
      runCount: 0,
      status: "draft",
    });
    await attachScreenshot(page, testInfo, "synthetic-sourcing-draft-proposal");

    await expectHydrated(approveButton(page));
    await submitAction(page, approveButton(page));

    await expect(
      page.getByText(role.header.status.active, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(proposal.approved, { exact: true }),
    ).toBeVisible();
    await expect(zone).toHaveCount(0);
    await expect(
      runProgress(page).getByText(runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();
    expect(await readRoleTimeZone(roleId)).toBe("America/Toronto");
    expect(await readRoleActivationFootprint(roleId)).toEqual({
      activationAudits: 1,
      runCount: 1,
      searchJobs: 1,
      status: "active",
    });
    expect(await countSourcingRuns(roleId)).toBe(1);
    expect(await readNewestSourcingRunFacts(roleId)).toMatchObject({
      costCapMicroUsd: "2500000",
      source: "exa_search",
      status: "queued",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "created-role-approval-desktop-axe",
      page,
      testInfo,
    });
    await attachScreenshot(
      page,
      testInfo,
      "synthetic-sourcing-approved-desktop",
    );

    await page.setViewportSize({ width: 320, height: 800 });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "created-role-approval-narrow-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "synthetic-sourcing-approved-320");

    // Durable: a reload shows the same card and the same search.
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

    // The search finishes: the worker's settlement is written through its own
    // doors, and the page brings the candidates in through the poll.
    await page.setViewportSize({ width: 1280, height: 800 });
    const search = await readNewestSourcingRunFacts(roleId);
    await settleExaScanRun(
      search.id,
      [
        ...exaCardRows("Journey Match", "match", 2),
        ...exaCardRows("Journey Near", "near_miss", 1),
      ],
      { requirementId: await readRunRequirementId(search.id) },
    );
    await seedSourcingSystemTurn(search.id, [{ code: "done", detailCount: 3 }]);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible({
      timeout: 20_000,
    });
    await attachScreenshot(page, testInfo, "synthetic-sourcing-cards-desktop");

    // Saved candidate review: approve from a card, and the decision is stored
    // where the card sat and survives a reload.
    await approveCandidate(
      page,
      candidateCard(page, "Journey Match 1").getByRole("button", {
        exact: true,
        name: sourcing.results.decision.approve,
      }),
    );
    expect(await readCandidateApprovalFootprint(roleId)).toMatchObject({
      approvalFeedback: 1,
      ready: 1,
      reviewActions: 1,
    });
    expect(await readCandidateDecisionContexts(roleId)).toEqual([
      expect.objectContaining({
        band: "match",
        cardOrdinal: 1,
        schemaVersion: 3,
        view: "chat",
      }),
    ]);
    await page.reload();
    await sourcingWorkspace(page);
    await expect(
      candidateCard(page, "Journey Match 1").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "created-role-cards-desktop-axe",
      page,
      testInfo,
    });
  });
});
