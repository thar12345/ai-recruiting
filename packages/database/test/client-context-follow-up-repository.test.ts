import { describe, expect, it, vi } from "vitest";

import { createClientContextFollowUpRepository } from "../src/client-context-follow-up-repository.ts";

const memberId = "10000000-0000-4000-8000-000000000001";
const authUserId = "10000000-0000-4000-8000-000000000002";
const companyId = "10000000-0000-4000-8000-000000000003";
const roleId = "10000000-0000-4000-8000-000000000004";
const buildId = "10000000-0000-4000-8000-000000000005";
const requestId = "10000000-0000-4000-8000-000000000006";
const outboxEventId = "10000000-0000-4000-8000-000000000007";
const correlationId = "10000000-0000-4000-8000-000000000008";
const askId = "10000000-0000-4000-8000-000000000009";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");

const actor = { actorMemberId: memberId, actorAuthUserId: authUserId };
const readAt = "2026-12-01T12:00:00.123456+00:00";
const questionText = "Why did the last two senior hires leave within a year?";

const roleSections = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
];
const roleCodes = [
  "role_job_description",
  "role_intake_notes",
  "role_hire_discussions",
  "role_must_haves_dealbreakers",
  "role_target_backgrounds",
  "role_compensation_level",
  "role_location_setup",
  "role_interview_process",
  "role_why_attractive",
];
const companySections = [
  "what_they_do",
  "customers_and_business_model",
  "competitors",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_points",
];
const companyCodes = [
  "company_overview_product",
  "company_customers_market",
  "company_competitors",
  "company_technology",
  "company_stage_funding",
  "company_momentum_plans",
  "company_team_structure",
  "company_past_hire_sources",
  "company_why_join",
];

function history(askCode: string, overrides: Record<string, unknown> = {}) {
  return {
    askCode,
    waitingSince: null,
    lastFoundAt: null,
    lastNothingFoundAt: null,
    lastSourceUnavailableAt: null,
    lastDeclinedAt: null,
    ...overrides,
  };
}

const roleState = {
  scope: "role",
  versionNumber: 3,
  sections: roleSections.map((sectionKey, index) => ({
    sectionKey,
    coverage: index % 2 === 0 ? "not_covered" : "covered",
  })),
  hasSeniorityBand: false,
  hasActiveConnection: true,
  connections: [
    {
      reportedSourceGroups: ["gmail", "slack"],
      sourcesReportedAt: "2026-11-30T10:00:00.5+00:00",
    },
    { reportedSourceGroups: null, sourcesReportedAt: null },
  ],
  asks: roleCodes.map((code) =>
    code === "role_job_description"
      ? history(code, {
          waitingSince: "2026-11-30T09:00:00+00:00",
          lastNothingFoundAt: "2026-11-20T09:00:00+00:00",
        })
      : history(code),
  ),
  openGapFollowUpId: requestId,
  openMemberQuestionId: null,
  readAt,
};
const companyState = {
  ...roleState,
  scope: "company",
  versionNumber: null,
  sections: [],
  hasSeniorityBand: null,
  connections: [],
  asks: companyCodes.map((code) => history(code)),
  openGapFollowUpId: null,
  readAt,
};
const loadedPlan = {
  outcome: "loaded",
  buildId,
  companyId,
  roleId,
  followUpRequestId: null,
  state: roleState,
};

function repository(
  execute: Parameters<typeof createClientContextFollowUpRepository>[0],
) {
  return createClientContextFollowUpRepository(execute, error);
}

