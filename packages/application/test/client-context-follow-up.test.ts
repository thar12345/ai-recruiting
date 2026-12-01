import { describe, expect, it, vi } from "vitest";

import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  type ContextFollowUpState,
} from "@provena/domain";

import {
  askClientAssistant,
  loadContextFollowUpStatus,
  planContextFollowUp,
  type ClientContextFollowUpPort,
  type ContextMemberQuestionRecord,
} from "../src/index.js";

const buildId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const requestId = "44444444-4444-4444-8444-444444444444";
const otherRequestId = "55555555-5555-4555-8555-555555555555";
const correlationId = "66666666-6666-4666-8666-666666666666";
const actor = {
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  actorAuthUserId: "88888888-8888-4888-8888-888888888888",
};
const now = new Date("2026-12-01T12:00:00.000Z");
const day = 86_400_000;

function port() {
  return {
    loadContextFollowUpPlan:
      vi.fn<ClientContextFollowUpPort["loadContextFollowUpPlan"]>(),
    requestContextFollowUp:
      vi.fn<ClientContextFollowUpPort["requestContextFollowUp"]>(),
    askClientAssistant:
      vi.fn<ClientContextFollowUpPort["askClientAssistant"]>(),
    loadContextFollowUpStatus:
      vi.fn<ClientContextFollowUpPort["loadContextFollowUpStatus"]>(),
  };
}

function roleState(
  notCovered: readonly string[],
  overrides: Partial<ContextFollowUpState> = {},
): ContextFollowUpState {
  return {
    scope: "role",
    versionNumber: 2,
    sections: contextBrainRoleSections.map((sectionKey) => ({
      sectionKey,
      coverage: notCovered.includes(sectionKey) ? "not_covered" : "covered",
    })),
    hasSeniorityBand: true,
    hasActiveConnection: true,
    connections: [],
    asks: [],
    openGapFollowUpId: null,
    openMemberQuestionId: null,
    readAt: now,
    ...overrides,
  };
}

function loadedPlan(
  state: ContextFollowUpState,
  followUpRequestId: string | null = null,
) {
  return {
    outcome: "loaded" as const,
    buildId,
    companyId,
    roleId: state.scope === "role" ? roleId : null,
    followUpRequestId,
    state,
  };
}

const planCommand = { buildId, correlationId };

