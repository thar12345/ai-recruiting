import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { expectViewedChat } from "./sourcing-chat-locators";
import { sourcingWorkspace } from "./sourcing-review-locators";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  completeClaimedSourcingChatTurn,
  createSourcingFixture,
  deadLetterSourcingChatTurn,
  failSourcingChatTurn,
  markSourcingChatTurnExploring,
  markSourcingChatTurnFindingCompanies,
  markSourcingChatTurnLookingUp,
  markSourcingChatTurnPreviewing,
  readNewestSourcingChatTurnJob,
  readSourcingChatTurnKinds,
  readSourcingStrategyFootprint,
  readSourcingThreads,
  seedSourcingChatTurn,
  settleSourcingChatTurn,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

const cannedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/** S4 (PRO-304). One bundled clarifying question, its default preselected. */
const teamSizeQuestion = Object.freeze({
  defaultOptionId: "5-plus",
  id: "team-size",
  options: Object.freeze([
    Object.freeze({ id: "1-to-4", label: "1-4 people" }),
    Object.freeze({ id: "5-plus", label: "5+ people" }),
  ]),
  prompt: "How big is the hiring team?",
});

/**
 * S4 (PRO-304). The checklist version an answering turn settles into: a
 * `origin: "chosen"` pool chip (what the Member's answer picked) plus a
 * `deriveSafeNarrowing`-shaped derived chip, so the answered turn's own
 * settled version proves both badges render from a real request/settle
 * round trip rather than a hand-rendered fixture.
 */
const answeredChecklistSpec = Object.freeze({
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
      values: Object.freeze(["Founding Account Executive"]),
    }),
    Object.freeze({
      companyIds: null,
      derived: Object.freeze({
        fromRequirementIds: Object.freeze(["recent-promotion"]),
      }),
      field: "current_role_tenure_months",
      max: 60,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: null,
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "recent-promotion",
      label: "Promoted into current role within the last 4 years",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: null,
        max: 48,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze(["5+ people"]),
  }),
});

/** S4 (PRO-304). One `estimate_checklist` sample: "~18,500 in pool · 24% of
 * a 100-person sample pass · about 13 credits for 50 matches", the ticket's
 * own acceptance numbers. */
const sfEstimate = Object.freeze({
  companyCreditsMilli: 0,
  companyFacts: Object.freeze({
    cached: 0,
    fetched: 0,
    needed: 0,
    unfetched: 0,
  }),
  matchCount: 24,
  nearMissCount: 10,
  peopleCreditsMilli: 3_000,
  projection: Object.freeze({
    creditsMilli: 13_000,
    exceedsPageCap: false,
    pages: 3,
    requestedMatchCount: 50,
  }),
  requirementPassCounts: Object.freeze([]),
  sampleSize: 100,
  scannedCount: 100,
  totalCount: 18_500,
  totalCountRelation: null,
});

/**
 * PRO-253 (F3). Chat plumbing with a fake agent, driven against the
 * production Playwright lane: `next start` with no worker running, so a sent
 * message is asserted immediately and any answer is produced by settling the
 * seeded turn directly through the real worker-only doors.
 */
