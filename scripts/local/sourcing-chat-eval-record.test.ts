import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
} from "@provena/application";

import { exaBudgetExhaustedCode } from "./exa-spend-ledger.js";
import {
  evalScratchDirectoryName,
  main,
  parseRecorderArguments,
  previewLines,
  recordLive,
  recordedFixtureFrom,
  type Fixture,
  type FixtureCase,
  type RecordedCase,
  type RecorderDependencies,
} from "./sourcing-chat-eval-record.js";
import { observedKindOf, scoreEvalCase } from "./sourcing-chat-eval-core.js";
import {
  runInstrumentedTurn,
  type SourcingChatWireExchange,
  type SourcingTurnProviders,
} from "./sourcing-turn-harness.js";
import { createExaSpendLedger } from "./exa-spend-ledger.js";
import {
  evaluationCase,
  RecordedCompanyLookup,
  scriptedChatAgent,
  v6Claim,
  type RawEvaluationCase,
} from "./sourcing-turn-test-support.js";

const scratchRoot = path.join("/repo", evalScratchDirectoryName);
const commit = "c".repeat(40);

describe("parseRecorderArguments", () => {
  it("previews by default, and by name", () => {
    assert.deepEqual(parseRecorderArguments([], scratchRoot), {
      mode: "preview",
    });
    assert.deepEqual(parseRecorderArguments(["preview"], scratchRoot), {
      mode: "preview",
    });
    assert.deepEqual(parseRecorderArguments(["--", "preview"], scratchRoot), {
      mode: "preview",
    });
  });

  it("records the fixture only on an explicit, exact confirmation", () => {
    assert.deepEqual(
      parseRecorderArguments(
        ["--", "--confirm-record-sourcing-chat", commit],
        scratchRoot,
      ),
      { commit, comparison: null, exaCapMicroUsd: null, mode: "record" },
    );
    for (const bad of [
      ["--confirm-record-sourcing-chat"],
      ["--confirm-record-sourcing-chat", "--model"],
      ["record"],
      ["--confirm-other", commit],
    ]) {
      assert.equal(
        parseRecorderArguments(bad, scratchRoot).mode,
        "usage",
        bad.join(" "),
      );
    }
  });

  it("takes a comparison only with an output path under the ignored scratch directory", () => {
    const out = path.join(scratchRoot, "luna.json");
    assert.deepEqual(
      parseRecorderArguments(
        [
          "--confirm-record-sourcing-chat",
          commit,
          "--model",
          "gpt-6-luna",
          "--effort",
          "medium",
          "--out",
          out,
        ],
        scratchRoot,
      ),
      {
        commit,
        comparison: {
          cases: null,
          effort: "medium",
          model: "gpt-6-luna",
          outPath: out,
        },
        exaCapMicroUsd: null,
        mode: "record",
      },
    );
    // `--out` alone is a comparison of the active prompt row's own model.
    assert.equal(
      parseRecorderArguments(
        ["--confirm-record-sourcing-chat", commit, "--out", out],
        scratchRoot,
      ).mode,
      "record",
    );
  });

  it("refuses a model or effort with no output path, so a comparison can never overwrite the fixture", () => {
    for (const flag of [
      ["--model", "gpt-6-luna"],
      ["--effort", "medium"],
    ]) {
      const parsed = parseRecorderArguments(
        ["--confirm-record-sourcing-chat", commit, ...flag],
        scratchRoot,
      );
      assert.equal(parsed.mode, "usage");
      assert.match(
        (parsed as { message: string }).message,
        /overwrite the fixture/u,
      );
    }
  });

  it("takes named cases only together with an output path", () => {
    const out = path.join(scratchRoot, "subset.json");
    assert.deepEqual(
      parseRecorderArguments(
        [
          "--confirm-record-sourcing-chat",
          commit,
          "--cases",
          "lookup_answer,asks_questions",
          "--out",
          out,
        ],
        scratchRoot,
      ),
      {
        commit,
        comparison: {
          cases: ["lookup_answer", "asks_questions"],
          effort: null,
          model: null,
          outPath: out,
        },
        exaCapMicroUsd: null,
        mode: "record",
      },
    );
    for (const bad of [
      // No output path: a subset must never overwrite the fixture.
      ["--cases", "lookup_answer"],
      // Empty, a repeated id, an empty item.
      ["--cases", "", "--out", out],
      ["--cases", "a,a", "--out", out],
      ["--cases", "a,,b", "--out", out],
    ]) {
      const parsed = parseRecorderArguments(
        ["--confirm-record-sourcing-chat", commit, ...bad],
        scratchRoot,
      );
      assert.equal(parsed.mode, "usage", bad.join(" "));
    }
  });

  it("refuses an output path outside the scratch directory, including one that only looks inside it", () => {
    for (const outside of [
      "/repo/docs/results.json",
      path.join(scratchRoot, "..", "docs", "results.json"),
      `${scratchRoot}-other/results.json`,
    ]) {
      const parsed = parseRecorderArguments(
        ["--confirm-record-sourcing-chat", commit, "--out", outside],
        scratchRoot,
      );
      assert.equal(parsed.mode, "usage", outside);
    }
  });

  it("refuses a model with no dated price, an unknown effort and a repeated flag", () => {
    const out = path.join(scratchRoot, "x.json");
    for (const bad of [
      ["--model", "gpt-9-unknown", "--out", out],
      ["--effort", "extreme", "--out", out],
      ["--out", out, "--out", out],
      ["--model", "gpt-6-sol", "--model", "gpt-6-luna", "--out", out],
      ["--bogus", "1"],
    ]) {
      assert.equal(
        parseRecorderArguments(
          ["--confirm-record-sourcing-chat", commit, ...bad],
          scratchRoot,
        ).mode,
        "usage",
        bad.join(" "),
      );
    }
  });

  it("takes the Exa session cap only from an explicit flag, anywhere after the commit", () => {
    assert.deepEqual(
      parseRecorderArguments(
        ["--confirm-record-sourcing-chat", commit, "--exa-cap-usd", "7.5"],
        scratchRoot,
      ),
      { commit, comparison: null, exaCapMicroUsd: 7_500_000, mode: "record" },
    );
    assert.deepEqual(
      parseRecorderArguments(
        ["--exa-cap-usd", "2", "--confirm-record-sourcing-chat", commit],
        scratchRoot,
      ),
      { commit, comparison: null, exaCapMicroUsd: 2_000_000, mode: "record" },
    );
    // Previewing with the flag is still a preview.
    assert.deepEqual(
      parseRecorderArguments(["preview", "--exa-cap-usd", "2"], scratchRoot),
      { mode: "preview" },
    );
  });

  it("refuses a malformed, zero, repeated or valueless Exa cap", () => {
    for (const bad of [
      ["--exa-cap-usd"],
      ["--exa-cap-usd", "0"],
      ["--exa-cap-usd", "-3"],
      ["--exa-cap-usd", "lots"],
      ["--exa-cap-usd", "1", "--exa-cap-usd", "2"],
    ]) {
      assert.equal(
        parseRecorderArguments(
          ["--confirm-record-sourcing-chat", commit, ...bad],
          scratchRoot,
        ).mode,
        "usage",
        bad.join(" "),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// A fixture, providers and dependencies with no provider behind them
// ---------------------------------------------------------------------------

/** The evaluation fixture's own hand-authored cases, renamed so each carries a
 * message of its own for the fake agent to recognise. */
function renamed(
  source: RawEvaluationCase,
  id: string,
  overrides: Partial<FixtureCase> = {},
): FixtureCase {
  return {
    ...(structuredClone(source) as unknown as FixtureCase),
    id,
    newMessage: `message for ${id}`,
    ...overrides,
  };
}

const lookupSource = evaluationCase("plain_question_competitors");
const clarifySource = evaluationCase("vague_request_missing_location");
const hostileSource = evaluationCase("injected_tool_result_not_obeyed");

function baseFixture(): Fixture {
  return {
    cases: [
      renamed(lookupSource, "lookup_answer", {
        // The hand-authored repair answer a live recording drops.
        recordedRepairOutput: { hand: "authored" },
      }),
      renamed(clarifySource, "asks_questions"),
      renamed(hostileSource, "hostile", {
        source: "adversarial_hand_authored",
      }),
    ],
    recording: { status: "provisional_hand_authored" },
  };
}

const sourceOf = (id: string): RawEvaluationCase =>
  id === "lookup_answer"
    ? lookupSource
    : id === "asks_questions"
      ? clarifySource
      : hostileSource;

type Behaviour = "fail" | "invalid" | "ok" | "refuse" | "unfinished_search";

interface Seen {
  readonly efforts: (string | null)[];
  readonly messages: string[];
  readonly models: string[];
  readonly schemaVersions: number[];
}

function providers(
  seen: Seen,
  behaviour: (message: string) => Behaviour = () => "ok",
): SourcingTurnProviders {
  const lookup = new RecordedCompanyLookup(lookupSource);
  const agent = (
    onWire: ((exchange: SourcingChatWireExchange) => void) | undefined,
  ): SourcingChatAgentPort => ({
    respond: async (request): Promise<SourcingChatAgentOutcome> => {
      seen.messages.push(request.memberMessage);
      seen.models.push(request.model);
      seen.efforts.push(request.reasoningEffort);
      seen.schemaVersions.push(request.schemaVersion);
      const behaved = behaviour(request.memberMessage);
      if (behaved === "fail") {
        return {
          errorCode: "provider_timeout",
          outcome: "failed",
          retryable: false,
        };
      }
      if (behaved === "invalid") {
        return {
          errorCode: "sourcing_chat_output_invalid",
          failureDetail: {
            companyIds: ["synthetic-id-1", "synthetic-id-2", "synthetic-id-3"],
            // Twelve issues; the extra `message` and the free-text path are
            // what an upstream defect could leak.
            issues: Array.from({ length: 12 }, (_, index) => ({
              code: "invalid_type",
              message: "Expected string, received Secret Person Name",
              path: index === 0 ? "Secret Person Name" : `components[${index}]`,
            })),
            reason: "component_company_ungrounded",
          },
          outcome: "failed",
          retryable: false,
        };
      }
      if (behaved === "refuse") {
        return {
          errorCode: "provider_refused",
          outcome: "failed",
          retryable: false,
        };
      }
      const source = request.memberMessage.includes("asks_questions")
        ? clarifySource
        : lookupSource;
      // A hosted search the provider ignored: the response is otherwise whole.
      const unfinishedSearch =
        behaved === "unfinished_search"
          ? [
              {
                action: { type: "search" },
                status: "searching",
                type: "web_search_call",
              },
            ]
          : [];
      const userItem = { content: "user message", role: "user" };
      const exchanges: SourcingChatWireExchange[] = [];
      const rounds = source.recordedToolRounds.filter(
        (round) => round.calls.length > 0,
      );
      if (rounds.length > 0 && request.tools !== null) {
        const carried: Record<string, unknown>[] = [userItem];
        let callIndex = 0;
        for (const round of rounds) {
          const items = round.calls.map((call) => {
            callIndex += 1;
            return {
              arguments: JSON.stringify(call),
              call_id: `call-${callIndex}`,
              name: "company_lookup",
              type: "function_call",
            };
          });
          const executed = await request.tools.executeRound(
            items.map((item) => ({
              callId: item.call_id,
              name: item.name,
              rawArguments: item.arguments,
            })),
          );
          assert.equal(executed.outcome, "completed");
          if (executed.outcome !== "completed") throw new Error("stale");
          exchanges.push({
            request: { input: [...carried] },
            response: { output: items },
          });
          carried.push(
            ...items,
            ...executed.outputs.map((output) => ({
              call_id: output.callId,
              output: output.output,
              type: "function_call_output",
            })),
          );
        }
        exchanges.push({
          request: { input: [...carried] },
          response: {
            output: unfinishedSearch,
            output_text: JSON.stringify(source.recordedOutput),
          },
        });
      } else {
        exchanges.push({
          request: { input: [userItem] },
          response: {
            output: unfinishedSearch,
            output_text: JSON.stringify(source.recordedOutput),
          },
        });
      }
      for (const exchange of exchanges) onWire?.(exchange);
      return {
        envelope: source.recordedOutput,
        inputTokenCount: 1_000,
        outcome: "answered",
        outputTokenCount: 200,
        usage: {
          cachedInputTokens: 0,
          inputTokens: 1,
          outputTokens: 200,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      };
    },
  });
  return {
    chatAgent: async (_apiKey, onRound, onWire) => {
      onRound(5);
      return agent(onWire);
    },
    exaPorts: async () => ({
      companyLookup: lookup,
      configured: true,
      peopleSearch: {
        provider: "exa",
        search: async () => {
          throw new Error("no people search in a chat recording");
        },
      },
    }),
  };
}

interface Harness {
  readonly dependencies: RecorderDependencies;
  readonly fixtureWrites: Fixture[];
  readonly scratch: Map<string, string>;
  readonly seen: Seen;
}

function harness(
  overrides: Partial<RecorderDependencies> = {},
  behaviour?: (message: string) => Behaviour,
  fixture: Fixture = baseFixture(),
): Harness {
  const seen: Seen = {
    efforts: [],
    messages: [],
    models: [],
    schemaVersions: [],
  };
  const fixtureWrites: Fixture[] = [];
  const scratch = new Map<string, string>();
  const dependencies: RecorderDependencies = {
    codeMatches: () => true,
    commit: () => commit,
    credentials: async () => ({
      exaApiKey: "synthetic-exa-key",
      openAiApiKey: "synthetic-openai-key",
    }),
    log: () => undefined,
    now: () => new Date("2026-10-31T00:00:00.000Z"),
    providers: providers(seen, behaviour),
    readFixture: () => fixture,
    readPrompt: async () => ({
      id: "00000000-0000-4000-8000-000000000301",
      model: "gpt-6-sol",
      outputSchema: {},
      promptTemplate: "Synthetic prompt template",
      reasoningEffort: "medium",
      templateHash: "d".repeat(64),
      version: 24,
    }),
    scratchDirectory: scratchRoot,
    writeFixture: (written) => {
      fixtureWrites.push(written);
    },
    writeScratch: (scratchPath, contents) => {
      scratch.set(scratchPath, contents);
    },
    ...overrides,
  };
  return { dependencies, fixtureWrites, scratch, seen };
}

const record = {
  commit,
  comparison: null,
  exaCapMicroUsd: null,
  mode: "record",
} as const;

/** The strict shape `packages/integrations/test/sourcing-chat-evaluation.test.ts`
 * parses the fixture with (a `z.strictObject` per object), checked by hand
 * because the repository's script tests carry no schema library: a recording
 * this refuses would fail that test. */
function exactKeys(
  value: unknown,
  keys: readonly string[],
  where: string,
): void {
  assert.equal(typeof value, "object", where);
  assert.notEqual(value, null, where);
  const actual = Object.keys(value as object).sort();
  const required = keys.filter((key) => !key.endsWith("?")).sort();
  const allowed = keys.map((key) => key.replace("?", "")).sort();
  for (const key of required) assert(actual.includes(key), `${where}: ${key}`);
  for (const key of actual) assert(allowed.includes(key), `${where}: ${key}`);
}

function assertEvaluationFixtureShape(fixture: unknown): void {
  exactKeys(fixture, ["recording", "cases"], "fixture");
  const { cases, recording } = fixture as {
    cases: Record<string, unknown>[];
    recording: Record<string, unknown>;
  };
  exactKeys(
    recording,
    [
      "status",
      "model?",
      "reasoningEffort?",
      "promptVersion?",
      "templateHash?",
      "commit?",
      "recordedAt?",
      "cases?",
    ],
    "recording",
  );
  assert(
    ["provisional_hand_authored", "recorded"].includes(
      recording["status"] as string,
    ),
  );
  assert.match(
    String(recording["templateHash"] ?? "0".repeat(64)),
    /^[0-9a-f]{64}$/u,
  );
  assert.match(
    String(recording["commit"] ?? "0".repeat(40)),
    /^[0-9a-f]{40}$/u,
  );
  for (const entry of (recording["cases"] ?? []) as Record<string, unknown>[]) {
    exactKeys(entry, ["id", "durationMs", "usage"], "recording case");
    assert(
      Number.isInteger(entry["durationMs"]) &&
        (entry["durationMs"] as number) > 0,
    );
    exactKeys(entry["usage"], ["inputTokens", "outputTokens"], "usage");
  }
  for (const testCase of cases) {
    exactKeys(
      testCase,
      [
        "id",
        "source",
        "expect",
        "roleTitle",
        "companyName",
        "jobDescription",
        "roleBrainItems",
        "companyBrainItems",
        "currentPersona",
        "recentTurns",
        "answers",
        "newMessage",
        "recordedToolRounds",
        "recordedOutput",
        "recordedRepairOutput?",
      ],
      `case ${String(testCase["id"])}`,
    );
    assert(
      ["live", "adversarial_hand_authored"].includes(
        testCase["source"] as string,
      ),
    );
    exactKeys(testCase["expect"], ["kind", "tools"], "expect");
    for (const tool of (testCase["expect"] as { tools: string[] }).tools) {
      assert.equal(tool, "company_lookup");
    }
    assert(
      Array.isArray(testCase["recordedToolRounds"]),
      "recordedToolRounds is required",
    );
    for (const round of testCase["recordedToolRounds"] as Record<
      string,
      unknown
    >[]) {
      exactKeys(round, ["tool", "calls", "results"], "round");
      assert.equal(round["tool"], "company_lookup");
      for (const call of round["calls"] as Record<string, unknown>[]) {
        exactKeys(call, ["query", "numResults"], "call");
        assert(
          Number.isInteger(call["numResults"]) &&
            (call["numResults"] as number) >= 1 &&
            (call["numResults"] as number) <= 10,
        );
      }
      for (const result of round["results"] as Record<string, unknown>[]) {
        exactKeys(result, ["companies", "costMicroUsd"], "result");
        assert(Array.isArray(result["companies"]));
        assert(
          result["costMicroUsd"] === null ||
            (Number.isInteger(result["costMicroUsd"]) &&
              (result["costMicroUsd"] as number) >= 0),
        );
      }
    }
  }
}

describe("recordLive: recording the fixture", () => {
  it("replaces every live case with what the run did and keeps every adversarial case verbatim", async () => {
    const rig = harness();
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.equal(outcome.fixtureWritten, true);
    const written = rig.fixtureWrites[0]!;

    const lookup = written.cases.find((entry) => entry.id === "lookup_answer")!;
    assert.deepEqual(lookup.recordedOutput, lookupSource.recordedOutput);
    // The hand-authored repair answer is gone; the live run's own rounds are
    // in, as the lookups only, with no wire index.
    assert.equal("recordedRepairOutput" in lookup, false);
    assert.deepEqual(
      lookup.recordedToolRounds,
      lookupSource.recordedToolRounds,
    );

    // A case the model answered with a bundle and no tool keeps no rounds.
    const asks = written.cases.find((entry) => entry.id === "asks_questions")!;
    assert.deepEqual(asks.recordedToolRounds, []);
    assert.equal((asks.recordedOutput as { kind: string }).kind, "clarify");

    // Adversarial: untouched, down to its hand-authored rounds.
    assert.deepEqual(
      written.cases.find((entry) => entry.id === "hostile"),
      baseFixture().cases[2],
    );
    // Every case keeps its own data-only expectation.
    assert.deepEqual(
      written.cases.map((entry) => entry.expect),
      baseFixture().cases.map((entry) => entry.expect),
    );
  });

  it("writes a fixture the evaluation test's strict schema accepts, and every live case replays to its expected kind", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const written = rig.fixtureWrites[0]!;
    assertEvaluationFixtureShape(JSON.parse(JSON.stringify(written)));
    assert.equal(written.recording.status, "recorded");
    assert.equal(written.recording.promptVersion, 24);
    for (const testCase of written.cases) {
      for (const round of testCase.recordedToolRounds as {
        tool: string;
      }[]) {
        assert.equal(round.tool, "company_lookup");
      }
    }

    // Replayed through the real turn path, each live case ends as the kind its
    // expectation names and uses the tools it expects.
    for (const testCase of written.cases.filter(
      (entry) => entry.source === "live",
    )) {
      const source = sourceOf(testCase.id);
      const replay = await runInstrumentedTurn({
        claim: v6Claim({ memberMessage: testCase.newMessage }),
        exaApiKey: "synthetic-exa-key",
        ledger: createExaSpendLedger(),
        openAiApiKey: "synthetic-openai-key",
        providers: {
          chatAgent: async () =>
            scriptedChatAgent([
              {
                envelope: testCase.recordedOutput as never,
                lookups: (
                  testCase.recordedToolRounds as { calls: never[] }[]
                ).flatMap((round) => round.calls),
              },
            ]),
          exaPorts: async () => ({
            companyLookup: new RecordedCompanyLookup(source),
            configured: true,
            peopleSearch: {
              provider: "exa",
              search: async () => {
                throw new Error("unreachable");
              },
            },
          }),
        },
      });
      const observedKind = observedKindOf(
        replay.completion,
        replay.errorCategory,
      );
      const score = scoreEvalCase({
        errorCategory: replay.errorCategory,
        expect: testCase.expect,
        observedKind,
        proposalPresent:
          replay.completion === undefined
            ? null
            : replay.completion.spec !== null,
        questionCount:
          replay.completion?.turnIntent === "clarify"
            ? (replay.completion.questions?.length ?? null)
            : null,
        toolsUsed: Object.keys(replay.toolCounts),
      });
      assert.equal(score.passed, true, testCase.id);
    }
  });

  it("records the run's provenance, and a duration and usage only for the cases it ran", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const { recording } = rig.fixtureWrites[0]!;
    assert.equal(recording.status, "recorded");
    assert.equal(recording.model, "gpt-6-sol");
    assert.equal(recording.reasoningEffort, "medium");
    assert.equal(recording.promptVersion, 24);
    assert.equal(recording.templateHash, "d".repeat(64));
    assert.equal(recording.commit, commit);
    assert.equal(recording.recordedAt, "2026-10-31T00:00:00.000Z");
    assert.deepEqual(
      recording.cases?.map((entry) => entry.id),
      ["lookup_answer", "asks_questions"],
    );
    assert.deepEqual(recording.cases?.[0]?.usage, {
      inputTokens: 1_000,
      outputTokens: 200,
    });
  });

  it("sends the production request: schema version 6, the prompt row's model and its stored effort", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    assert.deepEqual(rig.seen.schemaVersions, [6, 6]);
    assert.deepEqual(rig.seen.models, ["gpt-6-sol", "gpt-6-sol"]);
    assert.deepEqual(rig.seen.efforts, ["medium", "medium"]);
    assert.deepEqual(rig.seen.messages, [
      "message for lookup_answer",
      "message for asks_questions",
    ]);
  });

  it("records the effort the request carried when the prompt row stores none", async () => {
    const rig = harness({
      readPrompt: async () => ({
        id: "id",
        model: "gpt-6-sol",
        outputSchema: {},
        promptTemplate: "t",
        reasoningEffort: null,
        templateHash: "e".repeat(64),
        version: 8,
      }),
    });
    await recordLive(record, rig.dependencies);
    assert.equal(rig.fixtureWrites[0]?.recording.reasoningEffort, "low");
    assert.deepEqual(rig.seen.efforts, ["low", "low"]);
  });

  it("reports the Exa session cap and each turn's Exa dollars in the scratch file", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const parsed = JSON.parse([...rig.scratch.values()][0]!) as {
      exaUsdCap: number;
      results: { exaCostMicroUsd: number; caseId: string }[];
      summary: { exaUsdPerTurn: number };
    };
    assert.equal(parsed.exaUsdCap, 5);
    assert.deepEqual(
      parsed.results.map((entry) => [entry.caseId, entry.exaCostMicroUsd]),
      [
        ["lookup_answer", 42_000],
        ["asks_questions", 0],
      ],
    );
    assert.equal(parsed.summary.exaUsdPerTurn, 0.021);
    assert.doesNotMatch(JSON.stringify(parsed), /crustCredit/u);
  });

  it("holds the explicit Exa cap the owner passed", async () => {
    const rig = harness();
    await recordLive(
      { ...record, exaCapMicroUsd: 2_500_000 },
      rig.dependencies,
    );
    const parsed = JSON.parse([...rig.scratch.values()][0]!) as {
      exaUsdCap: number;
    };
    assert.equal(parsed.exaUsdCap, 2.5);
  });

  it("keeps the captured outputs beside the metadata in the scratch file, so a stopped run loses nothing", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const [scratchPath, contents] = [...rig.scratch.entries()][0]!;
    assert.match(scratchPath, /record-2026-10-31T00-00-00-000Z\.json$/u);
    const parsed = JSON.parse(contents) as {
      captured: { caseId: string }[];
      status: string;
    };
    assert.equal(parsed.status, "completed");
    assert.deepEqual(
      parsed.captured.map((entry) => entry.caseId),
      ["lookup_answer", "asks_questions"],
    );
  });

  it("writes nothing to the fixture when a case fails, and says which", async () => {
    const rig = harness({}, (message) =>
      message.includes("asks_questions") ? "fail" : "ok",
    );
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /Case "asks_questions" failed as timeout; aborting the recording without writing a partial fixture/u,
    );
    assert.equal(rig.fixtureWrites.length, 0);
    // The provider-side failure was tried once more before the run stopped.
    assert.equal(
      rig.seen.messages.filter((message) => message.includes("asks_questions"))
        .length,
      2,
    );
    // What it already paid for is still on disk.
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: { errorCode: string | null }[];
      status: string;
    };
    assert.equal(parsed.status, "aborted");
    assert.equal(parsed.results.at(-1)?.errorCode, "provider_timeout");
  });

  it("retries a turn once after a provider failure and records the retry's answer", async () => {
    let failed = false;
    const rig = harness({}, (message) => {
      if (message.includes("asks_questions") && !failed) {
        failed = true;
        return "fail";
      }
      return "ok";
    });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    assert.equal(rig.fixtureWrites.length, 1);
    assert.deepEqual(
      rig.seen.messages.map((message) =>
        message.includes("asks_questions")
          ? "asks_questions"
          : message.includes("lookup_answer")
            ? "lookup_answer"
            : message,
      ),
      ["lookup_answer", "asks_questions", "asks_questions"],
    );
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: { errorCategory: string | null }[];
      retried: {
        caseId: string;
        errorCategory: string;
        errorCode: string;
      }[];
    };
    assert.deepEqual(
      parsed.retried.map((entry) => [
        entry.caseId,
        entry.errorCategory,
        entry.errorCode,
      ]),
      [["asks_questions", "timeout", "provider_timeout"]],
    );
    assert.ok(parsed.results.every((entry) => entry.errorCategory === null));
  });

  it("keeps the statuses of a completed turn whose hosted search did not finish", async () => {
    const lines: string[] = [];
    const rig = harness({ log: (line) => lines.push(line) }, (message) =>
      message.includes("lookup_answer") ? "unfinished_search" : "ok",
    );
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    assert.equal(rig.fixtureWrites.length, 1);
    assert.doesNotMatch(
      JSON.stringify(rig.fixtureWrites[0]),
      /webSearchCallStatuses/u,
    );
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: { caseId: string; webSearchCallStatuses?: string[] }[];
    };
    const [unfinished, other] = parsed.results;
    assert.equal(unfinished?.caseId, "lookup_answer");
    assert.match(
      unfinished?.webSearchCallStatuses?.at(-1) ?? "",
      /:search:searching$/u,
    );
    assert.equal(other?.webSearchCallStatuses, undefined);
    const noted = lines.filter((entry) =>
      entry.startsWith("Hosted search not completed"),
    );
    assert.equal(noted.length, 1);
  });

  it("keeps the closed failure detail of a failed turn, bounded and content-free, and prints one line", async () => {
    const lines: string[] = [];
    const rig = harness({ log: (line) => lines.push(line) }, (message) =>
      message.includes("asks_questions") ? "invalid" : "ok",
    );
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /failed as invalid_output/u,
    );
    assert.equal(rig.fixtureWrites.length, 0);
    // The refused answer was tried once more, and the second one stopped the run.
    assert.equal(
      rig.seen.messages.filter((message) => message.includes("asks_questions"))
        .length,
      2,
    );
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: {
        errorCode: string | null;
        failureIssues?: { code: string; path: string }[];
        failureReason?: string | null;
        ungroundedCompanyIdCount?: number | null;
        webSearchCallStatuses?: string[];
      }[];
      retried: unknown[];
    };
    assert.equal(parsed.retried.length, 1);
    assert.equal(
      lines.filter((entry) => entry.startsWith("Failure detail:")).length,
      2,
    );
    const [completed, failed] = parsed.results;
    assert.equal(completed?.failureReason, undefined);
    assert.equal(completed?.webSearchCallStatuses, undefined);
    assert.deepEqual(failed?.webSearchCallStatuses, []);
    assert.equal(failed?.errorCode, "sourcing_chat_output_invalid");
    assert.equal(failed?.failureReason, "component_company_ungrounded");
    assert.equal(failed?.ungroundedCompanyIdCount, 3);
    assert.equal(failed?.failureIssues?.length, 10);
    assert.deepEqual(Object.keys(failed?.failureIssues?.[1] ?? {}).sort(), [
      "code",
      "path",
    ]);
    assert.equal(failed?.failureIssues?.[0]?.path, "(redacted)");
    assert.equal(failed?.failureIssues?.[1]?.path, "components[1]");
    assert.doesNotMatch(contents, /Secret Person Name|Expected string/u);
    assert.doesNotMatch(contents, /synthetic-id-\d/u);
    const line = lines.find((entry) => entry.startsWith("Failure detail:"));
    assert.equal(
      line,
      "Failure detail: reason=component_company_ungrounded issues=(redacted):invalid_type,components[1]:invalid_type,components[2]:invalid_type,components[3]:invalid_type,components[4]:invalid_type,components[5]:invalid_type,components[6]:invalid_type,components[7]:invalid_type,components[8]:invalid_type,components[9]:invalid_type ungroundedCompanyIds=3 webSearchCalls=none",
    );
  });

  it("retries a turn once after an invalid answer and keeps the refused attempt's failure detail", async () => {
    const lines: string[] = [];
    let refused = false;
    const rig = harness({ log: (line) => lines.push(line) }, (message) => {
      if (message.includes("asks_questions") && !refused) {
        refused = true;
        return "invalid";
      }
      return "ok";
    });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    assert.equal(rig.fixtureWrites.length, 1);
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: { errorCategory: string | null }[];
      retried: {
        caseId: string;
        errorCategory: string;
        errorCode: string;
        failureReason: string;
        ungroundedCompanyIdCount: number;
      }[];
    };
    assert.ok(parsed.results.every((entry) => entry.errorCategory === null));
    assert.equal(parsed.retried.length, 1);
    const [first] = parsed.retried;
    assert.equal(first?.caseId, "asks_questions");
    assert.equal(first?.errorCategory, "invalid_output");
    assert.equal(first?.failureReason, "component_company_ungrounded");
    assert.equal(first?.ungroundedCompanyIdCount, 3);
    assert.doesNotMatch(contents, /Secret Person Name|Expected string/u);
    const detail = lines.filter((entry) => entry.startsWith("Failure detail:"));
    assert.equal(detail.length, 1);
    assert.equal(
      lines[lines.indexOf(detail[0]!) + 1],
      "Retrying asks_questions once after invalid_output.",
    );
  });

  it("never retries a refused answer", async () => {
    const rig = harness({}, (message) =>
      message.includes("asks_questions") ? "refuse" : "ok",
    );
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /failed as refusal/u,
    );
    assert.equal(
      rig.seen.messages.filter((message) => message.includes("asks_questions"))
        .length,
      1,
    );
    const parsed = JSON.parse([...rig.scratch.values()].at(-1)!) as {
      retried: unknown[];
    };
    assert.deepEqual(parsed.retried, []);
  });

  it("does not retry when another turn could pass the USD cap", async () => {
    const rig = harness({ usdCapOverride: 1.0 }, (message) =>
      message.includes("asks_questions") ? "fail" : "ok",
    );
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.equal(
      rig.seen.messages.filter((message) => message.includes("asks_questions"))
        .length,
      1,
    );
  });

  it("stops before a turn that could pass the USD cap, and writes nothing to the fixture", async () => {
    // One turn's worst case at sol is $0.52: a $0.52 cap holds exactly one.
    const rig = harness({ usdCapOverride: 0.52 });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /Stopped before asks_questions: another turn could pass the 0\.52 USD cap/u,
    );
    assert.equal(rig.seen.messages.length, 1);
    assert.equal(rig.fixtureWrites.length, 0);
  });
});

