import { expect, type Page } from "@playwright/test";

import { lockedSourcingChatTurnReply } from "@provena/application";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  chatLink,
  chatList,
  composer,
  drawerStrip,
  expectViewedChat,
  hasHorizontalOverflow,
  newPersonaButton,
  sendButton,
  sendMessage,
  sourcingWorkspace,
  stopButton,
  transcript,
} from "./sourcing-chat-locators";
import {
  completeClaimedSourcingChatTurn,
  createSourcingChatThread,
  createSourcingFixture,
  deadLetterSourcingChatTurn,
  failSourcingChatTurn,
  markSourcingChatTurnExploring,
  markSourcingChatTurnFindingCompanies,
  markSourcingChatTurnLookingUp,
  markSourcingChatTurnPreviewing,
  markSourcingChatTurnProgress,
  readNewestSourcingChatTurnJob,
  readSourcingChatTurnKinds,
  readSourcingStrategyFootprint,
  readSourcingThreads,
  seedActiveSourcingRun,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  seedSourcingSystemTurn,
  settleSourcingChatTurn,
  settleSourcingChatTurnV6,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const chat = sourcing.chat;
const components = sourcing.components;

/** A search the previous release saved: any strategy that is not a checklist
 * v2 spec makes its chat read-only. */
const crustEraSpec = Object.freeze({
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

/** One bundled question an older turn asked instead of guessing. */
const teamSizeQuestion = Object.freeze({
  defaultOptionId: "5-plus",
  id: "team-size",
  options: Object.freeze([
    Object.freeze({ id: "1-to-4", label: "1-4 people" }),
    Object.freeze({ id: "5-plus", label: "5+ people" }),
  ]),
  prompt: "How big is the hiring team?",
});

/** The components of an Exa-chat answer: every kind that draws today, and two
 * that draw a neutral line until their own screens land. */
const richComponents = Object.freeze([
  Object.freeze({ kind: "text", paragraphs: ["Three firms fit this brief."] }),
  Object.freeze({
    kind: "fact_list",
    title: "What I read",
    facts: Object.freeze([
      Object.freeze({ label: "City", value: "New York" }),
      Object.freeze({ label: "Experience", value: "1 to 3 years" }),
    ]),
  }),
  Object.freeze({
    kind: "company_list",
    title: "Competitors",
    companies: Object.freeze([
      Object.freeze({
        providerCompanyId: "acme",
        name: "Acme Payments",
        headcount: 240,
        note: "Closest on product",
      }),
    ]),
  }),
  Object.freeze({
    kind: "suggested_actions",
    actions: Object.freeze([
      Object.freeze({
        id: "narrow",
        label: "Narrow to New York",
        message: "Only New York please",
      }),
    ]),
  }),
  Object.freeze({
    kind: "proposal",
    promptText: "Find SDRs in New York.",
    additions: Object.freeze([]),
    assumptions: Object.freeze([]),
  }),
]);

/** Resolves when the request door answers the next message post. */
function nextMessagePost(page: Page, roleId: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith(`/roles/${roleId}/sourcing`),
  );
}

/** Settles the Role's newest queued turn as a plain answer. */
async function answerNewestTurn(roleId: string, reply: string) {
  const { jobId } = await readNewestSourcingChatTurnJob(roleId);
  await settleSourcingChatTurnV6(jobId, { agentReply: reply, components: [] });
}

/**
 * PRO-486. The Sourcing tab is one chat. These stories run on the production
 * lane, where no worker runs: a sent message is asserted immediately and any
 * answer is produced by settling the seeded turn through the real worker-only
 * doors.
 */
test.describe("the Sourcing tab's chat", () => {
  test("sends a message, shows the pending turn and settles the reply", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const message = "Find founding account executives who worked at Ramp";

    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();
    // The composer is server-rendered; until it hydrates, Send has no handler.
    await expectHydrated(composer(page));
    await composer(page).fill(message);
    // The Member's bubble is optimistic, so it is visible before the request
    // door has answered; the durability check below waits for the action's own
    // response first.
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await sendButton(page).click();

    await expect(
      transcript(page).getByText(message, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    await expect(composer(page)).toBeDisabled();
    expect((await answered).ok()).toBe(true);

    // The turn is durable: a reload still shows the message and the status row.
    await page.reload();
    await expect(
      transcript(page).getByText(message, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (turn) => turn.status,
      ),
    ).toEqual(["pending"]);

    // The worker answers; the poll brings the reply in without a reload.
    const { jobId } = await readNewestSourcingChatTurnJob(fixture.roleId);
    await settleSourcingChatTurnV6(jobId, {
      agentReply: "I found three firms that fit.",
      components: [{ kind: "text", paragraphs: ["Start with Acme Payments."] }],
    });
    await expect(
      transcript(page).getByText("I found three firms that fit.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      transcript(page).getByText("Start with Acme Payments.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toHaveCount(0);
    await expect(composer(page)).toBeEnabled();
  });

  test("shows the empty state, sends a suggested prompt and drops the empty state", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();
    const prompts = page.getByRole("list", {
      name: chat.suggestedPrompts.label,
    });
    await expect(prompts.getByRole("button")).toHaveText([
      chat.suggestedPrompts.competitors,
      chat.suggestedPrompts.candidates,
      chat.suggestedPrompts.example,
    ]);
    // The example is detailed and has no age clause.
    expect(chat.suggestedPrompts.example).not.toMatch(/\bage\b/iu);

    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await prompts
      .getByRole("button", { name: chat.suggestedPrompts.candidates })
      .click();

    await expect(
      transcript(page).getByText(chat.suggestedPrompts.candidates, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toHaveCount(0);
    expect((await answered).ok()).toBe(true);
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (turn) => turn.memberMessage,
      ),
    ).toEqual([chat.suggestedPrompts.candidates]);
  });

  test("ignores the parameters the two-step layout used and renders the chat", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(
      `/roles/${fixture.roleId}/sourcing?step=review&run=40000000-0000-4000-8000-000000000001&candidate=50000000-0000-4000-8000-000000000001&resultsBand=near_miss&resultsPage=3&reviewRunsBefore=2`,
    );

    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();
    await expect(composer(page)).toBeEnabled();
    await expect(newPersonaButton(page)).toBeVisible();
  });

  test("renders a settled turn's components, and a suggested action sends its own words", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "Here is what I found.",
      components: richComponents,
      costMicroUsd: 1_250,
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText("Here is what I found.", { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText("Three firms fit this brief.", { exact: true }),
    ).toBeVisible();
    await expect(log.getByText("What I read", { exact: true })).toBeVisible();
    await expect(log.getByText("New York", { exact: true })).toBeVisible();
    const company = log
      .getByRole("list", { name: "Competitors" })
      .getByRole("listitem");
    await expect(company).toContainText("Acme Payments");
    await expect(company).toContainText("240 people");
    await expect(company).toContainText("Closest on product");
    // The proposal is a card of its own: a section headed by its question.
    await expect(
      log.getByRole("region", { name: components.proposal.heading }),
    ).toContainText("Find SDRs in New York.");

    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await log.getByRole("button", { name: "Narrow to New York" }).click();
    expect((await answered).ok()).toBe(true);
    await expect(
      log.getByText("Only New York please", { exact: true }),
    ).toBeVisible();
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (stored) => stored.memberMessage,
      ),
    ).toEqual(["Find me competitors", "Only New York please"]);
  });

  test("renders a stored v6 clarify turn with its questions, and keeps the composer open", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find SDRs near me",
    );
    const questions = [
      {
        allowFreeText: true,
        defaultOptionId: null,
        id: "location-scope",
        options: [
          { id: "metro", label: "The metro area" },
          { id: "city", label: "The city only" },
        ],
        prompt: "Which locations count?",
      },
    ];
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "I need one detail before I search.",
      components: [{ kind: "question_options", questions }],
      questions,
      turnIntent: "clarify",
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText("I need one detail before I search.", { exact: true }),
    ).toBeVisible();
    // The questions are a radio group under their prompt.
    const group = log.getByRole("group", { name: "Which locations count?" });
    await expect(group.getByRole("radio")).toHaveCount(2);
    await expect(composer(page)).toBeEnabled();
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });

  test("keeps an older turn's assumptions and question read-only", async ({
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
      ['Read "founding" as an early-hire signal.'],
      null,
      [],
      [teamSizeQuestion],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText("Quick question before I search.", { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText(teamSizeQuestion.prompt, { exact: true }),
    ).toBeVisible();
    await expect(log.getByText("5+ people", { exact: true })).toBeVisible();
    await expect(log.getByRole("radio")).toHaveCount(0);
    await expect(log.getByRole("button", { name: /^Answer/u })).toHaveCount(0);
    await expect(
      log.getByText(chat.questions.readOnly, { exact: true }),
    ).toBeVisible();
    const toggle = log.getByRole("button", { name: "1 assumption" });
    await toggle.click();
    await expect(
      log.getByText('Read "founding" as an early-hire signal.', {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("keeps an older turn's preview and consulted sources read-only", async ({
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
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
      "I added a title filter.",
      [],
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
      [{ title: "Ramp blog", url: "https://ramp.com/blog" }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText(chat.preview.matchCount.replace("{count}", "1240")),
    ).toBeVisible();
    await expect(
      log.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();
    await expect(log.getByRole("link", { name: /Ramp blog/u })).toHaveAttribute(
      "href",
      "https://ramp.com/blog",
    );
    // Its strategy is from the previous search, so the chat is read-only.
    await expect(
      log.getByText(components.locked.crustEra, { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      log.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();
  });

  test("shows each progress label of a turn in flight, then settles through the poll", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const labels = [
      [
        (jobId: string) => markSourcingChatTurnLookingUp(jobId, "Ramp"),
        chat.thinking.lookingUp.replace("{names}", "Ramp"),
      ],
      [markSourcingChatTurnPreviewing, chat.thinking.previewingPeople],
      [markSourcingChatTurnExploring, chat.thinking.exploringValues],
      [markSourcingChatTurnFindingCompanies, chat.thinking.findingCompanies],
      // The Exa chat's own states: none of them may read as waiting to start.
      [
        (jobId: string) =>
          markSourcingChatTurnProgress(jobId, "reading_context"),
        chat.thinking.readingContext,
      ],
      [
        (jobId: string) =>
          markSourcingChatTurnProgress(jobId, "looking_up_companies"),
        chat.thinking.lookingUpCompanies,
      ],
      [
        (jobId: string) => markSourcingChatTurnProgress(jobId, "searching_web"),
        chat.thinking.searchingWeb,
      ],
      [
        (jobId: string) =>
          markSourcingChatTurnProgress(jobId, "drafting_proposal"),
        chat.thinking.draftingProposal,
      ],
      [
        (jobId: string) => markSourcingChatTurnProgress(jobId, "answering"),
        chat.thinking.answering,
      ],
    ] as const;

    for (const [index, [mark, text]] of labels.entries()) {
      const turn = await seedSourcingChatTurn(
        fixture.roleId,
        fixture.companyId,
        fixture.memberId,
        `Find founding account executives, round ${index + 1}`,
      );
      const claim = await mark(turn.jobId);
      await page.goto(`/roles/${fixture.roleId}/sourcing`);
      await expect(
        (await sourcingWorkspace(page)).getByText(text, { exact: true }),
      ).toBeVisible();

      // The worker completes the turn under its own claim; the poll brings the
      // reply in without a reload and the status row leaves.
      const reply = `Answer to round ${index + 1}.`;
      await completeClaimedSourcingChatTurn(
        turn.jobId,
        claim,
        null,
        null,
        null,
        reply,
      );
      await expect(
        transcript(page).getByText(reply, { exact: true }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    }
  });

  test("names each of the six failure codes with a Resend control", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const errorCodes = [
      ["configuration_unavailable", chat.errors.configurationUnavailable],
      ["provider_credits_exhausted", chat.errors.providerCreditsExhausted],
      ["provider_refused", chat.errors.providerRefused],
      ["provider_timeout", chat.errors.providerTimeout],
      ["sourcing_chat_output_invalid", chat.errors.outputInvalid],
      ["workflow_retries_exhausted", chat.errors.workflowRetriesExhausted],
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
      const turnItem = transcript(page)
        .getByRole("listitem")
        .filter({ hasText: expectedText });
      await expect(turnItem).toBeVisible();
      await expect(
        turnItem.getByRole("button", { name: chat.resend, exact: true }),
      ).toBeVisible();
    }
  });

  test("issues no background requests while idle", async ({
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
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "Settled before the page opened.",
      components: [{ kind: "text", paragraphs: ["Nothing is running."] }],
    });
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Settled before the page opened.",
        { exact: true },
      ),
    ).toBeVisible();

    // A production Link can prefetch this same pathname at any moment, which is
    // not the poll this test forbids, so the shared oracle classifies each RSC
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
      if (described?.kind === "refresh") refreshes += 1;
    });
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(0);
    expect(statusRequests).toBe(0);
  });
});

/**
 * D9. A chat made with the previous search reads on, and says it is over.
 */
test.describe("a chat made with the previous search", () => {
  test("renders read-only, ends with the notice and disables the composer", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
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
      "I set up a title search.",
    );
    const runId = await seedActiveSourcingRun(fixture.roleId, fixture.memberId);
    await seedSourcingSystemTurn(runId, [
      { code: "searching", detailCount: null },
    ]);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText("Find founding account executives", { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText("I set up a title search.", { exact: true }),
    ).toBeVisible();
    // The run's lifecycle line is a system turn: no Member bubble, one line.
    await expect(
      log.getByText(components.runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();
    // The locked notice is the transcript's last entry.
    await expect(
      log.getByRole("listitem").last().getByText(components.locked.crustEra, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(composer(page)).toBeDisabled();
    await expect(page.getByText(chat.notEditableLocked)).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toHaveCount(0);
    await expect(newPersonaButton(page)).toBeEnabled();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-locked-axe-results",
      page,
      testInfo,
    });
  });
});

/**
 * PRO-454. A Member stops a message before the agent finishes it. Stopping is
 * as if the message was never sent: nothing in the conversation, the words back
 * in the composer and the chat unnamed again.
 */
test.describe("stopping a chat message", () => {
  const message = "Find founding account executives who worked at Ramp";

  test("returns the words to the composer and leaves nothing behind", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sendMessage(page, fixture.roleId, message);

    await expect(stopButton(page)).toBeEnabled();
    await expect(sendButton(page)).toHaveCount(0);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-stop-axe-results",
      page,
      testInfo,
    });

    const stopped = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith(
          `/roles/${fixture.roleId}/sourcing`,
        ),
    );
    await stopButton(page).click();
    expect((await stopped).ok()).toBe(true);

    await expect(composer(page)).toBeEnabled();
    await expect(composer(page)).toHaveValue(message);
    await expect(composer(page)).toBeFocused();
    await expect(
      transcript(page).getByText(message, { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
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
    const reply = "I found three firms that fit.";

    // Freeze the poller so the page still shows Stop when the answer lands.
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(stopButton(page)).toBeEnabled();

    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: reply,
      components: [],
    });
    await stopButton(page).click();

    await expect(
      page.getByText(chat.stopError.alreadyFinished, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(reply, { exact: true })).toBeVisible();
    await expect(stopButton(page)).toHaveCount(0);
    expect(
      (await readSourcingChatTurnKinds(fixture.roleId)).map(
        (stored) => stored.status,
      ),
    ).toEqual(["succeeded"]);
  });
});

test.describe("the Sourcing tab's chat at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens the chat list as a drawer from the strip, and closes it on Escape with focus back on the strip", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    await createSourcingChatThread(fixture.roleId, "NYC sellers");
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);

    // Below the breakpoint the list is not a column: only the strip is shown.
    await expect(chatList(page)).toHaveCount(0);
    const strip = drawerStrip(page);
    await expect(strip).toHaveAccessibleName(
      sourcing.threads.openList.replace("{title}", "Fintech SDRs"),
    );
    await expect(strip).toContainText("Fintech SDRs");
    expect(await hasHorizontalOverflow(page)).toBe(false);

    await strip.click();
    const dialog = page.getByRole("dialog", {
      name: sourcing.threads.navLabel,
    });
    await expect(dialog).toBeVisible();
    await expect(chatList(page)).toBeVisible();
    await expect(chatLink(page, "Fintech SDRs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-drawer-axe-results",
      page,
      testInfo,
    });

    // Every target the shell owns keeps 44 px.
    for (const target of [
      newPersonaButton(page),
      chatLink(page, "NYC sellers"),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(strip).toBeFocused();
  });

  test("keeps 44 px targets and no horizontal overflow in the empty chat, and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();

    expect(await hasHorizontalOverflow(page)).toBe(false);
    for (const target of [
      drawerStrip(page),
      page
        .getByRole("list", { name: chat.suggestedPrompts.label })
        .getByRole("button")
        .first(),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await composer(page).fill("Find founding account executives");
    const send = await sendButton(page).boundingBox();
    expect(send?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(send?.height ?? 0).toBeGreaterThanOrEqual(44);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-phone-axe-results",
      page,
      testInfo,
    });
  });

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

    await stopButton(page).scrollIntoViewIfNeeded();
    await expect(stopButton(page)).toBeInViewport();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-stop-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's chat at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("lists the chats in a column beside the chat, with no strip", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await createSourcingChatThread(
      fixture.roleId,
      "Fintech SDRs",
    );
    await createSourcingChatThread(fixture.roleId, "NYC sellers");
    await page.goto(`/roles/${fixture.roleId}/sourcing?thread=${first.id}`);

    await expect(chatList(page)).toBeVisible();
    await expect(drawerStrip(page)).toBeHidden();
    await expect(newPersonaButton(page)).toBeVisible();
    await expectViewedChat(page, "Fintech SDRs");
    const list = await chatList(page).boundingBox();
    const log = await composer(page).boundingBox();
    expect(list).not.toBeNull();
    expect(log).not.toBeNull();
    // The column sits to the left of the chat and does not overlap it.
    expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(
      log?.x ?? 0,
    );
  });

  test("passes an accessibility scan with a seeded transcript of components and an older turn", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const older = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      older.jobId,
      null,
      null,
      null,
      "I can start with a question.",
      ['Read "founding" as an early-hire signal.'],
      null,
      [],
      [teamSizeQuestion],
    );
    const newer = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    await settleSourcingChatTurnV6(newer.jobId, {
      agentReply: "Here is what I found.",
      components: richComponents,
    });

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      transcript(page).getByText("Here is what I found.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(teamSizeQuestion.prompt, { exact: true }),
    ).toBeVisible();
    const toggle = page.getByRole("button", {
      name: "1 assumption",
      exact: true,
    });
    await expectHydrated(toggle);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-desktop-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's chat in dark mode", () => {
  test("renders the empty state and a transcript without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-empty-dark-axe-results",
      page,
      testInfo,
    });

    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "Here is what I found.",
      components: richComponents,
    });
    await page.reload();
    await expect(
      transcript(page).getByText("Here is what I found.", { exact: true }),
    ).toBeVisible();
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-transcript-dark-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's chat with reduced motion", () => {
  test("stills the status row's spinner", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const row = transcript(page)
      .getByRole("listitem")
      .filter({ hasText: chat.thinking.queued });
    await expect(row).toBeVisible();
    const animationName = await row
      .locator("svg")
      .first()
      .evaluate((icon) => getComputedStyle(icon).animationName);
    expect(animationName).toBe("none");
  });
});

