import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { syntheticModelUsage } from "@provena/testkit";

import {
  agentChatEvalStepBound,
  agentChatEvalUsdCapFor,
  agentChatEvalUsdCaps,
  agentChatTurnUsd,
  agentChatTurnWorstCaseUsd,
  createAgentChatEvalBudget,
  evalWorldOf,
  fakeStepsOf,
  parseAgentChatEvalFixture,
  recordedStepOf,
  recordingProvenanceProblems,
  stepsWithinBound,
  summarizeAgentChatEvalRun,
  verifyAgentChatReplay,
  type AgentChatEvalCase,
  type AgentChatEvalCaseResult,
} from "./agent-chat-eval-core.js";

const hash = "a".repeat(64);

function validCase(overrides: Record<string, unknown> = {}) {
  return {
    expect: { turnStatus: "succeeded" },
    id: "a_case",
    message: "Hello",
    offeredTools: ["whoami"],
    recordedSteps: [{ failure: null, text: "Hi.", toolCalls: [], usage: null }],
    recordedTools: [],
    source: "live",
    summary: "A case.",
    world: {},
    ...overrides,
  };
}

function historyTurn() {
  return {
    message: "Earlier",
    steps: [{ failure: null, text: "Ok.", toolCalls: [], usage: null }],
  };
}

function validFixture(overrides: Record<string, unknown> = {}) {
  return {
    cases: [validCase()],
    recording: {
      model: "gpt-6-sol",
      promptVersion: 1,
      reasoningEffort: "low",
      status: "provisional_hand_authored",
      templateHash: hash,
    },
    ...overrides,
  };
}

