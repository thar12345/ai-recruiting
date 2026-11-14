import { describe, expect, it, vi } from "vitest";

import {
  compileSourcingSearch,
  requestSourcingChatTurn,
  runSourcingChatTurn,
  sourcingChatTurnErrorCodes,
  stopSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type CompleteSourcingChatTurnCommand,
  type RequestSourcingChatTurnCommand,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAnalysisValidator,
  type SourcingChatExaAdmission,
  type SourcingChatTurnClaim,
  type SourcingChatTurnEnvelopeStore,
  type SourcingChatTurnPort,
  type SourcingChatTurnThreadContext,
  type SourcingExploreValuesPort,
  type SourcingFindCompaniesPort,
  type SourcingPeoplePreviewPort,
  type SourcingResolvePort,
  type StopSourcingChatTurnCommand,
} from "../src/index.ts";
import { normalizeSourcingChecklistPredicateShape } from "../src/sourcing-chat-tools.ts";
import { deriveSafeNarrowing } from "../src/sourcing-safe-narrowing.ts";
import { sourcingChecklistSpecSchema } from "@provena/contracts";

const ids = {
  aiRun: "66666666-6666-4666-8666-666666666666",
  authUser: "11111111-1111-4111-8111-111111111111",
  claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  correlation: "88888888-8888-4888-8888-888888888888",
  idempotency: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  outbox: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  prompt: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  role: "33333333-3333-4333-8333-333333333333",
  strategy: "44444444-4444-4444-8444-444444444444",
  turn: "99999999-9999-4999-8999-999999999999",
  version: "55555555-5555-4555-8555-555555555555",
} as const;

const validSpec = Object.freeze({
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

const usage = (inputTokens: number, outputTokens: number) =>
  Object.freeze({
    cachedInputTokens: 0,
    inputTokens,
    outputTokens,
    reasoningTokens: 0,
    webSearchCalls: 0,
  });

function command(
  overrides: Partial<RequestSourcingChatTurnCommand> = {},
): RequestSourcingChatTurnCommand {
  return {
    actorAuthUserId: ids.authUser,
    actorMemberId: ids.member,
    correlationId: ids.correlation,
    idempotencyKey: ids.idempotency,
    message: "Find founding account executives who worked at Ramp",
    roleId: ids.role,
    strategyId: ids.strategy,
    ...overrides,
  };
}

function claim(
  overrides: Partial<SourcingChatTurnClaim> = {},
): SourcingChatTurnClaim {
  return {
    aiRunId: ids.aiRun,
    answers: null,
    baseEstimate: null,
    baseSpec: null,
    baseVersionEstimated: false,
    baseVersionId: null,
    claimToken: ids.claimToken,
    companyId: ids.company,
    companyName: "Warp",
    jobId: ids.job,
    kind: "message",
    memberMessage: "Find founding account executives who worked at Ramp",
    model: "gpt-5.6-luna",
    outputSchema: {},
    promptTemplate: "This prompt is a placeholder.",
    promptVersionId: ids.prompt,
    reasoningEffort: "medium",
    recentTurns: Object.freeze([]),
    roleId: ids.role,
    roleTitle: "Founding Account Executive",
    schemaVersion: 2,
    sources: Object.freeze([
      {
        kind: "role_brain",
        ordinal: 0,
        section: "must_have",
        text: "Owns pipeline",
      },
    ]),
    strategyId: null,
    turnId: ids.turn,
    ...overrides,
  };
}

function agent(outcome: SourcingChatAgentOutcome): SourcingChatAgentPort {
  return Object.freeze({ respond: vi.fn().mockResolvedValue(outcome) });
}

const clock = Object.freeze({
  now: () => new Date("2026-09-18T00:00:00.000Z"),
});

/** After the model's price came into force: the table reads the day of the call. */
const pricedClock = Object.freeze({
  now: () => new Date("2026-11-13T00:00:00.000Z"),
});

function drafted(
  spec: unknown = validSpec,
  assumptions: readonly string[] = [],
): SourcingChatAgentOutcome {
  return Object.freeze({
    assumptions,
    inputTokenCount: 10,
    outcome: "drafted" as const,
    outputTokenCount: 20,
    usage: usage(10, 20),
    questions: null,
    reply: "I added a title filter.",
    spec,
  });
}

function threadContext(
  overrides: Partial<SourcingChatTurnThreadContext> = {},
): SourcingChatTurnThreadContext {
  return {
    jobDescriptionText: null,
    locked: false,
    newestRunSource: null,
    promptText: null,
    queryPlan: null,
    ...overrides,
  };
}

/** The legacy port plus the doors a turn now claims and completes through.
 * `claimSourcingChatTurnV2` answers whatever `claimSourcingChatTurn` does, so
 * a test sets one claim whichever door the turn reads it from. */
function port(
  overrides: Partial<SourcingChatTurnPort> = {},
  extras: Partial<SourcingChatTurnEnvelopeStore & SourcingChatExaAdmission> & {
    thread?: SourcingChatTurnThreadContext;
  } = {},
) {
  const { thread, ...doorOverrides } = extras;
  const base = {
    admitSourcingChatLookup: vi.fn().mockResolvedValue({ outcome: "admitted" }),
    recordSourcingChatTurnProgress: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    claimSourcingChatTurn: vi
      .fn()
      .mockResolvedValue({ claim: claim(), outcome: "claimed" }),
    completeSourcingChatTurn: vi.fn().mockResolvedValue({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    }),
    deadLetterSourcingChatTurn: vi
      .fn()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "failed" }),
    requestSourcingChatTurn: vi.fn().mockResolvedValue({
      aiRunId: ids.aiRun,
      companyId: ids.company,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      outcome: "created",
      roleId: ids.role,
      strategyId: null,
      turnId: ids.turn,
      wasReplayed: false,
    }),
    stopSourcingChatTurn: vi.fn().mockResolvedValue({
      memberMessage: "Find founding account executives who worked at Ramp",
      outcome: "stopped",
      turnId: ids.turn,
    }),
    ...overrides,
  } satisfies SourcingChatTurnPort;
  return {
    ...base,
    admitExaCompanyLookup: vi
      .fn()
      .mockResolvedValue({ admissionId: ids.job, outcome: "admitted" }),
    claimSourcingChatTurnV2: vi.fn(async (jobId: string) => {
      const claimed = await base.claimSourcingChatTurn(jobId);
      return {
        claim: claimed,
        thread:
          claimed.outcome === "claimed" ? (thread ?? threadContext()) : null,
      };
    }),
    completeSourcingChatTurnEnvelope: vi.fn().mockResolvedValue({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    }),
    recordExaCompanyLookupCooldown: vi.fn().mockResolvedValue(undefined),
    recordSourcingChatTurnSpend: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    recordSourcingSystemTurn: vi.fn().mockResolvedValue(null),
    ...doorOverrides,
  };
}

function stopCommand(
  overrides: Partial<StopSourcingChatTurnCommand> = {},
): StopSourcingChatTurnCommand {
  return {
    actorAuthUserId: ids.authUser,
    actorMemberId: ids.member,
    correlationId: ids.correlation,
    roleId: ids.role,
    strategyId: ids.strategy,
    turnId: ids.turn,
    ...overrides,
  };
}

describe("sourcing chat turn error codes", () => {
  it("states the set the SQL allow-list and the column constraint hold", () => {
    expect([...sourcingChatTurnErrorCodes]).toEqual([
      "configuration_unavailable",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_permission_denied",
      "provider_rate_limited",
      "provider_refused",
      "provider_timeout",
      "provider_unavailable",
      "provider_unknown_failure",
      "sourcing_chat_output_invalid",
      "sourcing_chat_base_stale",
      "workflow_retries_exhausted",
    ]);
  });
});

describe("requesting a sourcing chat turn", () => {
  it("writes durable intent and answers with the identifiers the event carries", async () => {
    const database = port();
    const result = await requestSourcingChatTurn(database, command());

    expect(result).toStrictEqual({
      ok: true,
      turn: {
        aiRunId: ids.aiRun,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        roleId: ids.role,
        strategyId: null,
        turnId: ids.turn,
        wasReplayed: false,
      },
    });
  });

  it.each([
    [{ message: "   " }],
    [{ message: "a".repeat(4001) }],
    [{ actorMemberId: "not-a-uuid" }],
    [{ idempotencyKey: "" }],
  ])("refuses a request the door could not describe: %j", async (overrides) => {
    const database = port();
    const result = await requestSourcingChatTurn(database, command(overrides));
    expect(result.ok).toBe(false);
    expect(database.requestSourcingChatTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "sourcing_chat_turn_forbidden"],
    ["role_not_found", "sourcing_chat_turn_role_not_found"],
    ["role_locked", "role_locked"],
    ["role_brain_not_approved", "role_brain_not_approved"],
    ["turn_in_flight", "sourcing_chat_turn_conflict"],
    ["idempotency_conflict", "sourcing_chat_turn_conflict"],
    ["prompt_unavailable", "sourcing_chat_turn_unavailable"],
    ["strategy_empty", "sourcing_chat_turn_strategy_empty"],
    ["strategy_not_checklist", "sourcing_chat_turn_strategy_not_checklist"],
  ] as const)("maps door outcome %s to %s", async (outcome, code) => {
    const database = port({
      requestSourcingChatTurn: vi.fn().mockResolvedValue({ outcome }),
    });
    const result = await requestSourcingChatTurn(database, command());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });
});

