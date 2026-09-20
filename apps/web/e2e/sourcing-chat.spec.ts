import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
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

    await expect(
      page.getByText("Find founding account executives who worked at Ramp", {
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
    await expect(
      page.getByText("Find founding account executives who worked at Ramp", {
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
      page.getByText(sourcing.chat.thinking.queued, { exact: true }),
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
      page.getByText(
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
      page.getByText(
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
      page.getByText(sourcing.chat.thinking.previewingPeople, {
        exact: true,
      }),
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
      page.getByText(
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
      page.getByText(sourcing.chat.thinking.exploringValues, {
        exact: true,
      }),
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
      page.getByText(sourcing.chat.thinking.findingCompanies, {
        exact: true,
      }),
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
      page.getByText(sourcing.chat.webSources.label, { exact: true }),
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
      page.getByText("I set up a search for founding account executives.", {
        exact: true,
      }),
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
    page.on("request", (request) => {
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
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(refreshesAtSettlement);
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
    await expect(
      page.getByText('Read "senior" as the Senior seniority level.', {
        exact: true,
      }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByText('Read "senior" as the Senior seniority level.', {
        exact: true,
      }),
    ).toBeVisible();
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
      page.getByText("Founding Account Executive", { exact: true }),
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
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText(
        "I added a title filter for founding account executives.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Fake Preview Person", { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-chat-desktop-axe-results",
      page,
      testInfo,
    });
  });
});