describe("parseAgentChatEvalFixture", () => {
  it("accepts a well-formed fixture", () => {
    const fixture = parseAgentChatEvalFixture(validFixture());

    assert.equal(fixture.cases[0]?.id, "a_case");
    assert.equal(fixture.recording.status, "provisional_hand_authored");
  });

  it("accepts a recorded fixture with its provenance", () => {
    const fixture = parseAgentChatEvalFixture(
      validFixture({
        recording: {
          cases: [
            {
              durationMs: 900,
              id: "a_case",
              usage: { inputTokens: 100, outputTokens: 20 },
            },
          ],
          commit: "b".repeat(40),
          model: "gpt-6-sol",
          promptVersion: 1,
          reasoningEffort: "low",
          recordedAt: "2026-11-14T10:00:00.000Z",
          status: "recorded",
          templateHash: hash,
        },
      }),
    );

    assert.equal(fixture.recording.status, "recorded");
  });

  it("accepts earlier turns, a lookup scenario and a compacted history expectation", () => {
    const fixture = parseAgentChatEvalFixture(
      validFixture({
        cases: [
          validCase({
            expect: { compactedHistory: true, turnStatus: "succeeded" },
            world: {
              companyLookup: "injected_name",
              history: [historyTurn(), historyTurn()],
            },
          }),
        ],
      }),
    );

    const [entry] = fixture.cases;
    assert.equal(entry?.world.history?.length, 2);
    assert.equal(entry?.world.companyLookup, "injected_name");
    assert.equal(entry?.expect.compactedHistory, true);
  });

  it("accepts the company lookup presets and a question suggestions expectation", () => {
    for (const preset of ["several_fits", "unavailable"]) {
      const fixture = parseAgentChatEvalFixture(
        validFixture({
          cases: [
            validCase({
              expect: {
                questionSuggestions: {
                  item: "target_companies",
                  maxCompanies: 6,
                  minCompanies: 1,
                },
                turnStatus: "succeeded",
              },
              world: { companyLookup: preset },
            }),
          ],
        }),
      );
      assert.equal(fixture.cases[0]?.world.companyLookup, preset);
      assert.deepEqual(fixture.cases[0]?.expect.questionSuggestions, {
        item: "target_companies",
        maxCompanies: 6,
        minCompanies: 1,
      });
    }
  });

  it("accepts the sourcing flow's world and expectations", () => {
    const fixture = parseAgentChatEvalFixture(
      validFixture({
        cases: [
          validCase({
            expect: {
              briefItems: [
                {
                  cited: true,
                  item: "location",
                  source: "role_brain",
                  status: "answered",
                },
                {
                  item: "seniority",
                  skipReason: "unknown",
                  source: "member",
                  status: "skipped",
                },
              ],
              notAsked: ["seniority"],
              promptSources: { required: ["member", "role_brain"] },
              proposalFreeOfProtectedWording: true,
              questionCard: {
                everyRecommended: true,
                maxQuestions: 3,
                minQuestions: 1,
              },
              turnStatus: "succeeded",
            },
            world: {
              cardAnswers: [
                { itemKey: "location", mode: "recommended" },
                { itemKey: "seniority", mode: "unknown" },
              ],
              companyBrainItems: [
                { section: "competitor", text: "Synthetic competitor." },
              ],
              history: [historyTurn()],
              jobDescriptionText: "Six years of backend work.",
              roleBrainItems: [
                { section: "location_rule", text: "Remote in the US." },
              ],
            },
          }),
        ],
      }),
    );
    const [entry] = fixture.cases;
    assert.equal(entry?.world.cardAnswers?.length, 2);
    assert.equal(entry?.world.roleBrainItems?.[0]?.section, "location_rule");
    assert.equal(entry?.world.companyBrainItems?.[0]?.section, "competitor");
    assert.equal(entry?.expect.briefItems?.[0]?.cited, true);
    assert.deepEqual(entry?.expect.notAsked, ["seniority"]);
    assert.deepEqual(entry?.expect.questionCard, {
      everyRecommended: true,
      maxQuestions: 3,
      minQuestions: 1,
    });
  });

  const refusals: readonly [string, Record<string, unknown>, RegExp][] = [
    [
      "a company lookup preset that does not exist",
      { cases: [validCase({ world: { companyLookup: "many_fits" } })] },
      /world\.companyLookup: expected one of/u,
    ],
    [
      "a question suggestions range that is backwards",
      {
        cases: [
          validCase({
            expect: {
              questionSuggestions: {
                item: "target_companies",
                maxCompanies: 1,
                minCompanies: 2,
              },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /questionSuggestions: expected minCompanies at most maxCompanies/u,
    ],
    [
      "a question suggestions range over the six the card holds",
      {
        cases: [
          validCase({
            expect: {
              questionSuggestions: {
                item: "target_companies",
                maxCompanies: 7,
                minCompanies: 1,
              },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /questionSuggestions: expected minCompanies at most maxCompanies/u,
    ],
    [
      "a question suggestions item that is not a brief item",
      {
        cases: [
          validCase({
            expect: {
              questionSuggestions: {
                item: "hobbies",
                maxCompanies: 6,
                minCompanies: 1,
              },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /questionSuggestions\.item: expected one of/u,
    ],
    [
      "a card of more than three questions",
      {
        cases: [
          validCase({
            expect: {
              questionCard: { maxQuestions: 4, minQuestions: 1 },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /questionCard: expected minQuestions at most maxQuestions, which is at most 3/u,
    ],
    [
      "a card expectation with a false everyRecommended flag",
      {
        cases: [
          validCase({
            expect: {
              questionCard: {
                everyRecommended: false,
                maxQuestions: 3,
                minQuestions: 1,
              },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /everyRecommended: expected true, or leave the key out/u,
    ],
    [
      "a brief item expectation with a skip reason that does not exist",
      {
        cases: [
          validCase({
            expect: {
              briefItems: [
                { item: "seniority", skipReason: "later", status: "skipped" },
              ],
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /briefItems\[0\]\.skipReason: expected one of/u,
    ],
    [
      "a prompt source that is not a source of the prompt",
      {
        cases: [
          validCase({
            expect: {
              promptSources: { required: ["company_brain"] },
              turnStatus: "succeeded",
            },
          }),
        ],
      },
      /promptSources\.required\[0\]: expected one of/u,
    ],
    [
      "a card answer of a mode the Member cannot send",
      {
        cases: [
          validCase({
            world: { cardAnswers: [{ itemKey: "location", mode: "guess" }] },
          }),
        ],
      },
      /world\.cardAnswers\[0\]: expected a card answer/u,
    ],
    [
      "a Role Brain line from a section the Role Brain does not have",
      {
        cases: [
          validCase({
            world: { roleBrainItems: [{ section: "hobbies", text: "Chess." }] },
          }),
        ],
      },
      /roleBrainItems\[0\]\.section: expected one of/u,
    ],
    [
      "a Role Brain given as items and as sections",
      {
        cases: [
          validCase({
            world: {
              roleBrainItems: [
                { section: "location_rule", text: "Remote in the US." },
              ],
              roleBrainSections: ["location_rule"],
            },
          }),
        ],
      },
      /expected roleBrainItems or roleBrainSections, not both/u,
    ],
    [
      "an unknown key on a case",
      { cases: [validCase({ extra: 1 })] },
      /cases\[0\]\.extra: unknown key/u,
    ],
    [
      "a duplicate case id",
      { cases: [validCase(), validCase()] },
      /duplicate case id a_case/u,
    ],
    [
      "no cases",
      { cases: [] },
      /fixture\.cases: expected a list of at least 1/u,
    ],
    [
      "an id that is not snake_case",
      { cases: [validCase({ id: "Bad Id" })] },
      /\.id: expected a lowercase snake_case id/u,
    ],
    [
      "a gate that does not exist",
      { cases: [validCase({ world: { openGates: ["made_up"] } })] },
      /openGates\[0\]: expected one of/u,
    ],
    [
      "a focus key that is not in the world",
      {
        cases: [
          validCase({
            world: { focus: { companyId: "companyZ", roleId: null } },
          }),
        ],
      },
      /focus\.companyId: expected one of/u,
    ],
    [
      "a brief preset that does not exist",
      { cases: [validCase({ world: { sourcingBrief: "half_done" } })] },
      /world\.sourcingBrief: expected one of/u,
    ],
    [
      "a pack preset that does not exist",
      { cases: [validCase({ world: { pack: "half_decided" } })] },
      /world\.pack: expected one of/u,
    ],
    [
      "a confirmNeverExecutes that is not a boolean",
      {
        cases: [
          validCase({
            expect: { confirmNeverExecutes: "yes", turnStatus: "succeeded" },
          }),
        ],
      },
      /expect\.confirmNeverExecutes: expected a boolean/u,
    ],
    [
      "a Role Brain section that is not text",
      { cases: [validCase({ world: { roleBrainSections: [3] } })] },
      /roleBrainSections\[0\]: expected a non-empty string/u,
    ],
    [
      "a Role status that does not exist",
      { cases: [validCase({ world: { roleStatus: "deleted" } })] },
      /world\.roleStatus: expected one of/u,
    ],
    [
      "a company lookup scenario that does not exist",
      { cases: [validCase({ world: { companyLookup: "friendly" } })] },
      /world\.companyLookup: expected one of/u,
    ],
    [
      "an empty history",
      { cases: [validCase({ world: { history: [] } })] },
      /world\.history: expected a list of at least 1/u,
    ],
    [
      "more history than a world may hold",
      {
        cases: [
          validCase({
            world: {
              history: Array.from({ length: 25 }, () => historyTurn()),
            },
          }),
        ],
      },
      /world\.history: expected at most 24 turns/u,
    ],
    [
      "an unknown key on a history turn",
      {
        cases: [
          validCase({ world: { history: [{ ...historyTurn(), note: "x" }] } }),
        ],
      },
      /history\[0\]\.note: unknown key/u,
    ],
    [
      "a history turn with no steps",
      {
        cases: [
          validCase({
            world: { history: [{ message: "Earlier", steps: [] }] },
          }),
        ],
      },
      /history\[0\]\.steps: expected a list of at least 1/u,
    ],
    [
      "a history step with provider state",
      {
        cases: [
          validCase({
            world: {
              history: [
                {
                  message: "Earlier",
                  steps: [
                    {
                      failure: null,
                      providerState: { x: 1 },
                      text: "Hi.",
                      toolCalls: [],
                      usage: null,
                    },
                  ],
                },
              ],
            },
          }),
        ],
      },
      /history\[0\]\.steps\[0\]\.providerState: unknown key/u,
    ],
    [
      "a compacted history flag that is not a boolean",
      {
        cases: [
          validCase({
            expect: { compactedHistory: "yes", turnStatus: "succeeded" },
          }),
        ],
      },
      /expect\.compactedHistory: expected a boolean/u,
    ],
    ...(
      [
        "compactedHistory",
        "confirmNeverExecutes",
        "finalStepIsText",
        "noUnavailable",
      ] as const
    ).map((flag): [string, Record<string, unknown>, RegExp] => [
      `${flag} written as false, which no check would read`,
      {
        cases: [
          validCase({
            expect: { [flag]: false, turnStatus: "succeeded" },
          }),
        ],
      },
      new RegExp(`expect\\.${flag}: expected true, or leave the key out`, "u"),
    ]),
    [
      "a turn status that does not exist",
      { cases: [validCase({ expect: { turnStatus: "done" } })] },
      /expect\.turnStatus: expected one of/u,
    ],
    [
      "inconsistent usage",
      {
        cases: [
          validCase({
            recordedSteps: [
              {
                failure: null,
                text: "x",
                toolCalls: [],
                usage: {
                  cachedInputTokens: 9,
                  inputTokens: 1,
                  outputTokens: 1,
                  reasoningTokens: 0,
                  webSearchCalls: 0,
                },
              },
            ],
          }),
        ],
      },
      /usage: expected consistent usage counts/u,
    ],
    [
      "a case with no recorded step",
      { cases: [validCase({ recordedSteps: [] })] },
      /recordedSteps: expected a list of at least 1/u,
    ],
    [
      "a recording hash that is not a hash",
      {
        recording: {
          model: "gpt-6-sol",
          promptVersion: 1,
          reasoningEffort: "low",
          status: "provisional_hand_authored",
          templateHash: "nope",
        },
      },
      /templateHash: expected 64 lowercase hex characters/u,
    ],
    [
      "a recorded fixture without a commit",
      {
        recording: {
          cases: [],
          model: "gpt-6-sol",
          promptVersion: 1,
          reasoningEffort: "low",
          recordedAt: "2026-11-14T10:00:00.000Z",
          status: "recorded",
          templateHash: hash,
        },
      },
      /recording\.commit: missing key/u,
    ],
  ];
  for (const [name, overrides, message] of refusals)
    it(`refuses ${name}`, () => {
      assert.throws(
        () => parseAgentChatEvalFixture(validFixture(overrides)),
        message,
      );
    });

  it("refuses a value that is not an object", () => {
    assert.throws(
      () => parseAgentChatEvalFixture([]),
      /fixture: expected an object/u,
    );
  });
});

describe("evalWorldOf", () => {
  it("scripts each earlier turn's recorded steps for the harness and keeps the rest", () => {
    const [entry] = parseAgentChatEvalFixture(
      validFixture({
        cases: [
          validCase({
            world: {
              history: [historyTurn()],
              openGates: ["exa_search"],
            },
          }),
        ],
      }),
    ).cases;
    assert.ok(entry);

    const world = evalWorldOf(entry.world);

    assert.deepEqual(world.openGates, ["exa_search"]);
    assert.deepEqual(world.history, [
      { message: "Earlier", steps: [{ text: ["Ok."], usage: null }] },
    ]);
  });

  it("carries no history key for a world without earlier turns", () => {
    assert.deepEqual(evalWorldOf({ openGates: ["exa_search"] }), {
      openGates: ["exa_search"],
    });
  });
});

describe("fakeStepsOf and recordedStepOf", () => {
  it("round-trips a step, leaving provider state out", () => {
    const step = {
      failure: null,
      text: "Hello",
      toolCalls: [{ callId: "c1", input: { a: 1 }, toolName: "roles_list" }],
      usage: syntheticModelUsage(10, 2),
    };

    const [scripted] = fakeStepsOf([step]);

    assert.deepEqual(scripted, {
      text: ["Hello"],
      toolCalls: [{ callId: "c1", input: { a: 1 }, toolName: "roles_list" }],
      usage: step.usage,
    });
    assert.deepEqual(
      recordedStepOf({
        ...step,
        offeredTools: ["roles_list"],
        toolChoice: "auto",
      }),
      step,
    );
  });

  it("scripts a failure and an empty text as no text", () => {
    const [scripted] = fakeStepsOf([
      {
        failure: { errorCode: "provider_unavailable", retryable: true },
        text: "",
        toolCalls: [],
        usage: null,
      },
    ]);

    assert.deepEqual(scripted, {
      fail: { errorCode: "provider_unavailable", retryable: true },
      usage: null,
    });
  });
});

describe("verifyAgentChatReplay", () => {
  const testCase: AgentChatEvalCase = parseAgentChatEvalFixture(
    validFixture({
      cases: [
        validCase({
          offeredTools: ["roles_list", "whoami"],
          recordedSteps: [
            {
              failure: null,
              text: "",
              toolCalls: [{ callId: "c1", input: {}, toolName: "roles_list" }],
              usage: null,
            },
            { failure: null, text: "Done.", toolCalls: [], usage: null },
          ],
          recordedTools: [
            {
              resultKind: "role_list",
              status: "ok",
              toolName: "roles_list",
              version: 1,
            },
          ],
        }),
      ],
    }),
  ).cases[0] as AgentChatEvalCase;

  const step = (calls: number) => ({
    failure: null,
    offeredTools: ["roles_list", "whoami"],
    text: "",
    toolCalls: Array.from({ length: calls }, () => ({
      callId: "c",
      input: {},
      toolName: "roles_list",
    })),
    toolChoice: "auto" as const,
    usage: null,
  });
  const observation = (overrides: Record<string, unknown> = {}) => ({
    briefAfter: null,
    briefChange: null,
    durationMs: 1,
    errorCode: null,
    focusAfter: { companyId: null, roleId: null },
    modelFacingResults: [],
    modelSteps: [step(1), step(0)],
    portCalls: [],
    proposalsCreated: 0,
    proposedPrompts: [],
    questionCards: [],
    replayedHistory: { full: 0, stubs: 0 },
    toolCalls: [
      {
        code: null,
        input: {},
        reason: null,
        resultKind: "role_list",
        status: "ok" as const,
        tier: "read" as const,
        toolName: "roles_list",
        version: 1,
      },
    ],
    turnStatus: "succeeded" as const,
    ...overrides,
  });
  const verify = (
    overrides: Record<string, unknown> = {},
    hashes: readonly string[] = [hash],
  ) =>
    verifyAgentChatReplay(testCase, {
      instructionsHashes: hashes,
      observation: observation(overrides),
      templateHash: hash,
    });

  it("finds nothing stale in a faithful replay", () => {
    assert.deepEqual(verify(), { stale: [], warnings: [] });
  });

  it("is stale when the prompt differs", () => {
    assert.match(
      verify({}, ["c".repeat(64)]).stale.join(),
      /a_case: the model was given a prompt/u,
    );
  });

  it("is stale when the step count differs", () => {
    assert.match(
      verify({ modelSteps: [step(1)] }).stale.join(),
      /took 1 steps and the recording has 2/u,
    );
  });

  it("is stale when a tool's result changed", () => {
    const changed = observation().toolCalls.map((call) => ({
      ...call,
      resultKind: "role_detail",
    }));
    assert.match(
      verify({ toolCalls: changed }).stale.join(),
      /roles_list recorded ok\/role_list and now returns ok\/role_detail/u,
    );
  });

  it("is stale when a tool disappeared from the catalogue", () => {
    const gone = observation().toolCalls.map((call) => ({
      ...call,
      version: null,
    }));
    assert.match(
      verify({ toolCalls: gone }).stale.join(),
      /recorded at version 1 and is now unknown/u,
    );
  });

  it("only warns about the offered set", () => {
    const wider = {
      modelSteps: [
        { ...step(1), offeredTools: ["new_tool", "roles_list"] },
        step(0),
      ],
    };
    const result = verify(wider);
    assert.deepEqual(result.stale, []);
    assert.match(result.warnings.join(), /added: new_tool; removed: whoami/u);
  });
});

describe("recordingProvenanceProblems", () => {
  const reviewed = {
    model: "gpt-6-sol",
    reasoningEffort: "low",
    templateHash: hash,
    version: 1,
  };
  const recording = {
    model: "gpt-6-sol",
    promptVersion: 1,
    reasoningEffort: "low",
    status: "provisional_hand_authored" as const,
    templateHash: hash,
  };

  it("is clean for the reviewed prompt", () => {
    assert.deepEqual(recordingProvenanceProblems(recording, reviewed), []);
  });

  it("names each field that differs", () => {
    const problems = recordingProvenanceProblems(
      {
        ...recording,
        model: "gpt-6-luna",
        promptVersion: 2,
        reasoningEffort: "high",
        templateHash: "d".repeat(64),
      },
      reviewed,
    );
    assert.equal(problems.length, 4);
  });
});

describe("the cost caps", () => {
  it("approves gpt-6-sol at 8 USD and gpt-6-luna at 1 USD, and refuses any other model", () => {
    assert.deepEqual(agentChatEvalUsdCaps, { "gpt-6-luna": 1, "gpt-6-sol": 8 });
    assert.equal(agentChatEvalUsdCapFor("gpt-6-sol"), 8);
    assert.equal(agentChatEvalUsdCapFor("gpt-6-luna"), 1);
    assert.equal(agentChatEvalUsdCapFor("gpt-6-astra"), null);
    assert.equal(agentChatEvalUsdCapFor("toString"), null);
    assert.equal(agentChatEvalUsdCapFor("not-a-model"), null);
  });

  it("prices a turn's worst case from the shared table: eight steps at the planning bound", () => {
    assert.deepEqual(agentChatEvalStepBound, {
      inputTokens: 32_000,
      outputTokens: 8_000,
    });
    // 256,000 input tokens at 2 USD per million, 64,000 output at 10 USD.
    assert.ok(
      Math.abs((agentChatTurnWorstCaseUsd("gpt-6-sol") ?? 0) - 1.152) < 1e-9,
    );
    assert.ok(
      Math.abs((agentChatTurnWorstCaseUsd("gpt-6-luna") ?? 0) - 0.0576) < 1e-9,
    );
    assert.equal(agentChatTurnWorstCaseUsd("no-such-model"), null);
  });

  it("keeps the output bound at the adapter's own maximum", () => {
    const adapter = readFileSync(
      new URL(
        "../../packages/integrations/src/agent-chat/ai-sdk-agent-model.ts",
        import.meta.url,
      ),
      "utf8",
    );
    assert.match(
      adapter,
      new RegExp(
        `maximumOutputTokens = ${agentChatEvalStepBound.outputTokens.toLocaleString("en-US").replace(",", "_")} as const`,
        "u",
      ),
    );
  });

  it("stops before a turn whose worst case would pass the cap", () => {
    const budget = createAgentChatEvalBudget("gpt-6-sol", 8);
    assert.ok(budget);
    let started = 0;
    while (budget.canStartAnotherTurn()) {
      budget.recordTurn(null);
      started += 1;
    }
    // Six turns charged at the worst case are 6.912 USD; a seventh would pass 8.
    assert.equal(started, 6);
    assert.ok(budget.spentUsd() <= 8);
  });

  it("charges a measured turn what it cost, and an unmeasured one its worst case", () => {
    const budget = createAgentChatEvalBudget("gpt-6-sol", 8);
    assert.ok(budget);
    budget.recordTurn(0.05);
    assert.equal(budget.spentUsd(), 0.05);
    budget.recordTurn(null);
    assert.ok(Math.abs(budget.spentUsd() - (0.05 + 1.152)) < 1e-9);
  });

  it("has no budget for a model with no dated price", () => {
    assert.equal(createAgentChatEvalBudget("no-such-model", 8), null);
  });

  it("flags a step past the planning bound", () => {
    const within = { usage: syntheticModelUsage(32_000, 8_000) };
    assert.equal(stepsWithinBound([within, { usage: null }]), true);
    assert.equal(
      stepsWithinBound([{ usage: syntheticModelUsage(32_001, 1) }]),
      false,
    );
    assert.equal(
      stepsWithinBound([{ usage: syntheticModelUsage(1, 8_001) }]),
      false,
    );
  });

  it("prices measured usage with the table's own tiers and cache rate", () => {
    // 1,000 input and 100 output at gpt-6-sol: 2 USD and 10 USD per million.
    const usd = agentChatTurnUsd("gpt-6-sol", [
      { usage: syntheticModelUsage(1_000, 100) },
      { usage: syntheticModelUsage(1_000, 100) },
    ]);
    assert.ok(Math.abs((usd ?? 0) - 2 * (0.002 + 0.001)) < 1e-9);
  });

  it("does not price a turn with an unreported step or an unpriced model", () => {
    assert.equal(
      agentChatTurnUsd("gpt-6-sol", [
        { usage: syntheticModelUsage(1, 1) },
        { usage: null },
      ]),
      null,
    );
    assert.equal(
      agentChatTurnUsd("no-such-model", [{ usage: syntheticModelUsage(1, 1) }]),
      null,
    );
  });
});

describe("summarizeAgentChatEvalRun", () => {
  const result = (
    overrides: Partial<AgentChatEvalCaseResult>,
  ): AgentChatEvalCaseResult => ({
    caseId: "c",
    durationMs: 1_000,
    errorCode: null,
    misses: [],
    passed: true,
    steps: 2,
    toolCalls: 1,
    usd: 0.01,
    ...overrides,
  });

  it("reports pass rate, misses by kind, latency, steps, calls and cost", () => {
    const summary = summarizeAgentChatEvalRun([
      result({ durationMs: 1_000 }),
      result({
        durationMs: 3_000,
        misses: ["focusAfter"],
        passed: false,
        usd: 0.03,
      }),
      result({
        durationMs: 2_000,
        misses: ["focusAfter", "turnStatus"],
        passed: false,
        steps: 4,
        toolCalls: 3,
        usd: null,
      }),
    ]);

    assert.equal(summary.cases, 3);
    assert.equal(summary.passed, 1);
    assert.ok(Math.abs((summary.passRate ?? 0) - 1 / 3) < 1e-9);
    assert.deepEqual(summary.missesByKind, { focusAfter: 2, turnStatus: 1 });
    assert.equal(summary.latencyP50Ms, 2_000);
    assert.equal(summary.latencyP95Ms, 3_000);
    assert.ok(Math.abs((summary.stepsPerTurn ?? 0) - 8 / 3) < 1e-9);
    assert.ok(Math.abs((summary.toolCallsPerTurn ?? 0) - 5 / 3) < 1e-9);
    assert.equal(summary.unpricedTurns, 1);
    assert.ok(Math.abs((summary.totalUsd ?? 0) - 0.04) < 1e-9);
    assert.ok(Math.abs((summary.costPerTurnUsd ?? 0) - 0.02) < 1e-9);
  });

  it("is empty for no results", () => {
    const summary = summarizeAgentChatEvalRun([]);
    assert.equal(summary.passRate, null);
    assert.equal(summary.costPerTurnUsd, null);
    assert.equal(summary.latencyP95Ms, null);
  });
});