describe("stopping a sourcing chat turn (PRO-454)", () => {
  it("hands the Member's own words back so the composer can restore them", async () => {
    const database = port();
    const result = await stopSourcingChatTurn(database, stopCommand());

    expect(result).toStrictEqual({
      memberMessage: "Find founding account executives who worked at Ramp",
      ok: true,
      outcome: "stopped",
      turnId: ids.turn,
    });
    expect(database.stopSourcingChatTurn).toHaveBeenCalledWith(stopCommand());
  });

  it("treats a second stop as the same success", async () => {
    const database = port({
      stopSourcingChatTurn: vi.fn().mockResolvedValue({
        memberMessage: "Find founding account executives who worked at Ramp",
        outcome: "already_stopped",
        turnId: ids.turn,
      }),
    });
    const result = await stopSourcingChatTurn(database, stopCommand());

    expect(result).toStrictEqual({
      memberMessage: "Find founding account executives who worked at Ramp",
      ok: true,
      outcome: "already_stopped",
      turnId: ids.turn,
    });
  });

  it.each([
    [{ actorMemberId: "not-a-uuid" }],
    [{ roleId: "" }],
    [{ strategyId: "not-a-uuid" }],
    [{ turnId: "not-a-uuid" }],
    [{ correlationId: "" }],
  ])("refuses an identifier it cannot describe: %j", async (overrides) => {
    const database = port();
    const result = await stopSourcingChatTurn(database, stopCommand(overrides));

    expect(result).toStrictEqual({
      error: { code: "sourcing_chat_turn_invalid", kind: "conflict" },
      ok: false,
    });
    expect(database.stopSourcingChatTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "sourcing_chat_turn_forbidden", "forbidden"],
    ["already_settled", "sourcing_chat_turn_already_settled", "conflict"],
    ["invalid_request", "sourcing_chat_turn_invalid", "conflict"],
    ["role_locked", "role_locked", "conflict"],
    ["role_not_found", "sourcing_chat_turn_not_found", "not_found"],
    ["thread_not_found", "sourcing_chat_turn_not_found", "not_found"],
    ["turn_not_found", "sourcing_chat_turn_not_found", "not_found"],
  ] as const)("maps door outcome %s to %s", async (outcome, code, kind) => {
    const database = port({
      stopSourcingChatTurn: vi.fn().mockResolvedValue({ outcome }),
    });
    const result = await stopSourcingChatTurn(database, stopCommand());

    expect(result).toStrictEqual({ error: { code, kind }, ok: false });
  });
});

describe("requesting an analysis (retired)", () => {
  it.each([
    [{}],
    [{ message: "Please be thorough" }],
    [
      {
        questionTurnId: ids.turn,
        answers: [{ optionId: "a", questionId: "q", text: null }],
      },
    ],
    [{ strategyId: "not-a-uuid" }],
  ])(
    "refuses an analysis before the door, whatever it carries: %j",
    async (overrides) => {
      const database = port();
      const result = await requestSourcingChatTurn(
        database,
        command({ kind: "analysis", message: "", ...overrides }),
      );
      expect(result).toEqual({
        error: {
          code: "sourcing_chat_turn_analysis_retired",
          kind: "conflict",
        },
        ok: false,
      });
      expect(database.requestSourcingChatTurn).not.toHaveBeenCalled();
    },
  );

  it("still sends an ordinary message to the door", async () => {
    const database = port();
    const result = await requestSourcingChatTurn(database, command());
    expect(result.ok).toBe(true);
    expect(database.requestSourcingChatTurn).toHaveBeenCalledOnce();
  });
});