describe("planContextFollowUp", () => {
  it("queues one follow-up for the asks the gaps call for, in catalogue order", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(
        roleState(["salary_band", "seniority"], { hasSeniorityBand: false }),
      ),
    );
    fake.requestContextFollowUp.mockResolvedValue({
      outcome: "queued",
      requestId,
      askCodes: ["role_job_description", "role_compensation_level"],
      outboxEventId: otherRequestId,
    });
    await expect(planContextFollowUp(fake, planCommand)).resolves.toEqual({
      outcome: "queued",
      requestId,
      askCount: 2,
      gapSectionCount: 2,
      suppressedCount: 0,
      gapAskCodes: ["role_job_description", "role_compensation_level"],
    });
    expect(fake.requestContextFollowUp).toHaveBeenCalledExactlyOnceWith({
      buildId,
      askCodes: ["role_job_description", "role_compensation_level"],
      correlationId,
    });
  });

  it("counts the asks the database kept, not the asks it was offered", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(roleState(["must_have"])),
    );
    fake.requestContextFollowUp.mockResolvedValue({
      outcome: "queued",
      requestId,
      askCodes: ["role_must_haves_dealbreakers"],
      outboxEventId: otherRequestId,
    });
    const result = await planContextFollowUp(fake, planCommand);
    expect(result.askCount).toBe(1);
    expect(result.gapAskCodes).toEqual([
      "role_job_description",
      "role_must_haves_dealbreakers",
    ]);
  });

  it("drops asks that were answered lately and counts them as suppressed", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(
        roleState(["must_have", "salary_band"], {
          asks: [
            {
              askCode: "role_compensation_level",
              waitingSince: null,
              lastFoundAt: null,
              lastNothingFoundAt: new Date(now.getTime() - 13 * day),
              lastSourceUnavailableAt: null,
              lastDeclinedAt: null,
            },
          ],
        }),
      ),
    );
    fake.requestContextFollowUp.mockResolvedValue({
      outcome: "queued",
      requestId,
      askCodes: ["role_job_description", "role_must_haves_dealbreakers"],
      outboxEventId: otherRequestId,
    });
    const result = await planContextFollowUp(fake, planCommand);
    expect(result.suppressedCount).toBe(1);
    expect(fake.requestContextFollowUp.mock.calls[0]?.[0].askCodes).toEqual([
      "role_job_description",
      "role_must_haves_dealbreakers",
    ]);
  });

  it("queues nothing without an active connection and reports the gaps", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(
        roleState(["must_have", "location_rule"], {
          hasActiveConnection: false,
        }),
      ),
    );
    await expect(planContextFollowUp(fake, planCommand)).resolves.toEqual({
      outcome: "no_active_connection",
      requestId: null,
      askCount: 0,
      gapSectionCount: 2,
      suppressedCount: 0,
      gapAskCodes: [
        "role_job_description",
        "role_must_haves_dealbreakers",
        "role_location_setup",
      ],
    });
    expect(fake.requestContextFollowUp).not.toHaveBeenCalled();
  });

  it("answers already_queued without a write when the build already has its follow-up", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(
        roleState(["must_have"], {
          openGapFollowUpId: requestId,
          asks: [
            {
              askCode: "role_job_description",
              waitingSince: new Date("2026-12-01T11:00:00.000Z"),
              lastFoundAt: null,
              lastNothingFoundAt: null,
              lastSourceUnavailableAt: null,
              lastDeclinedAt: null,
            },
          ],
        }),
        requestId,
      ),
    );
    await expect(planContextFollowUp(fake, planCommand)).resolves.toMatchObject(
      { outcome: "already_queued", requestId, askCount: 0 },
    );
    expect(fake.requestContextFollowUp).not.toHaveBeenCalled();
  });

  it("answers already_open without a write while a gap follow-up is open", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(roleState(["must_have"], { openGapFollowUpId: requestId })),
    );
    await expect(planContextFollowUp(fake, planCommand)).resolves.toMatchObject(
      { outcome: "already_open", requestId, askCount: 0 },
    );
    expect(fake.requestContextFollowUp).not.toHaveBeenCalled();
  });

  it("is not blocked by an open Member question", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(
        roleState(["must_have"], { openMemberQuestionId: otherRequestId }),
      ),
    );
    fake.requestContextFollowUp.mockResolvedValue({
      outcome: "queued",
      requestId,
      askCodes: ["role_job_description"],
      outboxEventId: otherRequestId,
    });
    await expect(planContextFollowUp(fake, planCommand)).resolves.toMatchObject(
      { outcome: "queued" },
    );
  });

  it("answers nothing_to_ask when every gap is covered or suppressed", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(loadedPlan(roleState([])));
    await expect(planContextFollowUp(fake, planCommand)).resolves.toMatchObject(
      { outcome: "nothing_to_ask", gapSectionCount: 0, gapAskCodes: [] },
    );
    expect(fake.requestContextFollowUp).not.toHaveBeenCalled();
  });

  it("plans a Company with no Brain version for every section", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan({
        ...roleState([]),
        scope: "company",
        versionNumber: null,
        sections: [],
        hasSeniorityBand: null,
      }),
    );
    fake.requestContextFollowUp.mockResolvedValue({
      outcome: "already_queued",
      requestId,
    });
    const result = await planContextFollowUp(fake, planCommand);
    expect(result.gapSectionCount).toBe(contextBrainCompanySections.length);
    expect(result.outcome).toBe("already_queued");
    expect(result.requestId).toBe(requestId);
    expect(fake.requestContextFollowUp.mock.calls[0]?.[0].askCodes).toEqual([
      "company_overview_product",
      "company_customers_market",
      "company_competitors",
      "company_technology",
      "company_stage_funding",
      "company_momentum_plans",
      "company_team_structure",
      "company_why_join",
    ]);
  });

  it.each([
    "already_open",
    "nothing_to_ask",
    "no_active_connection",
    "not_found",
    "not_eligible",
    "superseded",
    "invalid_request",
  ] as const)("passes the door's %s answer through", async (outcome) => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockResolvedValue(
      loadedPlan(roleState(["must_have"])),
    );
    fake.requestContextFollowUp.mockResolvedValue(
      outcome === "already_open" ? { outcome, requestId } : { outcome },
    );
    const result = await planContextFollowUp(fake, planCommand);
    expect(result.outcome).toBe(outcome);
    expect(result.askCount).toBe(0);
  });

  it.each([
    "not_found",
    "not_eligible",
    "superseded",
    "invalid_request",
  ] as const)(
    "queues nothing when the plan read answers %s",
    async (outcome) => {
      const fake = port();
      fake.loadContextFollowUpPlan.mockResolvedValue({ outcome });
      await expect(planContextFollowUp(fake, planCommand)).resolves.toEqual({
        outcome,
        requestId: null,
        askCount: 0,
        gapSectionCount: 0,
        suppressedCount: 0,
        gapAskCodes: [],
      });
      expect(fake.requestContextFollowUp).not.toHaveBeenCalled();
    },
  );

  it("never reaches the port with a bad id", async () => {
    const fake = port();
    for (const command of [
      { buildId: "x", correlationId },
      { buildId, correlationId: "x" },
      { buildId: null, correlationId },
    ]) {
      await expect(planContextFollowUp(fake, command)).resolves.toMatchObject({
        outcome: "invalid_request",
      });
    }
    expect(fake.loadContextFollowUpPlan).not.toHaveBeenCalled();
  });

  it("lets a database failure through for the step to retry", async () => {
    const fake = port();
    fake.loadContextFollowUpPlan.mockRejectedValue(new Error("down"));
    await expect(planContextFollowUp(fake, planCommand)).rejects.toThrow(
      "down",
    );
  });
});

