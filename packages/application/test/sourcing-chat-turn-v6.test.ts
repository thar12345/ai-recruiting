import { describe, expect, it, vi } from "vitest";

import {
  runSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  type SourcingChatTurnClaim,
  type SourcingChatTurnThreadContext,
  type SourcingChatTurnTools,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";
import { sourcingChecklistSpecV2Schema } from "@provena/contracts";
import {
  acceptedLookup,
  admission,
  employerRule,
  envelope,
  locationQuestion,
  lookupPort,
  predicate,
  proposalPayload,
  requirement,
  specV2,
  syntheticCompany,
} from "./sourcing-chat-v6-fixtures.ts";

const ids = {
  aiRun: "66666666-6666-4666-8666-666666666666",
  claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  prompt: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  role: "33333333-3333-4333-8333-333333333333",
  strategy: "44444444-4444-4444-8444-444444444444",
  turn: "99999999-9999-4999-8999-999999999999",
  version: "55555555-5555-4555-8555-555555555555",
} as const;

const clock = Object.freeze({
  now: () => new Date("2026-10-31T00:00:00.000Z"),
});

const usage = (inputTokens: number, outputTokens: number) =>
  Object.freeze({
    cachedInputTokens: 0,
    inputTokens,
    outputTokens,
    reasoningTokens: 0,
    webSearchCalls: 0,
  });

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
    memberMessage: "Find me competitors for this company",
    model: "gpt-6-sol",
    outputSchema: {},
    promptTemplate: "This prompt is a placeholder.",
    promptVersionId: ids.prompt,
    reasoningEffort: "medium",
    recentTurns: Object.freeze([]),
    roleId: ids.role,
    roleTitle: "Sales Development Representative",
    schemaVersion: 6,
    sources: Object.freeze([
      {
        kind: "role_brain",
        ordinal: 0,
        section: "must_have",
        text: "Outbound.",
      },
    ]),
    strategyId: ids.strategy,
    turnId: ids.turn,
    ...overrides,
  };
}

function thread(
  overrides: Partial<SourcingChatTurnThreadContext> = {},
): SourcingChatTurnThreadContext {
  return {
    jobDescriptionText: "Synthetic job description.",
    locked: false,
    newestRunSource: null,
    promptText: null,
    queryPlan: null,
    ...overrides,
  };
}

function port(
  options: {
    claim?: SourcingChatTurnClaim;
    progress?: { outcome: string };
    thread?: SourcingChatTurnThreadContext;
  } = {},
) {
  return {
    admitExaCompanyLookup: admission().admitExaCompanyLookup,
    admitSourcingChatLookup: vi.fn(),
    claimSourcingChatTurn: vi.fn(),
    claimSourcingChatTurnV2: vi.fn().mockResolvedValue({
      claim: { claim: options.claim ?? claim(), outcome: "claimed" },
      thread: options.thread ?? thread(),
    }),
    completeSourcingChatTurn: vi.fn(),
    completeSourcingChatTurnEnvelope: vi.fn().mockResolvedValue({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    }),
    deadLetterSourcingChatTurn: vi.fn(),
    failSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "failed" }),
    recordExaCompanyLookupCooldown: vi.fn().mockResolvedValue(undefined),
    recordSourcingChatTurnProgress: vi
      .fn()
      .mockResolvedValue(options.progress ?? { outcome: "recorded" }),
    recordSourcingChatTurnSpend: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    recordSourcingSystemTurn: vi.fn(),
    requestSourcingChatTurn: vi.fn(),
    stopSourcingChatTurn: vi.fn(),
  };
}

function tools(
  companyLookup: SourcingCompanyLookupPort = lookupPort(),
): SourcingChatTurnTools {
  return {
    companyFacts: null,
    companyLookup,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
  };
}

function answered(
  envelopeValue = envelope(),
  extra: Record<string, unknown> = {},
): SourcingChatAgentOutcome {
  return Object.freeze({
    envelope: envelopeValue,
    inputTokenCount: 11,
    outcome: "answered" as const,
    outputTokenCount: 22,
    usage: usage(11, 22),
    ...extra,
  });
}

function agent(
  handler: (
    request: SourcingChatAgentRequest,
  ) => Promise<SourcingChatAgentOutcome> | SourcingChatAgentOutcome,
) {
  const respond = vi.fn(async (request: SourcingChatAgentRequest) =>
    handler(request),
  );
  return { port: Object.freeze({ respond }) as SourcingChatAgentPort, respond };
}