/**
 * PRO-486. What the transcript shows of a stored turn: the components, not the
 * audit text the database keeps beside them to satisfy its columns.
 */
test.describe("the Sourcing tab's stored audit text", () => {
  test("shows a locked turn's notice and a run's line, and neither one's stored reply", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    // A run belongs to a strategy, so the chat has a saved one; a Crust-era
    // spec is what a run can be seeded against.
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: lockedSourcingChatTurnReply,
      components: [{ kind: "locked_notice", reason: "crust_era" }],
      turnIntent: "acknowledge",
    });
    const runId = await seedActiveSourcingRun(fixture.roleId, fixture.memberId);
    await seedSourcingSystemTurn(runId, [
      { code: "searching", detailCount: null },
    ]);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    const log = transcript(page);
    await expect(
      log.getByText(components.runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      log.getByText(components.locked.crustEra, { exact: true }),
    ).toHaveCount(1);
    // The strings the database stores for the two turns are audit text.
    await expect(log.getByText("Run update.")).toHaveCount(0);
    await expect(log.getByText(lockedSourcingChatTurnReply)).toHaveCount(0);
  });
});

/**
 * PRO-486. Keyboard use of the chat: an empty chat has no hidden tab stop, and
 * a prompt, a suggested action or Resend sends from the keyboard and hands
 * focus back to the composer once the answer has settled.
 */