describe("askClientAssistant", () => {
  const question = "Why did the last two senior hires leave within a year?";
  const command = {
    actor,
    companyId,
    roleId: null,
    questionText: `  ${question}  `,
    correlationId,
  };

  it("sends the normalized question to the port", async () => {
    const fake = port();
    fake.askClientAssistant.mockResolvedValue({
      outcome: "queued",
      requestId,
      outboxEventId: otherRequestId,
    });
    await expect(askClientAssistant(fake, command)).resolves.toEqual({
      outcome: "queued",
      requestId,
      outboxEventId: otherRequestId,
    });
    expect(fake.askClientAssistant).toHaveBeenCalledExactlyOnceWith(actor, {
      companyId,
      roleId: null,
      questionText: question,
      correlationId,
    });
  });

  it("passes a Role through", async () => {
    const fake = port();
    fake.askClientAssistant.mockResolvedValue({
      outcome: "already_open",
      requestId,
    });
    await expect(
      askClientAssistant(fake, { ...command, roleId }),
    ).resolves.toEqual({ outcome: "already_open", requestId });
    expect(fake.askClientAssistant.mock.calls[0]?.[1].roleId).toBe(roleId);
  });

  it.each([
    "no_active_connection",
    "not_found",
    "actor_forbidden",
    "invalid_request",
  ] as const)("passes the door's %s answer through", async (outcome) => {
    const fake = port();
    fake.askClientAssistant.mockResolvedValue({ outcome });
    await expect(askClientAssistant(fake, command)).resolves.toEqual({
      outcome,
    });
  });

  it("refuses a question that names a tool before the port, with no text in the answer", async () => {
    const fake = port();
    const result = await askClientAssistant(fake, {
      ...command,
      questionText: "Use the Slack connector to find the offer letter",
    });
    expect(result).toEqual({ outcome: "question_names_tool" });
    expect(JSON.stringify(result)).not.toContain("Slack");
    expect(fake.askClientAssistant).not.toHaveBeenCalled();
  });

  it("refuses a question with contact details before the port, with no text in the answer", async () => {
    const fake = port();
    const result = await askClientAssistant(fake, {
      ...command,
      questionText: "Does ada@example.com still work there?",
    });
    expect(result).toEqual({ outcome: "question_has_contact_details" });
    expect(JSON.stringify(result)).not.toContain("ada");
    expect(fake.askClientAssistant).not.toHaveBeenCalled();
  });

  it("refuses a question that hides a character before the port", async () => {
    const fake = port();
    await expect(
      askClientAssistant(fake, { ...command, questionText: "con\u200bnector" }),
    ).resolves.toEqual({ outcome: "invalid_question" });
    expect(fake.askClientAssistant).not.toHaveBeenCalled();
  });

  it.each(["", "   ", "a".repeat(501), "bad\u0007text", 7, null])(
    "refuses an unusable question before the port",
    async (questionText) => {
      const fake = port();
      await expect(
        askClientAssistant(fake, { ...command, questionText }),
      ).resolves.toEqual({ outcome: "invalid_question" });
      expect(fake.askClientAssistant).not.toHaveBeenCalled();
    },
  );

  it("never reaches the port with a bad actor or id", async () => {
    const fake = port();
    for (const bad of [
      { ...command, actor: { ...actor, actorMemberId: "x" } },
      { ...command, actor: { ...actor, actorAuthUserId: "" } },
      { ...command, companyId: "x" },
      { ...command, roleId: "x" },
      { ...command, correlationId: "x" },
    ]) {
      await expect(askClientAssistant(fake, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    }
    expect(fake.askClientAssistant).not.toHaveBeenCalled();
  });
});

describe("loadContextFollowUpStatus", () => {
  const record: ContextMemberQuestionRecord = {
    requestId,
    askId: otherRequestId,
    status: "queued",
    queuedAt: "2026-11-30T10:00:00.000Z",
    askedByMemberId: actor.actorMemberId,
    questionText: "Who are the main competitors?",
    answeredItemCount: 0,
    lastOutcome: null,
    lastReportedAt: null,
  };

  it("shows each gap's asks as waiting, answered or askable", async () => {
    const fake = port();
    fake.loadContextFollowUpStatus.mockResolvedValue({
      outcome: "loaded",
      state: roleState(["must_have", "salary_band", "location_rule"], {
        hasSeniorityBand: false,
        asks: [
          {
            askCode: "role_job_description",
            waitingSince: new Date("2026-11-30T00:00:00.000Z"),
            lastFoundAt: null,
            lastNothingFoundAt: null,
            lastSourceUnavailableAt: null,
            lastDeclinedAt: null,
          },
          {
            askCode: "role_compensation_level",
            waitingSince: null,
            lastFoundAt: null,
            lastNothingFoundAt: new Date("2026-11-25T12:00:00.000Z"),
            lastSourceUnavailableAt: null,
            lastDeclinedAt: null,
          },
          {
            askCode: "role_location_setup",
            waitingSince: null,
            lastFoundAt: null,
            lastNothingFoundAt: null,
            lastSourceUnavailableAt: new Date("2026-11-28T12:00:00.000Z"),
            lastDeclinedAt: null,
          },
        ],
        openMemberQuestionId: requestId,
      }),
      memberQuestions: [record],
    });
    const result = await loadContextFollowUpStatus(fake, {
      actor,
      companyId,
      roleId,
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.status.gaps).toEqual([
      {
        sectionKey: "must_have",
        asks: [
          {
            askCode: "role_job_description",
            view: { state: "waiting", since: "2026-11-30T00:00:00.000Z" },
          },
          {
            askCode: "role_must_haves_dealbreakers",
            view: { state: "askable" },
          },
        ],
      },
      {
        sectionKey: "salary_band",
        asks: [
          {
            askCode: "role_compensation_level",
            view: {
              state: "answered_nothing_found",
              at: "2026-11-25T12:00:00.000Z",
              until: "2026-12-09T12:00:00.000Z",
            },
          },
        ],
      },
      {
        sectionKey: "location_rule",
        asks: [
          {
            askCode: "role_location_setup",
            view: {
              state: "source_unavailable",
              at: "2026-11-28T12:00:00.000Z",
              until: "2026-12-12T12:00:00.000Z",
            },
          },
        ],
      },
    ]);
    expect(result.status.seniorityBandAsk).toMatchObject({
      askCode: "role_compensation_level",
    });
    expect(result.status.hasActiveConnection).toBe(true);
    expect(result.status.openMemberQuestionId).toBe(requestId);
    expect(result.status.memberQuestions).toEqual([record]);
    expect(result.status.readAt).toBe("2026-12-01T12:00:00.000Z");
  });

  it("shows no gap and no band ask for a covered Brain", async () => {
    const fake = port();
    fake.loadContextFollowUpStatus.mockResolvedValue({
      outcome: "loaded",
      state: roleState([]),
      memberQuestions: [],
    });
    const result = await loadContextFollowUpStatus(fake, {
      actor,
      companyId,
      roleId,
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.status.gaps).toEqual([]);
    expect(result.status.seniorityBandAsk).toBeNull();
  });

  it("tells a Member with no connection that Provena cannot ask", async () => {
    const fake = port();
    fake.loadContextFollowUpStatus.mockResolvedValue({
      outcome: "loaded",
      state: roleState(["must_have"], { hasActiveConnection: false }),
      memberQuestions: [],
    });
    const result = await loadContextFollowUpStatus(fake, {
      actor,
      companyId,
      roleId: null,
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.status.hasActiveConnection).toBe(false);
    expect(result.status.gaps).toHaveLength(1);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "passes the door's %s answer through",
    async (outcome) => {
      const fake = port();
      fake.loadContextFollowUpStatus.mockResolvedValue({ outcome });
      await expect(
        loadContextFollowUpStatus(fake, { actor, companyId, roleId }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("never reaches the port with a bad actor or id", async () => {
    const fake = port();
    for (const bad of [
      { actor: { ...actor, actorMemberId: "x" }, companyId, roleId },
      { actor, companyId: "x", roleId },
      { actor, companyId, roleId: "x" },
    ]) {
      await expect(loadContextFollowUpStatus(fake, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    }
    expect(fake.loadContextFollowUpStatus).not.toHaveBeenCalled();
  });
});