function lookupThen(
  value: ReturnType<typeof envelope>,
  query = "direct competitors",
) {
  return agent(async (request) => {
    await request.tools?.executeRound([
      {
        callId: "lookup-1",
        name: "company_lookup",
        rawArguments: JSON.stringify({ numResults: 5, query }),
      },
    ]);
    return answered(value);
  });
}

const run = (
  database: ReturnType<typeof port>,
  agentPort: SourcingChatAgentPort,
  toolPorts: SourcingChatTurnTools = tools(),
) => runSourcingChatTurn(database, agentPort, toolPorts, ids.job, clock);

const failedWith = (database: ReturnType<typeof port>) =>
  database.failSourcingChatTurn.mock.calls[0]?.[0] as {
    errorCode: string;
    errorDetail: { companyIds?: unknown[]; reason: string };
  };

describe("running a search-provider turn: answer", () => {
  it("answers with a company list the turn grounded and writes no version", async () => {
    const database = port();
    const result = await run(
      database,
      lookupThen(
        envelope({
          components: [
            {
              companies: [
                {
                  headcount: 120,
                  name: "A guess at the name",
                  note: null,
                  providerCompanyId: "synthetic-company-1",
                },
              ],
              kind: "company_list",
              title: "Competitors",
            },
          ],
        }),
      ).port,
    );
    expect(result.outcome).toBe("completed");
    expect(result.toolCallCount).toBe(1);
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    const completion =
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0];
    expect(completion).toMatchObject({
      // gpt-6-sol: 11 input at 2,000 and 22 output at 10,000 nano-USD a token.
      aiCost: { costMicroUsd: 242, status: "calculated" },
      costMicroUsd: 7_000,
      envelopeVersion: 6,
      filtersDisplayText: null,
      promptText: null,
      queryPlan: null,
      questions: null,
      spec: null,
      turnIntent: "answer",
    });
    expect(completion.components).toEqual([
      {
        companies: [
          {
            headcount: 120,
            name: "Northwind Synthetic 1",
            note: null,
            providerCompanyId: "synthetic-company-1",
          },
        ],
        kind: "company_list",
        title: "Competitors",
      },
    ]);
  });

  it("shows a company carried over from the persona under the name the persona gives it", async () => {
    const base = specV2({
      requirements: [
        requirement("worked-at", employerRule(["carried-id"], ["Carried Co"])),
      ],
    });
    const database = port({ claim: claim({ baseSpec: base }) });
    const result = await run(
      database,
      agent(() =>
        answered(
          envelope({
            components: [
              {
                companies: [
                  {
                    headcount: null,
                    name: "A guess at the name",
                    note: null,
                    providerCompanyId: "carried-id",
                  },
                ],
                kind: "company_list",
                title: null,
              },
            ],
          }),
        ),
      ).port,
    );
    expect(result.outcome).toBe("completed");
    expect(
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0].components,
    ).toEqual([
      {
        companies: [
          {
            headcount: null,
            name: "Carried Co",
            note: null,
            providerCompanyId: "carried-id",
          },
        ],
        kind: "company_list",
        title: null,
      },
    ]);
  });

  it("refuses a company list naming an id no lookup returned", async () => {
    const database = port();
    const result = await run(
      database,
      lookupThen(
        envelope({
          components: [
            {
              companies: [
                {
                  headcount: null,
                  name: "Invented Co",
                  note: null,
                  providerCompanyId: "invented-id",
                },
              ],
              kind: "company_list",
              title: null,
            },
          ],
        }),
      ).port,
    );
    expect(result.outcome).toBe("failed");
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
    expect(failedWith(database)).toMatchObject({
      errorCode: "sourcing_chat_output_invalid",
      errorDetail: {
        companyIds: ["invented-id"],
        reason: "component_company_ungrounded",
      },
    });
  });

  it("acknowledges without a version or components of its own", async () => {
    const database = port();
    await run(
      database,
      agent(() =>
        answered(envelope({ kind: "acknowledge", reply: "You are welcome." })),
      ).port,
    );
    expect(
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0],
    ).toMatchObject({ components: [], spec: null, turnIntent: "acknowledge" });
  });

  it("hands the agent the job description, the persona and the free-text answers", async () => {
    const base = specV2();
    const database = port({
      claim: claim({
        answers: [
          {
            label: null,
            optionId: null,
            prompt: "Which locations count?",
            questionId: "location-scope",
            text: "Anywhere in the tri-state area",
          },
        ],
        baseSpec: base,
      }),
      thread: thread({
        promptText: "SDRs in Synthetic City.",
        queryPlan: base.queryPlan,
      }),
    });
    const fake = agent(() => answered(envelope({ kind: "acknowledge" })));
    await run(database, fake.port);
    expect(fake.respond.mock.calls[0]![0]).toMatchObject({
      answers: [{ text: "Anywhere in the tri-state area" }],
      baseSpec: base,
      jobDescriptionText: "Synthetic job description.",
      promptText: "SDRs in Synthetic City.",
      queryPlan: base.queryPlan,
      schemaVersion: 6,
    });
  });

  it("writes reading_context before the model is called, and stops if the claim is gone", async () => {
    const database = port({ progress: { outcome: "stale" } });
    const fake = agent(() => answered());
    const result = await run(database, fake.port);
    expect(result.outcome).toBe("stale");
    expect(fake.respond).not.toHaveBeenCalled();
    expect(database.recordSourcingChatTurnProgress).toHaveBeenCalledWith(
      expect.objectContaining({ progressLabel: "reading_context" }),
    );
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
  });

  it("offers the agent no tool when no company lookup is configured", async () => {
    const database = port();
    const fake = agent(() => answered());
    await run(database, fake.port, tools(unavailableSourcingCompanyLookup));
    expect(fake.respond.mock.calls[0]![0].tools).toBeNull();
  });
});