describe("running a sourcing chat turn", () => {
  it("completes with a changed spec", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(validSpec, ["Assumed Ramp means the company Ramp."])),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      pricedClock,
    );

    expect(result).toStrictEqual({
      errorCode: null,
      failureReason: null,
      jobId: ids.job,
      outcome: "completed",
      repairRoundUsed: false,
      resultVersionId: ids.version,
      retryAt: null,
      strategyId: ids.strategy,
      toolCallCount: 0,
      turnId: ids.turn,
      versionNumber: 1,
    });
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentReply: "I added a title filter.",
        // gpt-5.6-luna: 10 input at 200 and 20 output at 1,200 nano-USD a token.
        aiCost: { costMicroUsd: 26, status: "calculated" },
        aiRunId: ids.aiRun,
        assumptions: ["Assumed Ramp means the company Ramp."],
        claimToken: ids.claimToken,
        criteriaDisplayText: "No ranking criteria yet.",
        filtersDisplayText: expect.any(String),
        jobId: ids.job,
        spec: validSpec,
      }),
    );
  });

  it("records a turn whose rounds reported no usage as unknown, never a calculated zero", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      agent(
        Object.freeze({
          ...drafted(validSpec),
          usage: null,
        }),
      ),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      pricedClock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ aiCost: { status: "unknown" } }),
    );
  });

  it("completes a first-turn clarifying question with a null spec and no display text", async () => {
    const database = port({
      completeSourcingChatTurn: vi.fn().mockResolvedValue({
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: null,
        turnId: ids.turn,
        versionNumber: null,
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent(
        Object.freeze({
          assumptions: [],
          inputTokenCount: 5,
          outcome: "drafted" as const,
          outputTokenCount: 5,
          usage: usage(5, 5),
          questions: null,
          reply: "Should this include contractors, or full-time only?",
          spec: null,
        }),
      ),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("unchanged");
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentReply: "Should this include contractors, or full-time only?",
        criteriaDisplayText: null,
        filtersDisplayText: null,
        spec: null,
      }),
    );
  });

  it("fails terminally when a company id is not already in the base spec", async () => {
    const database = port();
    const specWithUnknownCompanyId = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([999]),
          field: "current_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Ramp"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(specWithUnknownCompanyId)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: {
          companyIds: [999],
          reason: "spec_company_ungrounded",
        },
        output: {
          assumptions: [],
          reply: "I added a title filter.",
          spec: specWithUnknownCompanyId,
        },
        retryable: false,
      }),
    );
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("accepts a company id already carried by the base spec", async () => {
    const specWithKnownCompanyId = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([42]),
          field: "current_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Ramp"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const database = port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({
        claim: claim({ baseSpec: specWithKnownCompanyId }),
        outcome: "claimed",
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(specWithKnownCompanyId)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ spec: specWithKnownCompanyId }),
    );
  });

  it("fails terminally when the spec compiles to no filters at all", async () => {
    const database = port();
    const emptySpec = Object.freeze({
      filters: Object.freeze([]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(emptySpec)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: {
          issues: [{ code: "empty_filters", path: "filters" }],
          reason: "spec_compile_failed",
        },
        output: {
          assumptions: [],
          reply: "I added a title filter.",
          spec: emptySpec,
        },
        retryable: false,
      }),
    );
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("reports an unchanged spec without treating it as a failure", async () => {
    const database = port({
      completeSourcingChatTurn: vi.fn().mockResolvedValue({
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted()),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("unchanged");
    expect(result.resultVersionId).toBeNull();
  });

  it("fails terminally when the agent's spec does not parse", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted({ not: "a valid spec" })),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: {
          // S7 (PRO-306): a spec that does not claim to be a checklist is
          // judged by the legacy branch alone, so its own issues are named
          // rather than one `invalid_union` at the root.
          issues: [
            { code: "invalid_type", path: "filters" },
            { code: "invalid_type", path: "ranking" },
            { code: "invalid_value", path: "sort" },
            { code: "unrecognized_keys", path: "(root)" },
          ],
          reason: "spec_schema_invalid",
        },
        output: {
          assumptions: [],
          reply: "I added a title filter.",
          spec: { not: "a valid spec" },
        },
        retryable: false,
      }),
    );
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("records a retryable agent failure and asks the caller to throw", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent({
        errorCode: "provider_timeout",
        outcome: "failed",
        retryable: true,
      }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("retryable_failure");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "provider_timeout",
        retryable: true,
      }),
    );
  });

  it("records a terminal agent failure", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent({
        errorCode: "provider_refused",
        outcome: "failed",
        retryable: false,
      }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("failed");
  });

  it("reports a stopped turn as stale, not failed, when the model fails after the stop", async () => {
    const database = port({
      failSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "stale" }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent({
        errorCode: "provider_timeout",
        outcome: "failed",
        retryable: true,
      }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("stale");
    expect(result.errorCode).toBeNull();
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("does not run the agent for a job whose turn was stopped before it was claimed", async () => {
    const respond = vi.fn();
    const database = port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "stale" }),
    });
    const result = await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("stale");
    expect(respond).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("treats a thrown adapter as an unknown, retryable failure", async () => {
    const database = port();
    const throwing: SourcingChatAgentPort = Object.freeze({
      respond: vi.fn().mockRejectedValue(new Error("network exploded")),
    });
    const result = await runSourcingChatTurn(
      database,
      throwing,
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("retryable_failure");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_unknown_failure" }),
    );
  });

  it("asks the caller to retry after a busy claim without calling the agent", async () => {
    const respond = vi.fn();
    const database = port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({
        outcome: "busy",
        retryAt: "2026-09-18T00:03:00.000Z",
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );
    expect(result).toStrictEqual({
      errorCode: null,
      failureReason: null,
      jobId: ids.job,
      outcome: "retryable_failure",
      repairRoundUsed: false,
      resultVersionId: null,
      retryAt: "2026-09-18T00:03:00.000Z",
      strategyId: null,
      toolCallCount: 0,
      turnId: null,
      versionNumber: null,
    });
    expect(respond).not.toHaveBeenCalled();
  });

  it("reports a stale base without calling it a failure", async () => {
    const database = port({
      completeSourcingChatTurn: vi.fn().mockResolvedValue({
        outcome: "stale",
        strategyId: ids.strategy,
        turnId: ids.turn,
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted()),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("stale");
    expect(result.strategyId).toBe(ids.strategy);
  });

  it("refuses a job id that is not a UUID without calling the port", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted()),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      "not-a-uuid",
      clock,
    );
    expect(result.outcome).toBe("not_found");
    expect(database.claimSourcingChatTurn).not.toHaveBeenCalled();
  });
});

describe("checklist envelopes (S1, PRO-300)", () => {
  const validChecklistSpec = Object.freeze({
    kind: "checklist" as const,
    schemaVersion: 1 as const,
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include" as const,
        radiusKm: null,
        values: Object.freeze(["SDR", "BDR"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable" as const,
    requirements: Object.freeze([
      Object.freeze({
        id: "worked-at-ramp",
        label: "Worked at Ramp",
        rule: Object.freeze({
          kind: "employer" as const,
          quantifier: "any" as const,
          companyIds: Object.freeze([101]),
          values: Object.freeze(["Ramp"]),
        }),
        allowance: Object.freeze({ min: null, max: null }),
        origin: "agent" as const,
      }),
    ]),
    definitions: Object.freeze([]) as readonly never[],
    notes: Object.freeze({
      assumptions: Object.freeze([]),
      answers: Object.freeze([]),
    }),
  });

  it("completes a checklist envelope whose employer id is already known from the base spec", async () => {
    const database = port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({
        claim: claim({
          baseSpec: {
            filters: [
              {
                companyIds: [101],
                field: "current_company",
                max: null,
                min: null,
                mode: "include",
                radiusKm: null,
                values: ["Ramp"],
              },
            ],
            ranking: [],
            sort: "stable",
          },
        }),
        outcome: "claimed",
      }),
    });
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(validChecklistSpec, ["Reused the known Ramp id."])),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          kind: "checklist",
          requirements: [
            expect.objectContaining({
              id: "worked-at-ramp",
              rule: expect.objectContaining({
                companyIds: [101],
                values: ["Ramp"],
              }),
            }),
          ],
        }),
      }),
    );
  });

  it("persists the experience ceiling derived from an age requirement the model wrote without one (T5, PRO-312)", async () => {
    const database = port();
    const ageChecklist = {
      ...validChecklistSpec,
      requirements: [
        {
          id: "under-26",
          label: "Under 26",
          rule: { kind: "estimated_age" as const, max: 25, min: null },
          allowance: { min: null, max: null },
          origin: "agent" as const,
        },
      ],
    };
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(ageChecklist, ["Read under 26 as an age ceiling."])),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    const saved = vi.mocked(database.completeSourcingChatTurn).mock.calls[0]![0]
      .spec;
    expect(saved).not.toBeNull();
    const experience = (
      saved as { filters: readonly Record<string, unknown>[] }
    ).filters.find((filter) => filter.field === "years_of_experience");
    // 25 - 16 + the default allowance of 2 + 2 years of margin.
    expect(experience).toMatchObject({
      derived: { fromRequirementIds: ["under-26"] },
      max: 13,
      min: null,
      mode: "include",
    });
    expect(compileSourcingSearch(saved, { asOfDateUtc: "2026-09-25" }).ok).toBe(
      true,
    );
  });

  it("refuses spec_company_ungrounded when a requirement's employer id is neither in the base spec nor grounded this turn", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(validChecklistSpec)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: expect.objectContaining({
          reason: "spec_company_ungrounded",
        }),
      }),
    );
  });

  // S6 (PRO-305) lifts S1's ban on a checklist ranking judgement preference:
  // the turn now completes and persists it exactly like a signal preference.
  it("accepts a checklist ranking preference that is a judgement criterion", async () => {
    const specWithJudgementPreference = {
      ...validChecklistSpec,
      requirements: [],
      ranking: [
        {
          companyIds: null,
          kind: "judgement",
          max: null,
          min: null,
          signal: null,
          text: "Seems ambitious",
          values: null,
          weight: "medium",
        },
      ],
    };
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(specWithJudgementPreference)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          kind: "checklist",
          ranking: [
            expect.objectContaining({
              kind: "judgement",
              text: "Seems ambitious",
            }),
          ],
        }),
      }),
    );
  });
});