describe("load_context_follow_up_plan", () => {
  it("sends the build as a bound value", async () => {
    const execute = rows(loadedPlan);
    await repository(execute).loadContextFollowUpPlan(buildId);
    expect(callValues(execute)).toStrictEqual([buildId]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.load_context_follow_up_plan(");
    expect(statement).not.toContain(buildId);
  });

  it("sends the build lowercase whatever case it arrives in", async () => {
    const execute = rows({ outcome: "not_found" });
    await repository(execute).loadContextFollowUpPlan(buildId.toUpperCase());
    expect(callValues(execute)).toStrictEqual([buildId]);
  });

  it("reads a Role state into times and lists", async () => {
    const result = await repository(rows(loadedPlan)).loadContextFollowUpPlan(
      buildId,
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.roleId).toBe(roleId);
    expect(result.state.readAt).toEqual(new Date("2026-12-01T12:00:00.123Z"));
    expect(result.state.sections).toHaveLength(9);
    expect(result.state.connections[0]).toStrictEqual({
      reportedSourceGroups: ["gmail", "slack"],
      sourcesReportedAt: new Date("2026-11-30T10:00:00.500Z"),
    });
    expect(result.state.connections[1]).toStrictEqual({
      reportedSourceGroups: null,
      sourcesReportedAt: null,
    });
    expect(result.state.asks[0]).toStrictEqual({
      askCode: "role_job_description",
      waitingSince: new Date("2026-11-30T09:00:00Z"),
      lastFoundAt: null,
      lastNothingFoundAt: new Date("2026-11-20T09:00:00Z"),
      lastSourceUnavailableAt: null,
      lastDeclinedAt: null,
    });
    expect(result.state.openGapFollowUpId).toBe(requestId);
    expect(result.followUpRequestId).toBeNull();
  });

  it("reads the follow-up the build already queued", async () => {
    const result = await repository(
      rows({ ...loadedPlan, followUpRequestId: requestId }),
    ).loadContextFollowUpPlan(buildId);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.followUpRequestId).toBe(requestId);
  });

  it("reads a Company state with no version", async () => {
    const result = await repository(
      rows({ ...loadedPlan, roleId: null, state: companyState }),
    ).loadContextFollowUpPlan(buildId);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.state.versionNumber).toBeNull();
    expect(result.state.hasSeniorityBand).toBeNull();
    expect(result.state.sections).toStrictEqual([]);
  });

  it("reads a Company state with a version and all eight sections", async () => {
    const result = await repository(
      rows({
        ...loadedPlan,
        roleId: null,
        state: {
          ...companyState,
          versionNumber: 1,
          sections: companySections.map((sectionKey) => ({
            sectionKey,
            coverage: "covered",
          })),
        },
      }),
    ).loadContextFollowUpPlan(buildId);
    expect(result.outcome).toBe("loaded");
  });

  it.each(["not_found", "not_eligible", "superseded", "invalid_request"])(
    "reads a bare %s",
    async (outcome) => {
      await expect(
        repository(rows({ outcome })).loadContextFollowUpPlan(buildId),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    [
      "a bare outcome with an extra key",
      { outcome: "superseded", id: buildId },
    ],
    ["an extra key", { ...loadedPlan, extra: 1 }],
    [
      "a missing follow-up key",
      { ...loadedPlan, followUpRequestId: undefined },
    ],
    [
      "a follow-up that is not a uuid",
      { ...loadedPlan, followUpRequestId: "x" },
    ],
    [
      "a missing state key",
      { ...loadedPlan, state: { ...roleState, readAt: undefined } },
    ],
    [
      "an extra state key",
      { ...loadedPlan, state: { ...roleState, text: "x" } },
    ],
    ["a Role answer with no Role", { ...loadedPlan, roleId: null }],
    ["a Company answer with a Role", { ...loadedPlan, state: companyState }],
    [
      "a state scope outside the two",
      { ...loadedPlan, state: { ...roleState, scope: "team" } },
    ],
    [
      "a version number of zero",
      { ...loadedPlan, state: { ...roleState, versionNumber: 0 } },
    ],
    [
      "a section of the wrong scope",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          sections: [{ sectionKey: "what_they_do", coverage: "covered" }],
        },
      },
    ],
    [
      "a missing section",
      {
        ...loadedPlan,
        state: { ...roleState, sections: roleState.sections.slice(1) },
      },
    ],
    [
      "a repeated section",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          sections: roleState.sections.map((section) => ({
            ...section,
            sectionKey: "must_have",
          })),
        },
      },
    ],
    [
      "sections with no version",
      { ...loadedPlan, state: { ...roleState, versionNumber: null } },
    ],
    [
      "a coverage outside the two",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          sections: roleState.sections.map((section) => ({
            ...section,
            coverage: "partly",
          })),
        },
      },
    ],
    [
      "a band flag that is not a boolean",
      { ...loadedPlan, state: { ...roleState, hasSeniorityBand: null } },
    ],
    [
      "a Company band flag that is set",
      {
        ...loadedPlan,
        roleId: null,
        state: { ...companyState, hasSeniorityBand: false },
      },
    ],
    [
      "asks out of catalogue order",
      {
        ...loadedPlan,
        state: { ...roleState, asks: [...roleState.asks].reverse() },
      },
    ],
    [
      "too few asks",
      { ...loadedPlan, state: { ...roleState, asks: roleState.asks.slice(1) } },
    ],
    [
      "an ask with an extra key",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          asks: [
            { ...roleState.asks[0], text: "x" },
            ...roleState.asks.slice(1),
          ],
        },
      },
    ],
    [
      "an ask time that is not a time",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          asks: [
            history("role_job_description", { lastFoundAt: "soon" }),
            ...roleState.asks.slice(1),
          ],
        },
      },
    ],
    [
      "a connection report with groups and no time",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          connections: [
            { reportedSourceGroups: ["slack"], sourcesReportedAt: null },
          ],
        },
      },
    ],
    [
      "a source group outside the six",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          connections: [
            { reportedSourceGroups: ["dropbox"], sourcesReportedAt: readAt },
          ],
        },
      },
    ],
    [
      "a repeated source group",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          connections: [
            {
              reportedSourceGroups: ["slack", "slack"],
              sourcesReportedAt: readAt,
            },
          ],
        },
      },
    ],
    [
      "more than 200 connections",
      {
        ...loadedPlan,
        state: {
          ...roleState,
          connections: Array.from({ length: 201 }, () => ({
            reportedSourceGroups: null,
            sourcesReportedAt: null,
          })),
        },
      },
    ],
    [
      "an open follow-up that is not a uuid",
      { ...loadedPlan, state: { ...roleState, openGapFollowUpId: "x" } },
    ],
    [
      "a read time that is not a time",
      { ...loadedPlan, state: { ...roleState, readAt: "now" } },
    ],
    [
      "a connection flag that is not a boolean",
      { ...loadedPlan, state: { ...roleState, hasActiveConnection: 1 } },
    ],
  ])("fails closed on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).loadContextFollowUpPlan(buildId),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses a build id that is not a uuid before the database", async () => {
    const execute = rows(loadedPlan);
    await expect(
      repository(execute).loadContextFollowUpPlan("x"),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("replaces a database failure with the fixed error and no cause", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error(`boom ${questionText}`));
    const failure = await repository(execute)
      .loadContextFollowUpPlan(buildId)
      .catch((thrown: unknown) => thrown);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(fixedMessage);
    expect((failure as Error).cause).toBeUndefined();
  });
});