describe("running a search-provider turn: clarify", () => {
  it("stores the questions with free text allowed and renders them as a component", async () => {
    const database = port();
    await run(
      database,
      agent(() =>
        answered(
          envelope({
            kind: "clarify",
            questions: [locationQuestion],
            reply: "Which locations count?",
          }),
        ),
      ).port,
    );
    const completion =
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0];
    expect(completion).toMatchObject({
      spec: null,
      turnIntent: "clarify",
    });
    expect(completion.questions).toEqual([locationQuestion]);
    expect(completion.components).toEqual([
      { kind: "question_options", questions: [locationQuestion] },
    ]);
  });

  it("refuses questions the schema refuses", async () => {
    const database = port();
    const result = await run(
      database,
      agent(() =>
        answered(
          envelope({
            kind: "clarify",
            questions: [
              { ...locationQuestion, options: [{ id: "a", label: "A" }] },
            ],
          }),
        ),
      ).port,
    );
    expect(result.outcome).toBe("failed");
    expect(failedWith(database).errorDetail.reason).toBe("questions_invalid");
  });

  it("refuses a clarify turn that is answering a question bundle", async () => {
    const database = port({
      claim: claim({
        answers: [
          {
            label: "The metro area",
            optionId: "metro",
            prompt: "Which locations count?",
            questionId: "location-scope",
            text: null,
          },
        ],
      }),
    });
    const result = await run(
      database,
      agent(() =>
        answered(envelope({ kind: "clarify", questions: [locationQuestion] })),
      ).port,
    );
    expect(result.outcome).toBe("failed");
    expect(failedWith(database).errorDetail.reason).toBe(
      "envelope_kind_mismatch",
    );
  });
});