describe("the resolve tool's grounding check (F8, PRO-258)", () => {
  const specWithToolGroundedId = Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: Object.freeze([101]),
        field: "current_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        // The model's own placeholder text for the id -- code must overwrite
        // this with the tool's canonical name before it is ever persisted.
        values: Object.freeze(["ramp inc (placeholder)"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });

  function resolvePort(
    overrides: Partial<SourcingResolvePort> = {},
  ): SourcingResolvePort {
    return Object.freeze({
      resolveCompanies: vi.fn().mockResolvedValue({
        outcome: "answered",
        results: [
          {
            droppedCount: 0,
            matches: [
              {
                companyId: 101,
                confidence: 0.97,
                domain: "ramp.com",
                name: "Ramp",
              },
            ],
            query: "Ramp",
          },
        ],
      }),
      suggestValues: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
      ...overrides,
    });
  }

  function explorePort(
    overrides: Partial<SourcingExploreValuesPort> = {},
  ): SourcingExploreValuesPort {
    return Object.freeze({
      exploreValues: vi.fn().mockResolvedValue({
        outcome: "answered",
        values: ["Founding Account Executive"],
      }),
      ...overrides,
    });
  }

  /** A fake agent that drives one tool round through `request.tools` before
   * answering with a spec, the way the real OpenAI adapter's loop would. */
  function toolUsingAgent(spec: unknown): SourcingChatAgentPort {
    return Object.freeze({
      respond: vi.fn(async (request) => {
        if (request.tools !== null) {
          await request.tools.executeRound([
            {
              callId: "call-1",
              name: "resolve",
              rawArguments: JSON.stringify({
                kind: "company",
                queries: ["Ramp"],
              }),
            },
          ]);
        }
        return drafted(spec, [
          "Resolved Ramp to its exact dataset company id.",
        ]);
      }),
    });
  }

  it("accepts a company id this turn's resolve tool grounded and never in the base spec", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      toolUsingAgent(specWithToolGroundedId),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(result.toolCallCount).toBe(1);
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("overwrites the tool-grounded id's parallel value with the tool's canonical name before persisting", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      toolUsingAgent(specWithToolGroundedId),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          filters: [
            expect.objectContaining({ companyIds: [101], values: ["Ramp"] }),
          ],
        }),
      }),
    );
  });

  it("refuses a spec whose canonical-name rewrite collides two distinct ids onto one name", async () => {
    const database = port();
    const twoRamps = Object.freeze({
      ...specWithToolGroundedId,
      filters: Object.freeze([
        Object.freeze({
          ...specWithToolGroundedId.filters[0],
          companyIds: Object.freeze([101, 202]),
          values: Object.freeze(["Ramp (fintech)", "Ramp (agency)"]),
        }),
      ]),
    });
    const result = await runSourcingChatTurn(
      database,
      toolUsingAgent(twoRamps),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort({
          resolveCompanies: vi.fn().mockResolvedValue({
            outcome: "answered",
            results: [
              {
                droppedCount: 0,
                matches: [
                  {
                    companyId: 101,
                    confidence: 1,
                    domain: "ramp.com",
                    name: "Ramp",
                  },
                  {
                    companyId: 202,
                    confidence: 1,
                    domain: "ramp.agency",
                    name: "Ramp",
                  },
                ],
                query: "Ramp",
              },
            ],
          }),
        }),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: {
          issues: [{ code: "custom", path: "filters.0.values" }],
          reason: "spec_regrounded_invalid",
        },
        output: {
          assumptions: ["Resolved Ramp to its exact dataset company id."],
          reply: "I added a title filter.",
          spec: twoRamps,
        },
      }),
    );
  });

  it("still refuses an id the resolve tool never returned this turn", async () => {
    const database = port();
    const specWithUngroundedId = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([999]),
          field: "current_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Some Company"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    // This agent never calls the tool at all, so nothing is grounded.
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(specWithUngroundedId)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "sourcing_chat_output_invalid" }),
    );
  });

  it("fills a grounded companyIds filter's null values before validating, completing the turn with the canonical name", async () => {
    const database = port();
    // The model-facing structured-output schema is nullable everywhere in
    // strict mode, so `values: null` beside a tool-grounded `companyIds` is a
    // legal model answer that must still be filled and persisted correctly.
    const specWithNullValues = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([101]),
          field: "current_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: null,
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });

    const result = await runSourcingChatTurn(
      database,
      toolUsingAgent(specWithNullValues),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          filters: [
            expect.objectContaining({ companyIds: [101], values: ["Ramp"] }),
          ],
        }),
      }),
    );
  });

  it("still refuses an ungrounded id carrying null values, exactly as a placeholder value would fail today", async () => {
    const database = port();
    const specWithUngroundedNullValues = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: Object.freeze([999]),
          field: "current_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: null,
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    // This agent never calls the tool at all, so nothing is grounded and
    // there is no name to fill id 999's null values with.
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(specWithUngroundedNullValues)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        retryable: false,
      }),
    );
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("offers no tools to the agent when every tool port is unavailable (tool-free fallback)", async () => {
    const database = port();
    const respond = vi.fn().mockResolvedValue(drafted());
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({ tools: null }),
    );
  });

  it("offers the tool to the agent when a real resolve port is configured", async () => {
    const database = port();
    const respond = vi.fn().mockResolvedValue(drafted());
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: expect.objectContaining({
          definitions: expect.arrayContaining([
            expect.objectContaining({ name: "resolve" }),
          ]),
        }),
      }),
    );
  });

  it("offers the tool to the agent when a real explore port is configured", async () => {
    const database = port();
    const respond = vi.fn().mockResolvedValue(drafted());
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: explorePort(),
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: expect.objectContaining({
          definitions: expect.arrayContaining([
            expect.objectContaining({ name: "explore_values" }),
          ]),
        }),
      }),
    );
  });

  it("reports the turn as stale, with no completion, when the tool loop goes stale mid-round", async () => {
    // A stale admission (another attempt has already taken over this job's
    // claim) is decided by `executor.isStale()` after the agent returns,
    // independent of whatever the agent itself answered.
    const staleAgent: SourcingChatAgentPort = Object.freeze({
      respond: vi.fn(async (request) => {
        if (request.tools !== null) {
          await request.tools.executeRound([
            {
              callId: "call-1",
              name: "resolve",
              rawArguments: JSON.stringify({
                kind: "company",
                queries: ["Ramp"],
              }),
            },
          ]);
        }
        return drafted();
      }),
    });
    const staleDatabase = port({
      admitSourcingChatLookup: vi.fn().mockResolvedValue({ outcome: "stale" }),
    });
    const result = await runSourcingChatTurn(
      staleDatabase,
      staleAgent,
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("stale");
    expect(staleDatabase.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(staleDatabase.failSourcingChatTurn).not.toHaveBeenCalled();
  });

  describe("a match whose canonical name fails the filter-value literal rule is never grounded (PRO-299)", () => {
    // Shaped after the real 2026-09-25 production case (Crustdata company
    // 1257933, `"Zerocoder | All top AI models in one place l AI Academy l
    // AI Experts"`) with an invented id and name.
    const pipeNamedMatch = Object.freeze({
      companyId: 1_257_933,
      confidence: 0.9,
      domain: null,
      name: "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
    });

    function resolvePortWithPipeMatch(): SourcingResolvePort {
      return resolvePort({
        resolveCompanies: vi.fn().mockResolvedValue({
          outcome: "answered",
          results: [
            {
              droppedCount: 0,
              matches: [
                {
                  companyId: 101,
                  confidence: 0.97,
                  domain: "ramp.com",
                  name: "Ramp",
                },
                pipeNamedMatch,
              ],
              query: "Ramp",
            },
          ],
        }),
      });
    }

    it("completes with the pipe-named match absent when the agent uses only the groundable id", async () => {
      const database = port();
      const result = await runSourcingChatTurn(
        database,
        toolUsingAgent(specWithToolGroundedId),
        {
          companyFacts: null,
          companyLookup: unavailableSourcingCompanyLookup,
          explore: unavailableSourcingExploreValues,
          findCompanies: unavailableSourcingFindCompanies,
          preview: unavailableSourcingPeoplePreview,
          resolve: resolvePortWithPipeMatch(),
        },
        ids.job,
        clock,
      );

      expect(result.outcome).toBe("completed");
      expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
      expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          spec: expect.objectContaining({
            filters: [
              expect.objectContaining({ companyIds: [101], values: ["Ramp"] }),
            ],
          }),
        }),
      );
    });

    it("refuses the dropped id as spec_company_ungrounded, never spec_regrounded_invalid, when the agent still uses it with a placeholder value", async () => {
      const database = port();
      const specWithDroppedId = Object.freeze({
        ...specWithToolGroundedId,
        filters: Object.freeze([
          Object.freeze({
            ...specWithToolGroundedId.filters[0],
            companyIds: Object.freeze([101, 1_257_933]),
            values: Object.freeze(["Ramp", "zerocoder (placeholder)"]),
          }),
        ]),
      });
      const result = await runSourcingChatTurn(
        database,
        toolUsingAgent(specWithDroppedId),
        {
          companyFacts: null,
          companyLookup: unavailableSourcingCompanyLookup,
          explore: unavailableSourcingExploreValues,
          findCompanies: unavailableSourcingFindCompanies,
          preview: unavailableSourcingPeoplePreview,
          resolve: resolvePortWithPipeMatch(),
        },
        ids.job,
        clock,
      );

      expect(result.outcome).toBe("failed");
      expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
      expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          errorCode: "sourcing_chat_output_invalid",
          errorDetail: {
            companyIds: [1_257_933],
            reason: "spec_company_ungrounded",
          },
        }),
      );
    });

    // Deviates from the plan's stated expectation of `spec_company_ungrounded`
    // here: verified directly against `fillGroundedSourcingSpecCompanyNames`
    // and `sourcingSearchSpecSchema` that an ungrounded id's `values` stays
    // `null` (nothing can fill it) and the "company" field type's own schema
    // rule requires a non-null `values` array whenever `companyIds` is
    // non-empty, so this still fails the *first* parse -- exactly as an
    // ungrounded id with null values already did before this fix (see
    // "still refuses an ungrounded id carrying null values" above). The
    // regression this fix actually closes is that a *grounded* pipe name used
    // to reach that same first parse and fail it for a different reason (the
    // literal itself, not a missing array) -- see the completion test above,
    // which proves the pipe name is never grounded at all.
    it("still refuses the dropped id carrying null values as spec_schema_invalid, since nothing can fill a name for an id that was never grounded", async () => {
      const database = port();
      const specWithDroppedIdNullValues = Object.freeze({
        filters: Object.freeze([
          Object.freeze({
            companyIds: Object.freeze([1_257_933]),
            field: "current_company",
            max: null,
            min: null,
            mode: "include",
            radiusKm: null,
            values: null,
          }),
        ]),
        ranking: Object.freeze([]),
        sort: "stable",
      });
      const result = await runSourcingChatTurn(
        database,
        toolUsingAgent(specWithDroppedIdNullValues),
        {
          companyFacts: null,
          companyLookup: unavailableSourcingCompanyLookup,
          explore: unavailableSourcingExploreValues,
          findCompanies: unavailableSourcingFindCompanies,
          preview: unavailableSourcingPeoplePreview,
          resolve: resolvePortWithPipeMatch(),
        },
        ids.job,
        clock,
      );

      expect(result.outcome).toBe("failed");
      expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
      expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          errorCode: "sourcing_chat_output_invalid",
          errorDetail: expect.objectContaining({
            reason: "spec_schema_invalid",
          }),
        }),
      );
    });
  });
});