test.describe("the Sourcing tab's chat", () => {
  test("shows the Member's message and a thinking bubble immediately, and persists a pending turn", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const input = page.getByLabel(sourcing.chat.inputLabel, { exact: true });
    await input.fill("Find founding account executives who worked at Ramp");
    // The Member bubble is optimistic, so it is visible before the request
    // door has answered. Reloading before that answer aborts the Server
    // Action mid-flight and renders the page from a read that predates the
    // commit, so the durability check below waits for the action's own
    // response first.
    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await page
      .getByRole("button", { name: sourcing.chat.send, exact: true })
      .click();

    // The first message also names the chat's tab, so look in the transcript.
    await expect(
      page
        .getByRole("log", { name: sourcing.chat.transcriptLabel })
        .getByText("Find founding account executives who worked at Ramp", {
          exact: true,
        }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    await expect(input).toBeDisabled();

    // The turn is durable: once the request door has answered, reloading
    // still shows the Member's message and the thinking bubble.
    expect((await actionResponse).ok()).toBe(true);
    await page.reload();
    // The first message also names the chat's tab, so look in the transcript.
    await expect(
      page
        .getByRole("log", { name: sourcing.chat.transcriptLabel })
        .getByText("Find founding account executives who worked at Ramp", {
          exact: true,
        }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.chat.thinking.queued, { exact: true }),
    ).toBeVisible();
  });

  test("settling a pending turn brings the reply and new chips through the poll, without a reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(sourcing.chat.thinking.queued, {
        exact: true,
      }),
    ).toBeVisible();

    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I added a title filter for founding account executives.",
    );

    // The chat polls every two seconds while a turn is active; advance past
    // one tick and the reply and the chip should appear with no reload.
    await page.clock.runFor(2_100);
    await expect(
      page.getByText(
        "I added a title filter for founding account executives.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "I added a title filter for founding account executives.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();
  });

  test("F8 (PRO-258): a looking_up turn shows its detail, then settles through the poll", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives who worked at Ramp",
    );
    const claim = await markSourcingChatTurnLookingUp(turn.jobId, "Ramp");

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.thinking.lookingUp.replace("{names}", "Ramp"),
        { exact: true },
      ),
    ).toBeVisible();

    await completeClaimedSourcingChatTurn(
      turn.jobId,
      claim,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I set up a search for people who worked at Ramp.",
    );
    await page.clock.runFor(2_100);
    await expect(
      page.getByText("I set up a search for people who worked at Ramp.", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("F9 (PRO-259): a previewing_people turn shows its label, then settles with a sample list that survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    const claim = await markSourcingChatTurnPreviewing(turn.jobId);

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.thinking.previewingPeople,
        {
          exact: true,
        },
      ),
    ).toBeVisible();

    const preview = Object.freeze({
      matchCount: 1_240,
      matchCountRelation: null,
      samples: Object.freeze([
        Object.freeze({
          currentCompanyName: "Fake Fintech Co",
          currentTitle: "Founding Account Executive",
          fullName: "Fake Preview Person",
          linkedinUrl: "https://www.linkedin.com/in/fake-preview-person",
        }),
      ]),
    });
    await completeClaimedSourcingChatTurn(
      turn.jobId,
      claim,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I set up a search for founding account executives.",
      [],
      preview,
    );
    await page.clock.runFor(2_100);
    await expect(
      page.getByText(
        sourcing.chat.preview.matchCount.replace("{count}", "1240"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();
    const linkedinLink = page.getByRole("link", {
      name: sourcing.chat.preview.linkedinLink.replace(
        "{name}",
        "Fake Preview Person",
      ),
    });
    await expect(linkedinLink).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.preview.matchCount.replace("{count}", "1240"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();
  });

  test("F10 (PRO-260): an exploring_values turn shows its label, then settles through the poll", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding AEs",
    );
    const claim = await markSourcingChatTurnExploring(turn.jobId);

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.thinking.exploringValues,
        {
          exact: true,
        },
      ),
    ).toBeVisible();

    await completeClaimedSourcingChatTurn(
      turn.jobId,
      claim,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I searched for these exact titles: Founding Account Executive.",
    );
    await page.clock.runFor(2_100);
    await expect(
      page.getByText(
        "I searched for these exact titles: Founding Account Executive.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("F11 (PRO-261): a finding_companies turn shows its label, then settles with several removable company chips", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find engineers from high-growth startups",
    );
    const claim = await markSourcingChatTurnFindingCompanies(turn.jobId);

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.thinking.findingCompanies,
        {
          exact: true,
        },
      ),
    ).toBeVisible();

    const foundCompaniesSpec = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([900_202, 900_203]),
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Fake Fast Co", "Fake Steady Co"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    await completeClaimedSourcingChatTurn(
      turn.jobId,
      claim,
      foundCompaniesSpec,
      "Past company includes Fake Fast Co, Fake Steady Co",
      "No ranking criteria yet.",
      "I found companies with at least 100% headcount growth: Fake Fast Co, Fake Steady Co.",
    );
    await page.clock.runFor(2_100);
    await expect(
      page.getByText(
        "I found companies with at least 100% headcount growth: Fake Fast Co, Fake Steady Co.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText("Fake Fast Co", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Fake Steady Co", { exact: true }),
    ).toBeVisible();

    // One chip removed leaves the rest.
    await page.getByRole("button", { name: "Remove Fake Fast Co" }).click();
    await expect(
      page.getByText("Fake Fast Co", { exact: true }),
    ).not.toBeVisible();
    await expect(
      page.getByText("Fake Steady Co", { exact: true }),
    ).toBeVisible();
  });

  test("F12 (PRO-262): a settled web_search turn shows its consulted sources and a resolved company chip that survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find engineers at YC W21 companies",
    );

    const webSearchSpec = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([900_401]),
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Fake Mercury Co"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const webSources = Object.freeze([
      Object.freeze({
        title: "YC W21 batch",
        url: "https://www.ycombinator.com/companies?batch=W21",
      }),
      Object.freeze({ title: null, url: "https://example.com/w21-recap" }),
    ]);

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await settleSourcingChatTurn(
      turn.jobId,
      webSearchSpec,
      "Past company includes Fake Mercury Co",
      "No ranking criteria yet.",
      "I searched the web for the YC W21 batch and resolved Fake Mercury Co.",
      [],
      null,
      webSources,
    );
    await page.clock.runFor(2_100);

    await expect(
      page.getByText(
        "I searched the web for the YC W21 batch and resolved Fake Mercury Co.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.chat.webSources.label, { exact: true }),
    ).toBeVisible();
    const titledSourceLink = page.getByRole("link", {
      name: sourcing.chat.webSources.linkLabel.replace(
        "{title}",
        "YC W21 batch",
      ),
    });
    await expect(titledSourceLink).toBeVisible();
    await expect(titledSourceLink).toHaveAttribute(
      "href",
      "https://www.ycombinator.com/companies?batch=W21",
    );
    await expect(
      page.getByRole("link", {
        name: sourcing.chat.webSources.linkLabel.replace(
          "{title}",
          "example.com",
        ),
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Fake Mercury Co", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(
        sourcing.chat.webSources.label,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(titledSourceLink).toBeVisible();
    await expect(
      page.getByText("Fake Mercury Co", { exact: true }),
    ).toBeVisible();
  });

  test("F9 (PRO-259): a turn with no kept preview shows no sample list", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I set up a search for founding account executives.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "I set up a search for founding account executives.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    await expect(page.getByText(sourcing.chat.preview.label)).not.toBeVisible();
  });

  test("stops polling once the turn reaches a terminal state", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    // A production Link can prefetch this same pathname at any moment, which is
    // not the poll this test counts, so the shared oracle classifies each RSC
    // request instead of counting every one of them.
    let refreshes = 0;
    let statusRequests = 0;
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname ===
        `/api/roles/${fixture.roleId}/sourcing/status`
      ) {
        statusRequests += 1;
      }
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/sourcing`,
      );
      if (described?.kind === "refresh") {
        refreshes += 1;
      }
    });

    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I added a title filter for founding account executives.",
    );
    await page.clock.runFor(2_100);
    await expect(
      page.getByText(
        "I added a title filter for founding account executives.",
        { exact: true },
      ),
    ).toBeVisible();

    const refreshesAtSettlement = refreshes;
    const statusRequestsAtSettlement = statusRequests;
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(refreshesAtSettlement);
    expect(statusRequests).toBe(statusRequestsAtSettlement);
  });

  test("shows the agent's stated assumptions after settling, and after a reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "senior engineers in NY",
    );

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I set up a search for senior engineers in New York.",
      ['Read "senior" as the Senior seniority level.'],
    );

    await page.clock.runFor(2_100);
    const assumptionText = page.getByText(
      'Read "senior" as the Senior seniority level.',
      { exact: true },
    );
    const toggle = page.getByRole("button", {
      name: "1 assumption",
      exact: true,
    });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(assumptionText).toBeHidden();

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(assumptionText).toBeVisible();

    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(assumptionText).toBeHidden();

    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(assumptionText).toBeVisible();
  });

  test("a question-only turn leaves the existing chips untouched", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const firstTurn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      firstTurn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I set up a search for founding account executives.",
    );

    const questionTurn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find people",
    );

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText("Founding Account Executive", {
        exact: true,
      }),
    ).toBeVisible();

    await settleSourcingChatTurn(
      questionTurn.jobId,
      null,
      null,
      null,
      "Should this include contractors, or full-time only?",
      ["The request did not say whether contractors count."],
    );
    await page.clock.runFor(2_100);

    await expect(
      page.getByText("Should this include contractors, or full-time only?", {
        exact: true,
      }),
    ).toBeVisible();
    // The chip from the first turn is still the only one: a clarifying
    // question changes nothing about the stored strategy. An exact match
    // scopes this to the chip term itself, since a loose substring match
    // also catches the member's message and the agent's earlier reply.
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();
    expect(
      await page
        .getByText("Founding Account Executive", { exact: true })
        .count(),
    ).toBe(1);
  });

  test("answering a bundled question with the keyboard posts a turn whose settled version shows the chosen origin and Safe narrowing (S4, PRO-304)", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      turn.jobId,
      null,
      null,
      null,
      "Quick question before I search.",
      [],
      null,
      [],
      [teamSizeQuestion],
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Quick question before I search.",
        { exact: true },
      ),
    ).toBeVisible();

    const defaultOption = page.getByRole("radio", { name: "5+ people" });
    const otherOption = page.getByRole("radio", { name: "1-4 people" });
    await expect(defaultOption).toBeChecked();

    // Keyboard-operable: focus the checked option, move to the other one
    // with the arrow key (the native radio-group behaviour, which also
    // selects it), then submit with the keyboard rather than a click.
    await defaultOption.focus();
    await page.keyboard.press("ArrowDown");
    await expect(otherOption).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: sourcing.chat.questions.submit }),
    ).toBeFocused();
    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await page.keyboard.press("Enter");
    expect((await actionResponse).ok()).toBe(true);

    const answeringJob = await readNewestSourcingChatTurnJob(fixture.roleId);
    expect(answeringJob.jobId).not.toBe(turn.jobId);
    await settleSourcingChatTurn(
      answeringJob.jobId,
      answeredChecklistSpec,
      "Current title includes Founding Account Executive; current role tenure at most 60 months",
      "Requirements: promoted into current role within the last 4 years",
      "Great, searching for founding account executives promoted recently.",
    );

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText("You answered: 1-4 people", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(
      page.getByText(sourcing.checklist.origin.chosen, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.checklist.origin.safeNarrowing, {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("shows the estimate line from a kept estimate_checklist sample (S4, PRO-304)", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives at high-growth startups",
    );
    await settleSourcingChatTurn(
      turn.jobId,
      answeredChecklistSpec,
      "Current title includes Founding Account Executive; current role tenure at most 60 months",
      "Requirements: promoted into current role within the last 4 years",
      "Here's what I found before running a full search.",
      [],
      null,
      [],
      null,
      sfEstimate,
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "~18,500 in pool · 24% of a 100-person sample pass · about 13 credits for 50 matches",
        { exact: true },
      ),
    ).toBeVisible();
  });
});

/**
 * The six named failures share one fixture path -- fail the same seeded turn
 * through the worker-only `fail_sourcing_chat_turn` door -- so they are
 * exercised as one parameterised test against a single running server rather
 * than the placeholder loop above.
 */
test.describe("the Sourcing tab's chat failure states", () => {
  test("names each of the six failure codes with a Resend control", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);

    const errorCodes = [
      [
        "configuration_unavailable",
        sourcing.chat.errors.configurationUnavailable,
      ],
      [
        "provider_credits_exhausted",
        sourcing.chat.errors.providerCreditsExhausted,
      ],
      ["provider_refused", sourcing.chat.errors.providerRefused],
      ["provider_timeout", sourcing.chat.errors.providerTimeout],
      ["sourcing_chat_output_invalid", sourcing.chat.errors.outputInvalid],
      [
        "workflow_retries_exhausted",
        sourcing.chat.errors.workflowRetriesExhausted,
      ],
    ] as const;

    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    for (const [errorCode, expectedText] of errorCodes) {
      const turn = await seedSourcingChatTurn(
        fixture.roleId,
        fixture.companyId,
        fixture.memberId,
        `Message for ${errorCode}`,
      );
      if (errorCode === "workflow_retries_exhausted") {
        await deadLetterSourcingChatTurn(turn.jobId);
      } else {
        await failSourcingChatTurn(turn.jobId, errorCode);
      }
      await page.reload();
      const turnItem = page
        .getByRole("listitem")
        .filter({ hasText: expectedText });
      await expect(turnItem).toBeVisible();
      await expect(
        turnItem.getByRole("button", {
          name: sourcing.chat.resend,
          exact: true,
        }),
      ).toBeVisible();
    }
  });
});

/**
 * PRO-454. A Member stops a message before the agent finishes it. Stopping is
 * as if the message was never sent: no filters, nothing in the conversation,
 * the words back in the composer and the chat unnamed again.
 */
test.describe("stopping a chat message", () => {
  const message = "Find founding account executives who worked at Ramp";

  async function sendAndWaitForStop(page: Page, roleId: string) {
    const input = page.getByLabel(sourcing.chat.inputLabel, { exact: true });
    await input.fill(message);
    const sendResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(`/roles/${roleId}/sourcing`),
    );
    await page
      .getByRole("button", { name: sourcing.chat.send, exact: true })
      .click();
    expect((await sendResponse).ok()).toBe(true);
    return input;
  }

  test("returns the words to the composer and leaves nothing behind", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const input = await sendAndWaitForStop(page, fixture.roleId);

    const stop = page.getByRole("button", {
      name: sourcing.chat.stop,
      exact: true,
    });
    await expect(stop).toBeEnabled();
    await expect(
      page.getByRole("button", { name: sourcing.chat.send, exact: true }),
    ).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-stop-axe-results",
      page,
      testInfo,
    });

    const stopResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await stop.click();
    expect((await stopResponse).ok()).toBe(true);

    await expect(input).toBeEnabled();
    await expect(input).toHaveValue(message);
    await expect(input).toBeFocused();
    const transcript = page.getByRole("log", {
      name: sourcing.chat.transcriptLabel,
    });
    await expect(transcript.getByText(message, { exact: true })).toHaveCount(0);
    await expect(
      page.getByText(sourcing.chat.thinking.queued, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: sourcing.chat.send, exact: true }),
    ).toBeEnabled();
    await expectViewedChat(page, sourcing.threads.untitled);

    const turns = await readSourcingChatTurnKinds(fixture.roleId);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      kind: "message",
      resultVersionId: null,
      status: "cancelled",
    });
    const [thread] = await readSourcingThreads(fixture.roleId);
    expect(thread?.title).toBeNull();
    const footprint = await readSourcingStrategyFootprint(thread!.id);
    expect(footprint.versionCount).toBe(0);
    expect(footprint.currentVersionId).toBeNull();

    // The slot is free: the same words can be sent again straight away.
    await page.reload();
    await expect(
      page.getByLabel(sourcing.chat.inputLabel, { exact: true }),
    ).toBeEnabled();
    await expect(transcript.getByText(message, { exact: true })).toHaveCount(0);
    await sendAndWaitForStop(page, fixture.roleId);
    await expect(
      page.getByRole("button", { name: sourcing.chat.stop, exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByText(sourcing.chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (turn) => turn.status,
      ),
    ).toEqual(["cancelled", "pending"]);
  });

  test("says the agent had already answered when its answer wins the race", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      message,
    );
    const reply = "I added a title filter for founding account executives.";

    // Freeze the poller so the page still shows Stop when the answer lands.
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const stop = page.getByRole("button", {
      name: sourcing.chat.stop,
      exact: true,
    });
    await expect(stop).toBeEnabled();

    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      reply,
    );
    await stop.click();

    await expect(
      page.getByText(sourcing.chat.stopError.alreadyFinished, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(reply, { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.chat.stop, exact: true }),
    ).toHaveCount(0);
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (stored) => stored.status,
      ),
    ).toEqual(["succeeded"]);
  });
});

test.describe("stopping a chat message at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps Stop inside the composer without horizontal overflow", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const stop = page.getByRole("button", {
      name: sourcing.chat.stop,
      exact: true,
    });
    await stop.scrollIntoViewIfNeeded();
    await expect(stop).toBeInViewport();
    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-stop-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's chat at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("renders without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("heading", { name: sourcing.chat.title, exact: true }),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's chat at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("passes an accessibility scan with a seeded transcript", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    // F9 (PRO-259): settle with a kept preview so the sample list's own
    // headings, list and link semantics are part of this accessibility scan.
    await settleSourcingChatTurn(
      turn.jobId,
      cannedSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I added a title filter for founding account executives.",
      ['Read "founding" as an early-hire signal.'],
      {
        matchCount: 1_240,
        matchCountRelation: null,
        samples: [
          {
            currentCompanyName: "Fake Fintech Co",
            currentTitle: "Founding Account Executive",
            fullName: "Fake Preview Person",
            linkedinUrl: "https://www.linkedin.com/in/fake-preview-person",
          },
        ],
      },
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "I added a title filter for founding account executives.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.chat.contextCaption, { exact: true }),
    ).toBeVisible();
    // The scan covers the assumptions list too, so open its disclosure first.
    const assumptionsToggle = page.getByRole("button", {
      name: "1 assumption",
      exact: true,
    });
    await assumptionsToggle.click();
    await expect(assumptionsToggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByText('Read "founding" as an early-hire signal.', {
        exact: true,
      }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-desktop-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's bundled question at phone width (S4, PRO-304)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("renders the preselected radio group without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      turn.jobId,
      null,
      null,
      null,
      "Quick question before I search.",
      [],
      null,
      [],
      [teamSizeQuestion],
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(page.getByRole("radio", { name: "5+ people" })).toBeChecked();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-question-bundle-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's bundled question in dark mode (S4, PRO-304)", () => {
  test("renders the preselected radio group without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      turn.jobId,
      null,
      null,
      null,
      "Quick question before I search.",
      [],
      null,
      [],
      [teamSizeQuestion],
    );

    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(page.getByRole("radio", { name: "5+ people" })).toBeChecked();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-question-bundle-dark-mode-axe-results",
      page,
      testInfo,
    });
  });
});