describe("running a search-provider turn: proposal", () => {
  const rampSpec = () =>
    specV2({
      requirements: [
        requirement(
          "worked-at-startup",
          employerRule(["synthetic-company-1"], ["a guess at the name"]),
          "chosen",
        ),
        requirement(
          "estimated-age",
          predicate("estimated_age", { max: 27 }),
          "member",
        ),
      ],
    });

  it("writes one version carrying the spec, the persona text and the query plan", async () => {
    const database = port();
    const spec = rampSpec();
    const result = await run(
      database,
      lookupThen(
        envelope({
          assumptions: ["Age is estimated from education dates."],
          kind: "proposal",
          proposal: proposalPayload(spec),
        }),
      ).port,
    );
    expect(result).toMatchObject({
      outcome: "completed",
      resultVersionId: ids.version,
      versionNumber: 1,
    });
    expect(database.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(database.completeSourcingChatTurnEnvelope).toHaveBeenCalledOnce();
    const completion =
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0];
    expect(completion.turnIntent).toBe("proposal");
    expect(completion.promptText).toBe(proposalPayload().promptText);
    expect(completion.queryPlan).toEqual(spec.queryPlan);
    expect(sourcingChecklistSpecV2Schema.parse(completion.spec)).toMatchObject({
      requirements: [
        {
          rule: {
            companyIds: ["synthetic-company-1"],
            values: ["Northwind Synthetic 1"],
          },
        },
        { origin: "member", rule: { kind: "estimated_age", max: 27 } },
      ],
    });
    expect(completion.components).toEqual([
      {
        additions: [{ end: 30, start: 20 }],
        assumptions: ["Age is estimated from education dates."],
        kind: "proposal",
        promptText: proposalPayload().promptText,
      },
    ]);
    expect(completion.filtersDisplayText).toBe(
      "1 search variant, up to 100 results each",
    );
    expect(completion.criteriaDisplayText).toContain("Requirements:");
    expect(completion.criteriaDisplayText).toContain(
      "worked at Northwind Synthetic 1",
    );
    expect(completion.criteriaDisplayText?.length).toBeLessThanOrEqual(20_000);
    expect(completion.questions).toBeNull();
  });

  it("refuses a proposal that also carries questions, and writes no version", async () => {
    const database = port();
    const result = await run(
      database,
      agent(() =>
        answered(
          envelope({
            kind: "proposal",
            proposal: proposalPayload(),
            questions: [locationQuestion],
          }),
        ),
      ).port,
    );
    expect(result.outcome).toBe("failed");
    expect(result.failureReason).toBe("envelope_kind_mismatch");
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
    expect(failedWith(database).errorCode).toBe("sourcing_chat_output_invalid");
  });

  it("refuses an ungrounded company in the spec", async () => {
    const database = port();
    const result = await run(
      database,
      agent(() =>
        answered(
          envelope({
            kind: "proposal",
            proposal: proposalPayload(
              specV2({
                requirements: [
                  requirement(
                    "worked-at",
                    employerRule(["invented-id"], ["Invented Co"]),
                  ),
                ],
              }),
            ),
          }),
        ),
      ).port,
    );
    expect(result.failureReason).toBe("proposal_company_ungrounded");
    expect(failedWith(database).errorDetail.companyIds).toEqual([
      "invented-id",
    ]);
  });

  it("gives the agent a repair hook that names a variant with an age in it, and ends invalid when it stays", async () => {
    const database = port();
    const badSpec = specV2({
      queryPlan: {
        schemaVersion: 1,
        variants: [
          { numResults: 100, query: "sales development reps under 28" },
        ],
      },
    });
    const bad = envelope({
      kind: "proposal",
      proposal: proposalPayload(badSpec),
    });
    const fake = agent(() => answered(bad, { repairRoundUsed: true }));
    const result = await run(database, fake.port);
    const hook = fake.respond.mock.calls[0]![0].validateEnvelopeV6;
    expect(hook?.(bad)?.[0]).toMatchObject({
      code: "query_plan_protected_attribute",
    });
    expect(
      hook?.(envelope({ kind: "proposal", proposal: proposalPayload() })),
    ).toBeNull();
    expect(result).toMatchObject({
      errorCode: "sourcing_chat_output_invalid",
      failureReason: "query_plan_protected_attribute",
      outcome: "failed",
      repairRoundUsed: true,
    });
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
  });
});