describe("the find_companies tool's grounding check (F11, PRO-261)", () => {
  const specWithFoundCompanyId = Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: Object.freeze([202]),
        field: "past_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        // The model's own placeholder text -- code must overwrite this with
        // the tool's canonical name before it is ever persisted.
        values: Object.freeze(["fast co (placeholder)"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });

  function findCompaniesPort(
    overrides: Partial<SourcingFindCompaniesPort> = {},
  ): SourcingFindCompaniesPort {
    return Object.freeze({
      provider: "crust" as const,
      findCompanies: vi.fn().mockResolvedValue({
        companies: [
          {
            acquisitionStatus: null,
            companyId: 202,
            growth12mPercent: 220,
            growth3mPercent: 40,
            growth6mPercent: 90,
            headcount: 120,
            lastFundingRoundType: "series_a",
            lastFundraiseOn: "2026-03-12",
            name: "Synthetic Fast Co",
          },
        ],
        creditsUsedMilli: 60,
        dispatched: true,
        droppedCount: 0,
        outcome: "accepted",
        totalCount: 4_753,
      }),
      ...overrides,
    });
  }

  function findCompaniesUsingAgent(spec: unknown): SourcingChatAgentPort {
    return Object.freeze({
      respond: vi.fn(async (request) => {
        if (request.tools !== null) {
          await request.tools.executeRound([
            {
              callId: "call-1",
              name: "find_companies",
              rawArguments: JSON.stringify({
                filters: [
                  {
                    field: "headcount_growth_12m",
                    max: null,
                    min: "100",
                    values: null,
                  },
                ],
                limit: 10,
              }),
            },
          ]);
        }
        return drafted(spec, [
          "Defined high-growth as 100%+ 12-month headcount growth.",
        ]);
      }),
    });
  }

  it("accepts a company id this turn's find_companies tool grounded and overwrites its canonical name", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      findCompaniesUsingAgent(specWithFoundCompanyId),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: findCompaniesPort(),
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          filters: [
            expect.objectContaining({
              companyIds: [202],
              values: ["Synthetic Fast Co"],
            }),
          ],
        }),
      }),
    );
  });

  it("refuses a company id find_companies never returned and the base spec never carried", async () => {
    const database = port();
    const specWithUngroundedId = Object.freeze({
      ...specWithFoundCompanyId,
      filters: Object.freeze([
        Object.freeze({
          ...specWithFoundCompanyId.filters[0],
          companyIds: Object.freeze([999_999]),
        }),
      ]),
    });
    const result = await runSourcingChatTurn(
      database,
      findCompaniesUsingAgent(specWithUngroundedId),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: findCompaniesPort(),
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("failed");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "sourcing_chat_output_invalid" }),
    );
  });
});

describe("preview_people's filters-equality rule (F9, PRO-259)", () => {
  const syntheticPreviewRow = Object.freeze({
    basic_profile: Object.freeze({
      current_title: "Founding Account Executive",
      headline: "Founding AE",
      location: "New York, NY",
      name: "Synthetic Sample Person",
    }),
    crustdata_person_id: "crust-synthetic-preview-1",
    education: Object.freeze({ schools: Object.freeze([]) }),
    experience: Object.freeze({
      employment_details: Object.freeze({ current: [], past: [] }),
    }),
    professional_network: Object.freeze({}),
    social_handles: Object.freeze({
      professional_network_identifier: Object.freeze({
        profile_url: "https://www.linkedin.com/in/synthetic-sample-person",
      }),
    }),
  });

  function previewPort(overrides: Partial<SourcingPeoplePreviewPort> = {}) {
    return Object.freeze({
      provider: "crust" as const,
      previewPeople: vi.fn().mockResolvedValue({
        creditsUsedMilli: 30,
        dispatched: true,
        outcome: "accepted" as const,
        profiles: [syntheticPreviewRow],
        remarks: [],
        totalCount: 42,
        totalCountRelation: null,
      }),
      ...overrides,
    }) satisfies SourcingPeoplePreviewPort;
  }

  /** Drives one `preview_people` round with the given spec before answering
   * with `finalSpec` (defaults to the same spec, so the compiled filters
   * match unless the caller changes it). */
  function previewingAgent(
    previewSpec: unknown,
    finalSpec: unknown = previewSpec,
  ): SourcingChatAgentPort {
    return Object.freeze({
      respond: vi.fn(async (request) => {
        if (request.tools !== null) {
          await request.tools.executeRound([
            {
              callId: "preview-1",
              name: "preview_people",
              rawArguments: JSON.stringify({ sample: 5, spec: previewSpec }),
            },
          ]);
        }
        return drafted(finalSpec);
      }),
    });
  }

  it("keeps the preview's samples when its compiled filters equal the final saved spec", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      previewingAgent(validSpec),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: previewPort(),
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        preview: expect.objectContaining({
          matchCount: 42,
          samples: expect.arrayContaining([
            expect.objectContaining({ fullName: "Synthetic Sample Person" }),
          ]),
        }),
      }),
    );
  });

  it("discards the preview's samples when the final saved spec differs from what was previewed", async () => {
    const differentSpec = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Head of Sales"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const database = port();
    await runSourcingChatTurn(
      database,
      previewingAgent(validSpec, differentSpec),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: previewPort(),
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ preview: null }),
    );
  });

  it("passes a null preview for a question-only turn even after a preview call", async () => {
    const database = port();
    const respond = vi.fn(async (request) => {
      if (request.tools !== null) {
        await request.tools.executeRound([
          {
            callId: "preview-1",
            name: "preview_people",
            rawArguments: JSON.stringify({ sample: 5, spec: validSpec }),
          },
        ]);
      }
      return Object.freeze({
        assumptions: [],
        inputTokenCount: 5,
        outcome: "drafted" as const,
        outputTokenCount: 5,
        usage: usage(5, 5),
        questions: null,
        reply: "Should this include contractors, or full-time only?",
        spec: null,
      });
    });
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: previewPort(),
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ preview: null, spec: null }),
    );
  });

  it("offers preview_people to the agent when a real preview port is configured", async () => {
    const database = port();
    const respond = vi.fn().mockResolvedValue(drafted());
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: previewPort(),
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: expect.objectContaining({
          definitions: expect.arrayContaining([
            expect.objectContaining({ name: "preview_people" }),
          ]),
        }),
      }),
    );
  });
});

describe("hosted web_search sources reaching complete (F12, PRO-262)", () => {
  /** A fake agent that drives one hosted `web_search` round through
   * `request.tools.recordHostedRound` before answering, the way the real
   * OpenAI adapter's loop would after a response carrying a
   * `web_search_call` item. */
  function webSearchUsingAgent(spec: unknown): SourcingChatAgentPort {
    return Object.freeze({
      respond: vi.fn(async (request) => {
        if (request.tools !== null) {
          await request.tools.recordHostedRound({
            sources: [
              { title: "YC W21 batch", url: "https://ycombinator.com/w21" },
            ],
            webSearchCalls: 1,
          });
        }
        return drafted(spec, ["Found the YC W21 batch on the web."]);
      }),
    });
  }

  function resolvePort(
    overrides: Partial<SourcingResolvePort> = {},
  ): SourcingResolvePort {
    return Object.freeze({
      resolveCompanies: vi
        .fn()
        .mockResolvedValue({ outcome: "answered", results: [] }),
      suggestValues: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
      ...overrides,
    });
  }

  it("persists the consulted sources a hosted web_search round recorded", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      webSearchUsingAgent(validSpec),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        webSources: [
          { title: "YC W21 batch", url: "https://ycombinator.com/w21" },
        ],
      }),
    );
  });

  it("persists an empty webSources array when no search ran", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      agent(drafted(validSpec)),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ webSources: [] }),
    );
  });

  it("persists consulted sources on a null-spec clarifying question too", async () => {
    const database = port();
    await runSourcingChatTurn(
      database,
      webSearchUsingAgent(null),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: resolvePort(),
      },
      ids.job,
      clock,
    );

    expect(database.completeSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: null,
        webSources: [
          { title: "YC W21 batch", url: "https://ycombinator.com/w21" },
        ],
      }),
    );
  });

  it("never offers hostedWebSearch when resolve is unavailable", async () => {
    const database = port();
    const respond = vi.fn().mockResolvedValue(drafted());
    await runSourcingChatTurn(
      database,
      Object.freeze({ respond }),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(respond).toHaveBeenCalledWith(
      expect.objectContaining({ tools: null }),
    );
  });
});