describe("request_context_follow_up", () => {
  const command = {
    buildId,
    askCodes: ["role_job_description", "role_compensation_level"],
    correlationId,
  };
  const queued = {
    outcome: "queued",
    requestId,
    askCodes: ["role_job_description", "role_compensation_level"],
    outboxEventId,
  };

  it("sends the build, the codes and the correlation id as bound values", async () => {
    const execute = rows(queued);
    await repository(execute).requestContextFollowUp(command);
    expect(callValues(execute)).toStrictEqual([
      buildId,
      ["role_job_description", "role_compensation_level"],
      correlationId,
    ]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.request_context_follow_up(");
    expect(statement).toContain("::text[]");
    expect(statement).not.toContain("role_job_description");
  });

  it("reads a queued request", async () => {
    await expect(
      repository(rows(queued)).requestContextFollowUp(command),
    ).resolves.toStrictEqual(queued);
  });

  it("reads a request that kept only some of the codes", async () => {
    await expect(
      repository(
        rows({ ...queued, askCodes: ["role_compensation_level"] }),
      ).requestContextFollowUp(command),
    ).resolves.toStrictEqual({
      ...queued,
      askCodes: ["role_compensation_level"],
    });
  });

  it.each(["already_queued", "already_open"])("reads %s", async (outcome) => {
    await expect(
      repository(rows({ outcome, requestId })).requestContextFollowUp(command),
    ).resolves.toStrictEqual({ outcome, requestId });
  });

  it.each([
    "nothing_to_ask",
    "no_active_connection",
    "not_found",
    "not_eligible",
    "superseded",
    "invalid_request",
  ])("reads a bare %s", async (outcome) => {
    await expect(
      repository(rows({ outcome })).requestContextFollowUp(command),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    [
      "a queued answer with no outbox event",
      { ...queued, outboxEventId: null },
    ],
    ["a queued answer with an extra key", { ...queued, kind: "follow_up" }],
    [
      "a queued answer with a code that was not offered",
      { ...queued, askCodes: ["role_location_setup"] },
    ],
    ["a queued answer with no codes", { ...queued, askCodes: [] }],
    [
      "a queued answer that repeats a code",
      { ...queued, askCodes: ["role_job_description", "role_job_description"] },
    ],
    ["an already_open answer with no request", { outcome: "already_open" }],
    [
      "a bare outcome with an extra key",
      { outcome: "nothing_to_ask", requestId },
    ],
  ])("fails closed on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).requestContextFollowUp(command),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([[[]], [Array.from({ length: 10 }, (_, i) => `role_${String(i)}`)]])(
    "refuses a code list of the wrong size before the database",
    async (askCodes) => {
      const execute = rows(queued);
      await expect(
        repository(execute).requestContextFollowUp({ ...command, askCodes }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("replaces a database failure with the fixed error and no cause", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("constraint failed"));
    const failure = await repository(execute)
      .requestContextFollowUp(command)
      .catch((thrown: unknown) => thrown);
    expect((failure as Error).message).toBe(fixedMessage);
    expect((failure as Error).cause).toBeUndefined();
  });
});

describe("ask_client_assistant", () => {
  const command = {
    companyId,
    roleId,
    questionText,
    correlationId,
  };

  it("sends the Member, the scope, the text and the correlation id as bound values", async () => {
    const execute = rows({ outcome: "queued", requestId, outboxEventId });
    await repository(execute).askClientAssistant(actor, command);
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      roleId,
      questionText,
      correlationId,
    ]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.ask_client_assistant(");
    expect(statement).not.toContain(questionText);
  });

  it("sends a null Role for a Company question", async () => {
    const execute = rows({ outcome: "already_open", requestId });
    await repository(execute).askClientAssistant(actor, {
      ...command,
      roleId: null,
    });
    expect(callValues(execute)[3]).toBeNull();
  });

  it("reads queued and already_open", async () => {
    await expect(
      repository(
        rows({ outcome: "queued", requestId, outboxEventId }),
      ).askClientAssistant(actor, command),
    ).resolves.toStrictEqual({ outcome: "queued", requestId, outboxEventId });
    await expect(
      repository(
        rows({ outcome: "already_open", requestId }),
      ).askClientAssistant(actor, command),
    ).resolves.toStrictEqual({ outcome: "already_open", requestId });
  });

  it.each([
    "no_active_connection",
    "not_found",
    "actor_forbidden",
    "invalid_request",
  ])("reads a bare %s", async (outcome) => {
    await expect(
      repository(rows({ outcome })).askClientAssistant(actor, command),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "already_queued", requestId }],
    ["a queued answer with no event", { outcome: "queued", requestId }],
    [
      "a queued answer that echoes the text",
      { outcome: "queued", requestId, outboxEventId, questionText },
    ],
    ["a bare outcome with a request", { outcome: "not_found", requestId }],
  ])("fails closed on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).askClientAssistant(actor, command),
    ).rejects.toThrow(fixedMessage);
  });

  it("never lets the text into an error", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error(`new row violates check: ${questionText}`));
    const failure = await repository(execute)
      .askClientAssistant(actor, command)
      .catch((thrown: unknown) => thrown);
    expect((failure as Error).message).toBe(fixedMessage);
    expect(JSON.stringify(failure)).not.toContain("senior hires");
    expect((failure as Error).cause).toBeUndefined();
  });

  it("refuses an actor or id that is not a uuid before the database", async () => {
    const execute = rows({ outcome: "queued", requestId, outboxEventId });
    await expect(
      repository(execute).askClientAssistant(
        { ...actor, actorMemberId: "x" },
        command,
      ),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(execute).askClientAssistant(actor, {
        ...command,
        roleId: "x",
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("load_context_follow_up_status", () => {
  const question = {
    requestId,
    askId,
    status: "in_progress",
    queuedAt: "2026-11-30T10:00:00.25+00:00",
    askedByMemberId: memberId,
    questionText,
    answeredItemCount: 2,
    lastOutcome: "found",
    lastReportedAt: "2026-11-30T11:00:00+00:00",
  };
  const loaded = {
    outcome: "loaded",
    state: roleState,
    memberQuestions: [question],
  };

  it("sends the Member and the scope as bound values", async () => {
    const execute = rows(loaded);
    await repository(execute).loadContextFollowUpStatus(actor, {
      companyId,
      roleId,
    });
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      roleId,
    ]);
    expect(statementOf(execute)).toContain(
      "private.load_context_follow_up_status(",
    );
  });

  it("reads the state and the questions", async () => {
    const result = await repository(rows(loaded)).loadContextFollowUpStatus(
      actor,
      { companyId, roleId },
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.state.scope).toBe("role");
    expect(result.memberQuestions).toStrictEqual([question]);
  });

  it("reads a question whose text retention cleared and that nothing answered", async () => {
    const cleared = {
      ...question,
      questionText: null,
      answeredItemCount: 0,
      lastOutcome: null,
      lastReportedAt: null,
    };
    const result = await repository(
      rows({ ...loaded, memberQuestions: [cleared] }),
    ).loadContextFollowUpStatus(actor, { companyId, roleId });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.memberQuestions).toStrictEqual([cleared]);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads a bare %s",
    async (outcome) => {
      await expect(
        repository(rows({ outcome })).loadContextFollowUpStatus(actor, {
          companyId,
          roleId: null,
        }),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["an extra key", { ...loaded, extra: 1 }],
    [
      "more than ten questions",
      {
        ...loaded,
        memberQuestions: Array.from({ length: 11 }, () => question),
      },
    ],
    [
      "a question with an extra key",
      { ...loaded, memberQuestions: [{ ...question, memberName: "x" }] },
    ],
    [
      "a question with a status outside the vocabulary",
      { ...loaded, memberQuestions: [{ ...question, status: "done" }] },
    ],
    [
      "a question with an empty text",
      { ...loaded, memberQuestions: [{ ...question, questionText: "" }] },
    ],
    [
      "a question with text over 500 characters",
      {
        ...loaded,
        memberQuestions: [{ ...question, questionText: "a".repeat(501) }],
      },
    ],
    [
      "a question with an outcome and no time",
      { ...loaded, memberQuestions: [{ ...question, lastReportedAt: null }] },
    ],
    [
      "a question with a time and no outcome",
      { ...loaded, memberQuestions: [{ ...question, lastOutcome: null }] },
    ],
    [
      "a question with an outcome outside the four",
      { ...loaded, memberQuestions: [{ ...question, lastOutcome: "maybe" }] },
    ],
    [
      "a question with a negative item count",
      { ...loaded, memberQuestions: [{ ...question, answeredItemCount: -1 }] },
    ],
    ["questions that are not a list", { ...loaded, memberQuestions: {} }],
  ])("fails closed on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).loadContextFollowUpStatus(actor, {
        companyId,
        roleId,
      }),
    ).rejects.toThrow(fixedMessage);
  });
});