describe("running a search-provider turn: locked and mismatched", () => {
  it("answers a locked thread with the locked notice, no model call and no tool", async () => {
    const database = port({ thread: thread({ locked: true }) });
    const fake = agent(() => answered());
    const lookup = lookupPort();
    const result = await run(database, fake.port, tools(lookup));
    expect(result.outcome).toBe("completed");
    expect(fake.respond).not.toHaveBeenCalled();
    expect(lookup.lookup).not.toHaveBeenCalled();
    expect(database.recordSourcingChatTurnProgress).not.toHaveBeenCalled();
    expect(
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0],
    ).toMatchObject({
      aiCost: { costMicroUsd: 0, status: "calculated" },
      components: [{ kind: "locked_notice", reason: "crust_era" }],
      costMicroUsd: 0,
      envelopeVersion: 6,
      spec: null,
      turnIntent: "acknowledge",
    });
  });

  it("records a turn whose round reported no usage as unknown, never a calculated zero", async () => {
    const database = port();
    await run(
      database,
      agent(() => answered(envelope(), { usage: null })).port,
      tools(lookupPort()),
    );
    expect(
      database.completeSourcingChatTurnEnvelope.mock.calls[0]![0],
    ).toMatchObject({ aiCost: { status: "unknown" } });
  });

  it("keeps a turn requested under the previous envelope on the previous branch", async () => {
    const database = port({ claim: claim({ schemaVersion: 5 }) });
    database.completeSourcingChatTurn.mockResolvedValue({
      outcome: "completed",
      resultVersionId: null,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: null,
    });
    const result = await run(
      database,
      agent(() =>
        Object.freeze({
          assumptions: [],
          inputTokenCount: 1,
          outcome: "drafted" as const,
          outputTokenCount: 1,
          usage: usage(1, 1),
          questions: null,
          reply: "A question.",
          spec: null,
        }),
      ).port,
    );
    expect(result.outcome).toBe("completed");
    expect(database.completeSourcingChatTurn).toHaveBeenCalledOnce();
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
  });

  it("fails a search-provider turn the agent answered in another envelope", async () => {
    const database = port();
    const result = await run(
      database,
      agent(() =>
        Object.freeze({
          assumptions: [],
          inputTokenCount: 1,
          outcome: "drafted" as const,
          outputTokenCount: 1,
          usage: usage(1, 1),
          questions: null,
          reply: "A question.",
          spec: null,
        }),
      ).port,
    );
    expect(result.failureReason).toBe("envelope_schema_invalid");
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
  });

  it("retries a thrown adapter instead of failing the Member's turn", async () => {
    const database = port();
    const result = await run(
      database,
      agent(() => {
        throw new Error("boom");
      }).port,
    );
    expect(result.outcome).toBe("retryable_failure");
    expect(database.failSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "provider_unknown_failure",
        retryable: true,
      }),
    );
  });

  it("returns stale, writing nothing, when a lookup round finds the claim gone", async () => {
    const database = port();
    database.recordSourcingChatTurnProgress
      .mockResolvedValueOnce({ outcome: "recorded" })
      .mockResolvedValue({ outcome: "stale" });
    const result = await run(
      database,
      lookupThen(envelope({ kind: "acknowledge" })).port,
    );
    expect(result.outcome).toBe("stale");
    expect(database.completeSourcingChatTurnEnvelope).not.toHaveBeenCalled();
    expect(database.failSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("keeps what the lookups cost on a turn that goes on to be refused", async () => {
    const database = port();
    const costed = lookupPort(acceptedLookup([syntheticCompany(1)], 9_000));
    await run(
      database,
      lookupThen(envelope({ kind: "proposal", proposal: null })).port,
      tools(costed),
    );
    expect(
      database.recordSourcingChatTurnSpend,
    ).toHaveBeenCalledExactlyOnceWith({
      costMicroUsd: 9_000,
      jobId: ids.job,
    });
  });

  it("keeps what a lookup cost on a turn that is stopped right after it", async () => {
    const database = port();
    database.recordSourcingChatTurnProgress
      .mockResolvedValueOnce({ outcome: "recorded" })
      .mockResolvedValueOnce({ outcome: "recorded" })
      .mockResolvedValue({ outcome: "stale" });
    const costed = lookupPort(acceptedLookup([syntheticCompany(1)], 9_000));
    const result = await run(
      database,
      lookupThen(envelope({ kind: "acknowledge" })).port,
      tools(costed),
    );
    expect(result.outcome).toBe("stale");
    expect(
      database.recordSourcingChatTurnSpend,
    ).toHaveBeenCalledExactlyOnceWith({
      costMicroUsd: 9_000,
      jobId: ids.job,
    });
  });

  it("stores no rejected envelope the failure door would refuse for size", async () => {
    const database = port();
    const huge = envelope({
      kind: "proposal",
      proposal: { padding: "x".repeat(30_000) },
    });
    await run(database, agent(() => answered(huge)).port);
    expect(database.failSourcingChatTurn).toHaveBeenCalledOnce();
    expect(database.failSourcingChatTurn.mock.calls[0]![0].output).toBeNull();
  });

  it("stores a small rejected envelope for the operator", async () => {
    const database = port();
    const small = envelope({ kind: "proposal", proposal: { promptText: "x" } });
    await run(database, agent(() => answered(small)).port);
    expect(database.failSourcingChatTurn.mock.calls[0]![0].output).toEqual(
      small,
    );
  });
});