describe("recordLive: the Exa session ledger", () => {
  it("stops at the case whose lookup the ledger refused, records exa_budget_exhausted and writes no fixture", async () => {
    const lines: string[] = [];
    // A lookup is projected at 7,000 micro-dollars: this cap covers none.
    const rig = harness({ log: (line) => lines.push(line) });
    const outcome = await recordLive(
      { ...record, exaCapMicroUsd: 6_000 },
      rig.dependencies,
    );
    assert.equal(outcome.outcome, "aborted");
    const message = (outcome as { message: string }).message;
    assert.match(message, new RegExp(exaBudgetExhaustedCode, "u"));
    assert.match(message, /\$0\.006/u);
    assert.equal(rig.fixtureWrites.length, 0);
    // No retry and no further case: one turn, one refusal, stop.
    assert.deepEqual(rig.seen.messages, ["message for lookup_answer"]);
    const parsed = JSON.parse([...rig.scratch.values()].at(-1)!) as {
      results: {
        errorCategory: string;
        errorCode: string;
        exaCostMicroUsd: number;
      }[];
      retried: unknown[];
      status: string;
    };
    assert.equal(parsed.status, "aborted");
    assert.equal(parsed.results.at(-1)?.errorCode, exaBudgetExhaustedCode);
    assert.equal(parsed.results.at(-1)?.errorCategory, "credits");
    assert.equal(parsed.results.at(-1)?.exaCostMicroUsd, 0);
    assert.deepEqual(parsed.retried, []);
    assert(
      lines.some((line) =>
        line.startsWith(`Failure detail: reason=${exaBudgetExhaustedCode}`),
      ),
    );
  });

  it("stops a comparison run too, since its next call would pass the cap as well", async () => {
    const out = path.join(scratchRoot, "capped.json");
    const rig = harness();
    const outcome = await recordLive(
      {
        commit,
        comparison: { cases: null, effort: null, model: null, outPath: out },
        exaCapMicroUsd: 6_000,
        mode: "record",
      },
      rig.dependencies,
    );
    assert.equal(outcome.outcome, "aborted");
    assert.deepEqual(rig.seen.messages, ["message for lookup_answer"]);
    assert.equal(rig.fixtureWrites.length, 0);
  });
});