describe("precise schema diagnostics and the repair validator (S7, PRO-306)", () => {
  const noTools = {
    companyFacts: null,
    companyLookup: unavailableSourcingCompanyLookup,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
  } as const;

  const checklistSpec = Object.freeze({
    definitions: Object.freeze([]),
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["SDR"]),
      }),
    ]),
    kind: "checklist",
    notes: Object.freeze({
      answers: Object.freeze([]),
      assumptions: Object.freeze([]),
    }),
    ranking: Object.freeze([]),
    requirements: Object.freeze([
      Object.freeze({
        allowance: Object.freeze({ max: null, min: null }),
        id: "promoted",
        label: "Promoted at least once",
        origin: "agent",
        rule: Object.freeze({ kind: "promotion_count", max: null, min: 1 }),
      }),
    ]),
    schemaVersion: 1,
    sort: "stable",
  });

  async function failureDetailFor(spec: unknown) {
    const database = port();
    await runSourcingChatTurn(
      database,
      agent(drafted(spec)),
      noTools,
      ids.job,
      clock,
    );
    return vi.mocked(database.failSourcingChatTurn).mock.calls[0]![0]
      .errorDetail;
  }

  it("names the checklist schema's own issue for an empty search pool instead of invalid_union", async () => {
    const detail = await failureDetailFor({ ...checklistSpec, filters: [] });

    expect(detail).toEqual({
      issues: [{ code: "too_small", path: "filters" }],
      reason: "spec_schema_invalid",
    });
  });

  it("names a checklist spec's bad field without the legacy branch's unrelated issues", async () => {
    const detail = await failureDetailFor({
      ...checklistSpec,
      sort: "not_a_real_sort",
    });

    expect(detail).toEqual({
      issues: [{ code: "invalid_value", path: "sort" }],
      reason: "spec_schema_invalid",
    });
  });

  it("still judges a spec with no kind by the legacy branch", async () => {
    const detail = await failureDetailFor({
      filters: [],
      ranking: [],
      sort: "not_a_real_sort",
    });

    expect(detail).toEqual({
      issues: [{ code: "invalid_value", path: "sort" }],
      reason: "spec_schema_invalid",
    });
  });

  it("keeps the issue list bounded and content-free", async () => {
    const detail = await failureDetailFor({
      ...checklistSpec,
      filters: [],
      requirements: Array.from({ length: 30 }, () => ({ nope: "x" })),
    });

    expect(detail?.issues?.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(detail)).not.toContain("nope");
  });

  describe("the validator handed to the agent", () => {
    async function validator(
      overrides: Partial<SourcingChatTurnPort> = {},
    ): Promise<
      NonNullable<
        Parameters<SourcingChatAgentPort["respond"]>[0]["validateEnvelope"]
      >
    > {
      const respond = vi.fn().mockResolvedValue(drafted());
      await runSourcingChatTurn(
        port(overrides),
        Object.freeze({ respond }),
        noTools,
        ids.job,
        clock,
      );
      const request = respond.mock.calls[0]![0] as Parameters<
        SourcingChatAgentPort["respond"]
      >[0];
      return request.validateEnvelope!;
    }

    it("accepts a valid spec, a clarifying question and a valid question bundle", async () => {
      const validate = await validator();

      expect(validate({ questions: null, spec: checklistSpec })).toBeNull();
      expect(validate({ questions: null, spec: null })).toBeNull();
      expect(
        validate({
          questions: [
            {
              defaultOptionId: "a",
              id: "growth",
              options: [
                { id: "a", label: "Today" },
                { id: "b", label: "While there" },
              ],
              prompt: "Measure growth today or while they were there?",
            },
          ],
          spec: null,
        }),
      ).toBeNull();
    });

    it("reports an empty pool with the schema path, code and our own message", async () => {
      const validate = await validator();

      const issues = validate({
        questions: null,
        spec: { ...checklistSpec, filters: [] },
      });

      expect(issues).toHaveLength(1);
      expect(issues![0]).toMatchObject({ code: "too_small", path: "filters" });
      expect(issues![0]!.message.length).toBeGreaterThan(0);
      expect(issues![0]!.message.length).toBeLessThanOrEqual(300);
    });

    it("reports an ungrounded company id", async () => {
      const validate = await validator();

      const issues = validate({
        questions: null,
        spec: {
          ...checklistSpec,
          requirements: [
            {
              allowance: { max: null, min: null },
              id: "worked-at-ramp",
              label: "Worked at Ramp",
              origin: "agent",
              rule: {
                companyIds: [555],
                kind: "employer",
                quantifier: "any",
                values: ["Ramp"],
              },
            },
          ],
        },
      });

      expect(issues).toEqual([
        expect.objectContaining({
          code: "company_ungrounded",
          message: expect.stringContaining("555"),
          path: "companyIds",
        }),
      ]);
    });

    it("reports questions returned together with a spec", async () => {
      const validate = await validator();

      const issues = validate({
        questions: [{ id: "x" }],
        spec: checklistSpec,
      });

      expect(issues).toEqual([
        expect.objectContaining({ code: "questions_with_spec" }),
      ]);
    });

    it("reports a malformed question bundle", async () => {
      const validate = await validator();

      const issues = validate({ questions: [{ id: "x" }], spec: null });

      expect(issues?.length).toBeGreaterThan(0);
      expect(issues![0]!.path).toContain("0");
    });
  });

  describe("the repair flag", () => {
    it("reaches the result of a completed turn", async () => {
      const result = await runSourcingChatTurn(
        port(),
        agent({ ...(drafted() as object), repairRoundUsed: true } as never),
        noTools,
        ids.job,
        clock,
      );

      expect(result.outcome).toBe("completed");
      expect(result.repairRoundUsed).toBe(true);
    });

    it("reaches the result of a turn the still-invalid answer failed", async () => {
      const result = await runSourcingChatTurn(
        port(),
        agent({
          ...(drafted({ ...checklistSpec, filters: [] }) as object),
          repairRoundUsed: true,
        } as never),
        noTools,
        ids.job,
        clock,
      );

      expect(result.outcome).toBe("failed");
      expect(result.repairRoundUsed).toBe(true);
    });

    it("reaches the result of an adapter failure", async () => {
      const result = await runSourcingChatTurn(
        port(),
        agent({
          errorCode: "sourcing_chat_output_invalid",
          outcome: "failed",
          repairRoundUsed: true,
          retryable: false,
        }),
        noTools,
        ids.job,
        clock,
      );

      expect(result.repairRoundUsed).toBe(true);
    });

    it("defaults to false", async () => {
      const result = await runSourcingChatTurn(
        port(),
        agent(drafted()),
        noTools,
        ids.job,
        clock,
      );

      expect(result.repairRoundUsed).toBe(false);
    });
  });
});

describe("derived company filters (PRO-460)", () => {
  const employerRequirement = (
    quantifier: "any" | "current" | "past",
    rule: Record<string, unknown> | null = null,
  ) => ({
    allowance: { min: null, max: null },
    id: "worked-at-ramp",
    label: "Worked at Ramp",
    origin: "agent" as const,
    rule: rule ?? {
      kind: "employer" as const,
      quantifier,
      companyIds: [101],
      values: ["Ramp"],
    },
  });

  const checklist = (requirements: unknown[]) => ({
    kind: "checklist" as const,
    schemaVersion: 1 as const,
    filters: [
      {
        companyIds: null,
        field: "any_title",
        max: null,
        min: null,
        mode: "include" as const,
        radiusKm: null,
        values: ["Business Development Representative"],
      },
    ],
    ranking: [],
    sort: "stable" as const,
    requirements,
    definitions: [],
    notes: { assumptions: [], answers: [] },
  });

  const baseWithRamp = Object.freeze({
    filters: [
      {
        companyIds: [101],
        field: "current_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Ramp"],
      },
    ],
    ranking: [],
    sort: "stable",
  });

  const deps = (preview = unavailableSourcingPeoplePreview) => ({
    companyFacts: null,
    companyLookup: unavailableSourcingCompanyLookup,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    preview,
    resolve: unavailableSourcingResolve,
  });

  const rampBase = () =>
    port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({
        claim: claim({ baseSpec: baseWithRamp }),
        outcome: "claimed",
      }),
    });

  it("persists the company filter derived from a named-employer requirement the model wrote without one", async () => {
    const database = rampBase();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(checklist([employerRequirement("any")]))),
      deps(),
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    const saved = vi.mocked(database.completeSourcingChatTurn).mock.calls[0]![0]
      .spec;
    expect(saved).not.toBeNull();
    const company = (
      saved as { filters: readonly Record<string, unknown>[] }
    ).filters.find((filter) => filter.field === "any_company");
    expect(company).toEqual({
      companyIds: [101],
      derived: { fromRequirementIds: ["worked-at-ramp"] },
      field: "any_company",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Ramp"],
    });
    const compiled = compileSourcingSearch(saved, {
      asOfDateUtc: "2026-09-25",
    });
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(JSON.stringify(compiled.value.filters)).toContain("all_of");
    }
  });

  it("persists no company filter when the requirement also accepts a company class", async () => {
    const database = rampBase();
    const spec = {
      ...checklist([
        employerRequirement("any", {
          kind: "group",
          op: "or",
          rules: [
            {
              kind: "employer",
              quantifier: "any",
              companyIds: [101],
              values: ["Ramp"],
            },
            {
              kind: "employer_definition",
              quantifier: "any",
              definitionId: "high-growth",
              minMonths: null,
            },
          ],
        }),
      ]),
      definitions: [
        {
          id: "high-growth",
          kind: "company_class" as const,
          name: "High-growth startup",
          predicate: {
            foundedAfter: null,
            measured: "while_there" as const,
            minHeadcountGrowthPctPerYear: 20,
            minTotalRaisedUsd: 0,
            notAcquired: true,
            notPublic: true,
            fundingStages: null,
            minHeadcount: null,
            maxHeadcount: null,
            raisedWithinMonths: null,
          },
        },
      ],
    };
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(spec)),
      deps(),
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("completed");
    const saved = vi.mocked(database.completeSourcingChatTurn).mock.calls[0]![0]
      .spec as { filters: readonly Record<string, unknown>[] };
    expect(
      saved.filters.filter((filter) =>
        String(filter.field).endsWith("_company"),
      ),
    ).toEqual([]);
  });
});