test.describe("the Sourcing tab's chat by keyboard", () => {
  test("keeps the hidden transcript out of the tab order on an empty chat", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("heading", { name: chat.emptyTitle, exact: true }),
    ).toBeVisible();

    await expect(page.locator('[role="log"]')).not.toHaveAttribute("tabindex");
    await newPersonaButton(page).focus();
    const stops: string[] = [];
    for (let press = 0; press < 8; press += 1) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(
          () => document.activeElement?.getAttribute("role") ?? "",
        ),
      );
      if (
        await composer(page).evaluate((el) => el === document.activeElement)
      ) {
        break;
      }
    }
    expect(stops).not.toContain("log");
    await expect(composer(page)).toBeFocused();
  });

  test("returns focus to the composer after a suggested prompt is sent from the keyboard", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: chat.suggestedPrompts.competitors })
      .focus();

    const answered = nextMessagePost(page, fixture.roleId);
    await page.keyboard.press("Enter");
    expect((await answered).ok()).toBe(true);
    await answerNewestTurn(fixture.roleId, "Here are the competitors.");

    await expect(
      transcript(page).getByText("Here are the competitors.", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(composer(page)).toBeFocused();
  });

  test("returns focus to the composer after a suggested action and after Resend", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    await settleSourcingChatTurnV6(first.jobId, {
      agentReply: "Here is what I found.",
      components: richComponents,
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await transcript(page)
      .getByRole("button", { name: "Narrow to New York" })
      .focus();

    const acted = nextMessagePost(page, fixture.roleId);
    await page.keyboard.press("Enter");
    expect((await acted).ok()).toBe(true);
    await answerNewestTurn(fixture.roleId, "Narrowed to New York.");
    await expect(
      transcript(page).getByText("Narrowed to New York.", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(composer(page)).toBeFocused();

    const failed = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me more",
    );
    await failSourcingChatTurn(failed.jobId, "provider_timeout");
    await page.reload();
    await page.getByRole("button", { name: chat.resend, exact: true }).focus();

    const resent = nextMessagePost(page, fixture.roleId);
    await page.keyboard.press("Enter");
    expect((await resent).ok()).toBe(true);
    await answerNewestTurn(fixture.roleId, "Here is more.");
    await expect(
      transcript(page).getByText("Here is more.", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(composer(page)).toBeFocused();
  });
});

/**
 * PRO-486. Whatever the model writes, at the longest the contract allows and
 * with no break a browser could use, stays inside a 390px page.
 */
test.describe("the Sourcing tab's chat at 390px with the longest model text", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("wraps paragraphs, facts, companies and action labels without sideways scroll", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me competitors",
    );
    const run = (character: string, length: number) => character.repeat(length);
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: run("R", 4_000),
      components: [
        { kind: "text", paragraphs: [run("P", 2_000), run("Q", 2_000)] },
        {
          kind: "fact_list",
          title: run("T", 120),
          facts: [{ label: run("L", 60), value: run("V", 200) }],
        },
        {
          kind: "company_list",
          title: run("C", 120),
          companies: [
            {
              providerCompanyId: "long",
              name: run("N", 200),
              headcount: 1_234_567,
              note: run("O", 200),
            },
          ],
        },
        {
          kind: "suggested_actions",
          actions: [
            { id: "one", label: run("A", 60), message: "One" },
            { id: "two", label: run("B", 60), message: "Two" },
            {
              id: "three",
              label: "Words that are long enough to need two lines on a phone",
              message: "Three",
            },
          ],
        },
      ],
    });
    await page.goto(`/roles/${fixture.roleId}/sourcing`);

    await expect(
      transcript(page).getByRole("button", { name: run("A", 60) }),
    ).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    const actionBox = await transcript(page)
      .getByRole("button", { name: run("B", 60) })
      .boundingBox();
    expect(actionBox).not.toBeNull();
    expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(390);
  });
});