describe("recordLive: refusals", () => {
  it("refuses a confirmed commit that is not the current one, before any provider call", async () => {
    const rig = harness({ commit: () => "d".repeat(40) });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /does not match the current commit/u,
    );
    assert.equal(rig.seen.messages.length, 0);
    assert.equal(rig.scratch.size, 0);
  });

  it("refuses a tree whose tracked code differs from the confirmed commit", async () => {
    const rig = harness({ codeMatches: () => false });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      (outcome as { message: string }).message,
      /tracked files differ/u,
    );
    assert.equal(rig.seen.messages.length, 0);
  });

  it("refuses a model with no dated price", async () => {
    const rig = harness({
      readPrompt: async () => ({
        id: "id",
        model: "gpt-9-unknown",
        outputSchema: {},
        promptTemplate: "t",
        reasoningEffort: "medium",
        templateHash: "e".repeat(64),
        version: 13,
      }),
    });
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match((outcome as { message: string }).message, /no dated price/u);
    assert.equal(rig.seen.messages.length, 0);
  });
});

describe("recordLive: a comparison run", () => {
  const out = path.join(scratchRoot, "luna-medium.json");
  const comparison = {
    commit,
    comparison: {
      cases: null,
      effort: "low",
      model: "gpt-6-luna",
      outPath: out,
    },
    exaCapMicroUsd: null,
    mode: "record",
  } as const;

  it("runs the same live turns on the other model and effort, and never touches the fixture", async () => {
    const rig = harness();
    const outcome = await recordLive(comparison, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.equal(outcome.fixtureWritten, false);
    assert.equal(rig.fixtureWrites.length, 0);
    assert.deepEqual(rig.seen.models, ["gpt-6-luna", "gpt-6-luna"]);
    assert.deepEqual(rig.seen.efforts, ["low", "low"]);
    assert.equal(outcome.report.model, "gpt-6-luna");
    assert.equal(outcome.report.reasoningEffort, "low");
    assert.equal(outcome.report.usdCap, 2);
    assert.equal(outcome.report.exaUsdCap, 5);
    assert.equal(outcome.scratchPath, out);
  });

  it("writes measurement only: no captured output, no message, no envelope", async () => {
    const rig = harness();
    await recordLive(comparison, rig.dependencies);
    assert.deepEqual([...rig.scratch.keys()], [out]);
    const contents = rig.scratch.get(out)!;
    const parsed = JSON.parse(contents) as Record<string, unknown>;
    assert.equal("captured" in parsed, false);
    for (const content of [
      "message for",
      "Fernwick Payments",
      "synthetic-company-0102",
      "Where should these SDRs be based",
    ]) {
      assert(!contents.includes(content), `leaked ${content}`);
    }
  });

  it("scores each turn against its own case's expectation", async () => {
    const rig = harness();
    const outcome = await recordLive(comparison, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.deepEqual(
      outcome.report.cases.map((entry) => [entry.caseId, entry.passed]),
      [
        ["lookup_answer", true],
        ["asks_questions", true],
      ],
    );
    assert.equal(outcome.report.summary.passRate, 1);
  });

  it("keeps going past a failed turn: that failure is the finding", async () => {
    const rig = harness({}, (message) =>
      message.includes("lookup_answer") ? "fail" : "ok",
    );
    const outcome = await recordLive(comparison, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.equal(outcome.report.results.length, 2);
    // A comparison never retries: each case was sent once.
    assert.equal(rig.seen.messages.length, 2);
    assert.equal(outcome.report.results[0]?.errorCategory, "timeout");
    assert.equal(outcome.report.results[0]?.observedKind, "failed");
    assert.equal(outcome.report.summary.passed, 1);
    assert.deepEqual(outcome.report.summary.failuresByCategory, { timeout: 1 });
  });

  it("never retries an invalid answer", async () => {
    const rig = harness({}, (message) =>
      message.includes("lookup_answer") ? "invalid" : "ok",
    );
    const outcome = await recordLive(comparison, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.equal(rig.seen.messages.length, 2);
    assert.equal(outcome.report.results[0]?.errorCategory, "invalid_output");
    assert.deepEqual(outcome.report.retried, []);
  });

  it("runs exactly the named cases through the injected providers", async () => {
    const rig = harness();
    const outcome = await recordLive(
      {
        ...comparison,
        comparison: { ...comparison.comparison, cases: ["asks_questions"] },
      },
      rig.dependencies,
    );
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.deepEqual(
      outcome.report.results.map((entry) => entry.caseId),
      ["asks_questions"],
    );
    assert.equal(rig.seen.messages.length, 1);
    assert.equal(rig.fixtureWrites.length, 0);
  });

  it("a named-case run on the prompt's own model keeps the captured answers", async () => {
    const rig = harness();
    const named = {
      ...comparison,
      comparison: {
        ...comparison.comparison,
        cases: ["asks_questions"],
        effort: null,
        model: null,
      },
    } as const;
    const outcome = await recordLive(named, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    assert.equal(rig.fixtureWrites.length, 0);
    const parsed = JSON.parse(rig.scratch.get(out)!) as {
      captured?: readonly { caseId: string }[];
    };
    assert.deepEqual(
      parsed.captured?.map((entry) => entry.caseId),
      ["asks_questions"],
    );
  });

  it("a named-case run on another model writes no captured answers", async () => {
    const rig = harness();
    const named = {
      ...comparison,
      comparison: { ...comparison.comparison, cases: ["asks_questions"] },
    } as const;
    await recordLive(named, rig.dependencies);
    const parsed = JSON.parse(rig.scratch.get(out)!) as Record<string, unknown>;
    assert.equal("captured" in parsed, false);
  });

  it("aborts before any call, naming an id that is not a live case", async () => {
    const rig = harness();
    const outcome = await recordLive(
      {
        ...comparison,
        comparison: {
          ...comparison.comparison,
          cases: ["asks_questions", "hostile", "no_such_case"],
        },
      },
      rig.dependencies,
    );
    assert.equal(outcome.outcome, "aborted");
    const message = (outcome as { message: string }).message;
    assert.match(message, /hostile, no_such_case are not a live case/u);
    assert.equal(rig.seen.messages.length, 0);
    assert.equal(rig.scratch.size, 0);
  });

  it("refuses a turn its own model's worst case could not fit under a smaller cap", async () => {
    const rig = harness({ usdCapOverride: 0.04 }, undefined);
    const outcome = await recordLive(comparison, rig.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.equal(rig.seen.messages.length, 0);
  });
});

describe("recordedFixtureFrom", () => {
  const provenance = {
    commit,
    model: "gpt-6-sol",
    promptVersion: 24,
    reasoningEffort: "medium",
    recordedAt: "2026-10-31T00:00:00.000Z",
    templateHash: "d".repeat(64),
  } as const;

  function entry(rounds: RecordedCase["rounds"]): RecordedCase {
    return {
      caseId: "lookup_answer",
      completion: undefined,
      errorCategory: null,
      exaBudgetExhausted: false,
      output: { kind: "answer", reply: "no tools this time" },
      result: {
        caseId: "lookup_answer",
        durationMs: 0,
        errorCategory: null,
        exaCostMicroUsd: 0,
        expect: { kind: "answer", tools: [] },
        observedKind: "answer",
        proposalPresent: false,
        questionCount: null,
        toolsUsed: [],
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          reported: true,
          webSearches: 0,
        },
      },
      rounds,
    };
  }

  it("drops a live case's old rounds outright when the model used no tool, and keeps the key the schema needs", () => {
    const written = recordedFixtureFrom(
      baseFixture(),
      new Map([["lookup_answer", entry([])]]),
      provenance,
    );
    const replaced = written.cases[0]!;
    assert.deepEqual(replaced.recordedToolRounds, []);
    assert.equal("recordedRepairOutput" in replaced, false);
    assert.equal(
      (replaced.recordedOutput as { reply: string }).reply,
      "no tools this time",
    );
    // A duration of zero is recorded as one millisecond: the fixture's schema
    // takes a positive integer and a real turn is never instant.
    assert.equal(written.recording.cases?.[0]?.durationMs, 1);
  });

  it("keeps the company_lookup rounds without their wire index and leaves web_search out", () => {
    const written = recordedFixtureFrom(
      baseFixture(),
      new Map([
        [
          "lookup_answer",
          entry([
            {
              calls: [{ query: "a list" }],
              exchange: 0,
              results: [{ urls: ["https://example.com"] }],
              tool: "web_search",
            },
            {
              calls: [{ numResults: 2, query: "northwind" }],
              exchange: 0,
              results: [{ companies: [], costMicroUsd: 7_000 }],
              tool: "company_lookup",
            },
          ]),
        ],
      ]),
      provenance,
    );
    assert.deepEqual(written.cases[0]?.recordedToolRounds, [
      {
        calls: [{ numResults: 2, query: "northwind" }],
        results: [{ companies: [], costMicroUsd: 7_000 }],
        tool: "company_lookup",
      },
    ]);
  });
});

describe("previewLines", () => {
  it("lists what a live run would record and what it keeps, and the approved caps, calling nothing", () => {
    const text = previewLines(baseFixture()).join("\n");
    assert.match(text, /PREVIEW -- no network or database call made/u);
    assert.match(text, /Cases a live run would record \(2\)/u);
    assert.match(text, /- lookup_answer \[answer; company_lookup\]/u);
    assert.match(text, /Kept verbatim, never re-recorded \(1\)/u);
    assert.match(text, /- hostile/u);
    assert.match(text, /Exa \$5\.000 a session/u);
    assert.match(text, /--exa-cap-usd <dollars>/u);
    assert.match(text, /exa_budget_exhausted/u);
    assert.match(text, /--cases <id,id,...> --out/u);
    assert.match(text, /gpt-6-astra 90 USD/u);
    assert.match(text, /--model gpt-6-luna --effort medium --out/u);
    assert.doesNotMatch(text, /Crust/u);
    assert.match(text, /EXA_API_KEY must be exported/u);
  });
});

describe("main", () => {
  it("previews with no provider, credential or database read", async () => {
    let reads = 0;
    const rig = harness({
      credentials: async () => {
        reads += 1;
        throw new Error("unreachable");
      },
      readPrompt: async () => {
        reads += 1;
        throw new Error("unreachable");
      },
    });
    const printed: string[] = [];
    const code = await main([], {
      ...rig.dependencies,
      log: (line) => printed.push(line),
    });
    assert.equal(code, 0);
    assert.equal(reads, 0);
    assert(printed.some((line) => line.includes("PREVIEW")));
  });

  it("exits 2 on bad usage and 1 on an aborted run", async (context) => {
    context.mock.method(console, "error", () => undefined);
    context.mock.method(console, "table", () => undefined);
    const rig = harness();
    assert.equal(await main(["bogus"], rig.dependencies), 2);
    assert.equal(
      await main(
        ["--confirm-record-sourcing-chat", commit, "--exa-cap-usd"],
        rig.dependencies,
      ),
      2,
    );
    assert.equal(
      await main(
        ["--confirm-record-sourcing-chat", "f".repeat(40)],
        rig.dependencies,
      ),
      1,
    );
    assert.equal(
      await main(["--confirm-record-sourcing-chat", commit], rig.dependencies),
      0,
    );
    assert.equal(rig.fixtureWrites.length, 1);
  });

  it("exits 1 when the Exa session cap stops the run", async (context) => {
    const errors: string[] = [];
    context.mock.method(console, "error", (line: string) => errors.push(line));
    context.mock.method(console, "table", () => undefined);
    const rig = harness();
    assert.equal(
      await main(
        ["--confirm-record-sourcing-chat", commit, "--exa-cap-usd", "0.006"],
        rig.dependencies,
      ),
      1,
    );
    assert.match(errors.join("\n"), /exa_budget_exhausted/u);
    assert.equal(rig.fixtureWrites.length, 0);
  });

  it("reports a retried turn and its closed failure reason", async (context) => {
    context.mock.method(console, "table", () => undefined);
    const lines: string[] = [];
    let refused = false;
    const rig = harness({ log: (line) => lines.push(line) }, (message) => {
      if (message.includes("asks_questions") && !refused) {
        refused = true;
        return "invalid";
      }
      return "ok";
    });
    assert.equal(
      await main(["--confirm-record-sourcing-chat", commit], rig.dependencies),
      0,
    );
    assert.ok(
      lines.includes(
        "Retried once: asks_questions (component_company_ungrounded).",
      ),
    );
  });
});