describe("running an analysis turn (PRO-467)", () => {
  const nullFlatKeys = {
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: null,
    max: null,
    text: null,
    minMonths: null,
    value: null,
  };
  const flatBase = {
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Growth"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: [
      {
        id: "senior-tenure",
        label: "At least two years in role",
        rule: { ...nullFlatKeys, kind: "role_tenure_months", min: 24 },
        allowance: { min: null, max: null },
        origin: "agent",
      },
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
  const baseSpec = deriveSafeNarrowing(
    sourcingChecklistSpecSchema.parse(
      normalizeSourcingChecklistPredicateShape(flatBase),
    ),
  );
  const storedEstimate = Object.freeze({
    companyCreditsMilli: 0,
    companyFacts: { cached: 0, fetched: 0, needed: 0, unfetched: 0 },
    matchCount: 4,
    nearMissCount: 9,
    peopleCreditsMilli: 3000,
    projection: null,
    requirementPassCounts: [{ id: "senior-tenure", passedCount: 30 }],
    sampleSize: 100,
    scannedCount: 100,
    totalCount: 18000,
    totalCountRelation: "exact",
  });
  const noChange = {
    addValues: null,
    definition: null,
    filterField: null,
    filterMode: null,
    preference: null,
    removePreferenceSignal: null,
    removePreferenceText: null,
    removeRequirementId: null,
    removeValues: null,
    requirement: null,
  };
  const addSelling = Object.freeze({
    change: {
      ...noChange,
      requirement: {
        allowance: { min: null, max: null },
        id: "sells-for-a-living",
        label: "Current work is selling",
        origin: "agent",
        rule: {
          ...nullFlatKeys,
          kind: "judgement",
          text: "Is their current job selling?",
        },
      },
    },
    impact: "narrows" as const,
    kind: "add_requirement" as const,
    title: "Check that their current work is selling",
    why: "A title word does not show the work.",
  });
  const addTitles = Object.freeze({
    change: {
      ...noChange,
      addValues: ["Account Executive"],
      filterField: "current_title" as const,
      filterMode: "include" as const,
    },
    impact: "widens" as const,
    kind: "change_pool_filter" as const,
    title: "Add sales titles",
    why: "Sellers are not all titled with the word.",
  });
  const duplicateTitle = Object.freeze({
    ...addTitles,
    change: { ...addTitles.change, addValues: ["Growth"] },
    title: "Add a title the pool already has",
  });
  const analysisSummary =
    "The title filter alone sweeps in people who only carry the word.";

  function analysisClaim(
    overrides: Partial<SourcingChatTurnClaim> = {},
  ): SourcingChatTurnClaim {
    return claim({
      baseSpec,
      baseVersionId: ids.version,
      kind: "analysis",
      memberMessage: "Analyze the current sourcing strategy.",
      schemaVersion: 1,
      strategyId: ids.strategy,
      ...overrides,
    });
  }

  function analysisPort(
    claimOverrides: Partial<SourcingChatTurnClaim> = {},
    overrides: Partial<SourcingChatTurnPort> = {},
  ) {
    return port({
      claimSourcingChatTurn: vi.fn().mockResolvedValue({
        claim: analysisClaim(claimOverrides),
        outcome: "claimed",
      }),
      completeSourcingChatTurn: vi.fn().mockResolvedValue({
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      }),
      ...overrides,
    });
  }

  function analysisOutcome(
    suggestions: readonly unknown[] = [addSelling],
  ): SourcingChatAgentOutcome {
    return Object.freeze({
      analysis: {
        suggestions: [...suggestions],
        summary: analysisSummary,
        verdict: "too_broad" as const,
      },
      inputTokenCount: 10,
      outcome: "analyzed" as const,
      outputTokenCount: 20,
      usage: usage(10, 20),
    }) as SourcingChatAgentOutcome;
  }

  const noTools = Object.freeze({
    companyFacts: null,
    companyLookup: unavailableSourcingCompanyLookup,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
  });

  function recordingAgent(outcome: SourcingChatAgentOutcome) {
    const respond = vi.fn().mockResolvedValue(outcome);
    return { respond } satisfies SourcingChatAgentPort;
  }

  function completedWith(
    database: ReturnType<typeof analysisPort>,
  ): CompleteSourcingChatTurnCommand {
    return vi.mocked(database.completeSourcingChatTurn).mock
      .calls[0]![0] as CompleteSourcingChatTurnCommand;
  }

  it("completes with the assessment, no spec and no question bundle", async () => {
    const database = analysisPort();
    const analyst = recordingAgent(analysisOutcome([addSelling, addTitles]));
    const result = await runSourcingChatTurn(
      database,
      analyst,
      noTools,
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("unchanged");
    expect(result.resultVersionId).toBeNull();
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
    const completed = completedWith(database);
    expect(completed).toMatchObject({
      agentReply: analysisSummary,
      assumptions: [],
      criteriaDisplayText: null,
      estimate: null,
      filtersDisplayText: null,
      preview: null,
      questions: null,
      spec: null,
      webSources: [],
    });
    expect(completed.analysis).toMatchObject({
      facts: {
        droppedSuggestionCount: 0,
        poolSize: null,
        quantified: false,
        requirementCount: 1,
      },
      summary: analysisSummary,
      verdict: "too_broad",
    });
    expect(
      completed.analysis!.suggestions.map((suggestion) => [
        suggestion.ordinal,
        suggestion.kind,
      ]),
    ).toEqual([
      [1, "add_requirement"],
      [2, "change_pool_filter"],
    ]);
    expect(analyst.respond.mock.calls[0]![0]).toMatchObject({
      baseEstimate: null,
      memberMessage: "Analyze the current sourcing strategy.",
      schemaVersion: 1,
      turnKind: "analysis",
    });
  });

  it("stores a requirement in its strict shape, not the model's flat one", async () => {
    const database = analysisPort();
    await runSourcingChatTurn(
      database,
      agent(analysisOutcome()),
      noTools,
      ids.job,
      clock,
    );
    const stored = completedWith(database).analysis!.suggestions[0]!;
    expect(stored.change.requirement?.rule).toEqual({
      kind: "judgement",
      text: "Is their current job selling?",
    });
  });

  it("measures the facts from the stored estimate of the base", async () => {
    const database = analysisPort({
      baseEstimate: storedEstimate,
      baseVersionEstimated: true,
    });
    await runSourcingChatTurn(
      database,
      agent(analysisOutcome()),
      noTools,
      ids.job,
      clock,
    );
    expect(completedWith(database).analysis!.facts).toEqual({
      droppedSuggestionCount: 0,
      poolSize: 18000,
      quantified: true,
      requirementCount: 1,
      sampleSize: 100,
      samplePassCount: 4,
      totalCountRelation: "exact",
    });
    // The stored estimate is reused, never persisted a second time.
    expect(completedWith(database).estimate).toBeNull();
  });

  it("hands the agent the stored estimate of the base spec, and nothing it cannot parse", async () => {
    const analyst = recordingAgent(analysisOutcome());
    await runSourcingChatTurn(
      analysisPort({
        baseEstimate: storedEstimate,
        baseVersionEstimated: true,
      }),
      analyst,
      noTools,
      ids.job,
      clock,
    );
    expect(analyst.respond.mock.calls[0]![0].baseEstimate).toEqual(
      storedEstimate,
    );

    const malformed = recordingAgent(analysisOutcome());
    await runSourcingChatTurn(
      analysisPort({
        baseEstimate: { matchCount: "many" },
        baseVersionEstimated: true,
      }),
      malformed,
      noTools,
      ids.job,
      clock,
    );
    expect(malformed.respond.mock.calls[0]![0].baseEstimate).toBeNull();
  });

  it("drops a suggestion that does not apply to the analyzed spec and counts it", async () => {
    const database = analysisPort();
    const result = await runSourcingChatTurn(
      database,
      agent(analysisOutcome([duplicateTitle, addSelling])),
      noTools,
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("unchanged");
    const completed = completedWith(database);
    expect(completed.analysis!.facts.droppedSuggestionCount).toBe(1);
    expect(
      completed.analysis!.suggestions.map((suggestion) => [
        suggestion.ordinal,
        suggestion.kind,
      ]),
    ).toEqual([[1, "add_requirement"]]);
  });

  it("still completes when every suggestion is dropped", async () => {
    const database = analysisPort();
    const result = await runSourcingChatTurn(
      database,
      agent(analysisOutcome([duplicateTitle])),
      noTools,
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("unchanged");
    expect(completedWith(database).analysis).toMatchObject({
      facts: { droppedSuggestionCount: 1 },
      suggestions: [],
    });
  });

  it("completes an analysis with no suggestion at all", async () => {
    const database = analysisPort();
    await runSourcingChatTurn(
      database,
      agent(analysisOutcome([])),
      noTools,
      ids.job,
      clock,
    );
    expect(completedWith(database).analysis).toMatchObject({
      facts: { droppedSuggestionCount: 0 },
      suggestions: [],
    });
  });

  it("drops a suggestion that fails the schema, as it would reject a chat spec", async () => {
    const database = analysisPort();
    const badRequirement = {
      ...addSelling,
      change: {
        ...addSelling.change,
        requirement: {
          ...addSelling.change.requirement,
          id: "Not A Slug",
        },
      },
    };
    await runSourcingChatTurn(
      database,
      agent(analysisOutcome([badRequirement, addSelling])),
      noTools,
      ids.job,
      clock,
    );
    expect(completedWith(database).analysis!.facts.droppedSuggestionCount).toBe(
      1,
    );
  });

  it("drops a suggestion that sets the wrong members for its kind, keeps the others and still completes", async () => {
    const database = analysisPort();
    const wrongMembers = {
      ...addSelling,
      change: { ...addSelling.change, filterField: "current_title" },
    };
    const noValues = {
      ...addTitles,
      change: { ...addTitles.change, addValues: null },
    };
    const result = await runSourcingChatTurn(
      database,
      agent(analysisOutcome([wrongMembers, noValues, addSelling])),
      noTools,
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("unchanged");
    const completed = completedWith(database);
    expect(completed.analysis!.facts.droppedSuggestionCount).toBe(2);
    expect(
      completed.analysis!.suggestions.map((suggestion) => [
        suggestion.ordinal,
        suggestion.kind,
      ]),
    ).toEqual([[1, "add_requirement"]]);
  });

  it("names the members a suggestion got wrong in the repair issues, by index", async () => {
    const analyst = recordingAgent(analysisOutcome());
    await runSourcingChatTurn(analysisPort(), analyst, noTools, ids.job, clock);
    const validate: SourcingChatAnalysisValidator =
      analyst.respond.mock.calls[0]![0].validateAnalysis;
    const issues = validate({
      suggestions: [
        addSelling,
        {
          ...addSelling,
          change: { ...addSelling.change, filterField: "current_title" },
        },
        { ...addTitles, change: { ...addTitles.change, addValues: null } },
      ] as never,
      summary: analysisSummary,
      verdict: "too_broad",
    });

    expect(
      issues?.map((issue) => issue.path.split(".").slice(0, 2).join(".")),
    ).toEqual(expect.arrayContaining(["suggestions.1", "suggestions.2"]));
    expect(
      issues?.some((issue) => issue.path.startsWith("suggestions.0")),
    ).toBe(false);
    expect(issues?.map((issue) => issue.message).join(" ")).toMatch(
      /must leave "filterField" null/u,
    );
    expect(issues?.map((issue) => issue.message).join(" ")).toMatch(
      /addValues" or "removeValues/u,
    );
  });

  it("refuses a spec-shaped answer to an analysis terminally, writing nothing", async () => {
    const database = analysisPort();
    const result = await runSourcingChatTurn(
      database,
      agent(drafted(validSpec)),
      noTools,
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("failed");
    expect(result.errorCode).toBe("sourcing_chat_output_invalid");
    expect(result.failureReason).toBe("envelope_schema_invalid");
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "sourcing_chat_output_invalid",
        errorDetail: { reason: "envelope_schema_invalid" },
        retryable: false,
      }),
    );
  });

  it("refuses an analysis-shaped answer to a message terminally", async () => {
    const database = port();
    const result = await runSourcingChatTurn(
      database,
      agent(analysisOutcome()),
      noTools,
      ids.job,
      clock,
    );
    expect(result.outcome).toBe("failed");
    expect(result.failureReason).toBe("envelope_schema_invalid");
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("gives the agent a repair validator that names the suggestions that do not apply", async () => {
    const analyst = recordingAgent(analysisOutcome());
    await runSourcingChatTurn(analysisPort(), analyst, noTools, ids.job, clock);
    const validate: SourcingChatAnalysisValidator =
      analyst.respond.mock.calls[0]![0].validateAnalysis;
    const analysis = (suggestions: readonly unknown[]) => ({
      suggestions: [...suggestions] as never,
      summary: analysisSummary,
      verdict: "too_broad" as const,
    });
    expect(validate(analysis([addSelling, addTitles]))).toBeNull();
    const issues = validate(analysis([addSelling, duplicateTitle]));
    expect(issues?.map((issue) => [issue.code, issue.path])).toEqual([
      ["filter_value_exists", "suggestions.1.change"],
    ]);
  });

  it("tells a message turn it is a message and gives it no analysis validator behaviour to rely on", async () => {
    const analyst = recordingAgent(drafted(null));
    await runSourcingChatTurn(
      port({
        completeSourcingChatTurn: vi.fn().mockResolvedValue({
          outcome: "unchanged",
          resultVersionId: null,
          strategyId: null,
          turnId: ids.turn,
          versionNumber: null,
        }),
      }),
      analyst,
      noTools,
      ids.job,
      clock,
    );
    expect(analyst.respond.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ baseEstimate: null, turnKind: "message" }),
    );
  });

  it("persists the estimate the tool loop made of the unchanged base", async () => {
    const previewPeople = vi.fn().mockResolvedValue({
      creditsUsedMilli: 3_000,
      dispatched: true,
      outcome: "accepted",
      profiles: [],
      remarks: [],
      totalCount: 4_000,
      totalCountRelation: null,
    });
    const database = analysisPort();
    const estimatingAgent: SourcingChatAgentPort = {
      respond: vi.fn(async (request) => {
        const round = await request.tools!.executeRound([
          {
            callId: "estimate-1",
            name: "estimate_checklist",
            rawArguments: JSON.stringify({ spec: flatBase }),
          },
        ]);
        expect(round.outcome).toBe("completed");
        return analysisOutcome();
      }),
    };
    const result = await runSourcingChatTurn(
      database,
      estimatingAgent,
      {
        companyFacts: {
          clock: { now: () => clock.now(), sleep: async () => undefined },
          provider: {
            enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
            searchByIds: async () => ({ creditsUsedMilli: 0, results: [] }),
          },
          store: {
            admitCompanyFactFetch: async () => ({
              outcome: "admitted" as const,
            }),
            loadCompanyFacts: async () => new Map(),
            recordHistory: async () => undefined,
            recordSnapshots: async () => undefined,
            reserveHistory: async () => new Map(),
            reserveSnapshots: async () => new Map(),
          },
        } as never,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: {
          provider: "crust" as const,
          previewPeople,
        } as SourcingPeoplePreviewPort,
        resolve: unavailableSourcingResolve,
      },
      ids.job,
      clock,
    );

    expect(result.outcome).toBe("unchanged");
    expect(previewPeople).toHaveBeenCalledTimes(1);
    const completed = completedWith(database);
    expect(completed.estimate).toEqual(
      expect.objectContaining({ sampleSize: expect.any(Number) }),
    );
    expect(completed.questions).toBeNull();
    expect(completed.spec).toBeNull();
    // The facts measure the sample this very turn paid for.
    expect(completed.analysis!.facts.quantified).toBe(true);
    expect(completed.analysis!.facts.poolSize).toBe(
      completed.estimate!.totalCount,
    );
  });
});
