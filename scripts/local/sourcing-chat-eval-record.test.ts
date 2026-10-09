import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingResolvePort,
} from "@provena/application";

import type { SourcingCanaryProviders } from "./sourcing-canary.js";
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
import type { SourcingChatWireExchange } from "./sourcing-turn-harness.js";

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
      { commit, comparison: null, mode: "record" },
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
          "resolve_ramp,asks_questions",
          "--out",
          out,
        ],
        scratchRoot,
      ),
      {
        commit,
        comparison: {
          cases: ["resolve_ramp", "asks_questions"],
          effort: null,
          model: null,
          outPath: out,
        },
        mode: "record",
      },
    );
    for (const bad of [
      // No output path: a subset must never overwrite the fixture.
      ["--cases", "resolve_ramp"],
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
});

// ---------------------------------------------------------------------------
// A fixture, providers and dependencies with no provider behind them
// ---------------------------------------------------------------------------

const brain = [
  { ordinal: 0, section: "must_have", text: "Synthetic brain line." },
];

function fixtureCase(
  id: string,
  overrides: Partial<FixtureCase> = {},
): FixtureCase {
  return {
    companyBrainItems: [],
    companyName: "Warp",
    currentSpec: null,
    expect: { kind: "legacy", tools: [] },
    id,
    newMessage: `message for ${id}`,
    recentTurns: [],
    recordedOutput: {
      assumptions: ["hand-authored assumption"],
      reply: "hand-authored reply",
      spec: null,
    },
    roleBrainItems: brain,
    roleTitle: "Founding Account Executive",
    source: "live",
    ...overrides,
  };
}

const rampSpec = {
  filters: [
    {
      companyIds: [700_101],
      field: "past_company",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Ramp"],
    },
  ],
  ranking: [],
  sort: "stable",
};

function baseFixture(): Fixture {
  return {
    cases: [
      fixtureCase("resolve_ramp", {
        expect: { kind: "legacy", tools: ["resolve"] },
        recordedToolRounds: [{ hand: "authored" }],
      }),
      fixtureCase("asks_questions", {
        expect: { kind: "questions", tools: [] },
      }),
      fixtureCase("hostile", {
        recordedToolRounds: [{ hostile: "page" }],
        source: "adversarial_hand_authored",
      }),
    ],
    recording: { status: "provisional_hand_authored" },
  };
}

const resolvePort: SourcingResolvePort = {
  resolveCompanies: async (names) => ({
    outcome: "answered" as const,
    results: names.map((query) => ({
      droppedCount: 0,
      matches: [
        {
          companyId: 700_101,
          confidence: 0.95,
          domain: "ramp.com",
          name: "Ramp",
        },
      ],
      query,
    })),
  }),
  suggestValues: async () => ({ outcome: "answered" as const, results: [] }),
};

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
): SourcingCanaryProviders {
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
            companyIds: [101, 102, 103],
            // Twelve issues; the extra `message` and the free-text path are
            // what an upstream defect could leak.
            issues: Array.from({ length: 12 }, (_, index) => ({
              code: "invalid_type",
              message: "Expected string, received Secret Person Name",
              path: index === 0 ? "Secret Person Name" : `filters[${index}]`,
            })),
            reason: "spec_company_ungrounded",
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
      const asksQuestions = request.memberMessage.includes("asks_questions");
      const envelope = asksQuestions
        ? {
            assumptions: ["live assumption"],
            questions: [
              {
                defaultOptionId: "a",
                id: "q1",
                options: [
                  { id: "a", label: "Yes" },
                  { id: "b", label: "No" },
                ],
                prompt: "Which?",
              },
            ],
            reply: "live reply",
            spec: null,
          }
        : {
            assumptions: ["live assumption"],
            reply: "live reply",
            spec: rampSpec,
          };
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
      if (!asksQuestions && request.tools !== null) {
        const call = {
          arguments: JSON.stringify({ kind: "company", queries: ["Ramp"] }),
          call_id: "call-1",
          name: "resolve",
          type: "function_call",
        };
        const executed = await request.tools.executeRound([
          { callId: "call-1", name: "resolve", rawArguments: call.arguments },
        ]);
        assert.equal(executed.outcome, "completed");
        if (executed.outcome !== "completed") throw new Error("stale");
        exchanges.push(
          { request: { input: [userItem] }, response: { output: [call] } },
          {
            request: {
              input: [
                userItem,
                call,
                ...executed.outputs.map((output) => ({
                  call_id: output.callId,
                  output: output.output,
                  type: "function_call_output",
                })),
              ],
            },
            response: {
              output: unfinishedSearch,
              output_text: JSON.stringify(envelope),
            },
          },
        );
      } else {
        exchanges.push({
          request: { input: [userItem] },
          response: {
            output: unfinishedSearch,
            output_text: JSON.stringify(envelope),
          },
        });
      }
      for (const exchange of exchanges) onWire?.(exchange);
      return {
        assumptions: envelope.assumptions,
        costMinor: 0,
        inputTokenCount: 1_000,
        outcome: "drafted",
        outputTokenCount: 200,
        questions: asksQuestions ? (envelope.questions ?? null) : null,
        reply: envelope.reply,
        spec: envelope.spec,
      } as SourcingChatAgentOutcome;
    },
  });
  return {
    chatAgent: async (_apiKey, onRound, onWire) => {
      onRound(5);
      return agent(onWire);
    },
    chatTools: async () => ({
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      preview: unavailableSourcingPeoplePreview,
      resolve: resolvePort,
    }),
    companyFactsClock: { now: () => new Date(), sleep: async () => undefined },
    companyFactsProvider: async () => ({
      enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
      searchByIds: async () => ({ creditsUsedMilli: 0, results: [] }),
    }),
    profileJudge: async () => {
      throw new Error("no judge in a chat recording");
    },
    runSearch: async () => {
      throw new Error("no run search in a chat recording");
    },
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
      crustApiKey: "synthetic-crust-key",
      openAiApiKey: "synthetic-openai-key",
    }),
    log: () => undefined,
    now: () => new Date("2026-10-02T00:00:00.000Z"),
    providers: providers(seen, behaviour),
    readFixture: () => fixture,
    readPrompt: async () => ({
      id: "00000000-0000-4000-8000-000000000301",
      model: "gpt-6-sol",
      outputSchema: {},
      promptTemplate: "Synthetic prompt template",
      reasoningEffort: "medium",
      templateHash: "d".repeat(64),
      version: 12,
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

const record = { commit, comparison: null, mode: "record" } as const;

describe("recordLive: recording the fixture", () => {
  it("replaces every live case with what the run did and keeps every adversarial case verbatim", async () => {
    const rig = harness();
    const outcome = await recordLive(record, rig.dependencies);
    assert.equal(outcome.outcome, "completed");
    if (outcome.outcome !== "completed") return;
    assert.equal(outcome.fixtureWritten, true);
    const written = rig.fixtureWrites[0]!;

    const resolve = written.cases.find((entry) => entry.id === "resolve_ramp")!;
    assert.deepEqual(resolve.recordedOutput, {
      assumptions: ["live assumption"],
      reply: "live reply",
      spec: rampSpec,
    });
    // The hand-authored rounds are gone; the live run's own are in.
    assert.deepEqual(resolve.recordedToolRounds, [
      {
        calls: [{ kind: "company", queries: ["Ramp"] }],
        exchange: 0,
        results: [
          {
            matches: [
              {
                companyId: 700_101,
                confidence: 0.95,
                domain: "ramp.com",
                name: "Ramp",
              },
            ],
            query: "Ramp",
          },
        ],
        tool: "resolve",
      },
    ]);

    // A case the model answered with a bundle and no tool keeps no rounds.
    const asks = written.cases.find((entry) => entry.id === "asks_questions")!;
    assert.equal(asks.recordedOutput.spec, null);
    assert.equal(asks.recordedOutput.questions?.length, 1);
    assert.equal("recordedToolRounds" in asks, false);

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

  it("records the run's provenance, and a duration and usage only for the cases it ran", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const { recording } = rig.fixtureWrites[0]!;
    assert.equal(recording.status, "recorded");
    assert.equal(recording.model, "gpt-6-sol");
    assert.equal(recording.reasoningEffort, "medium");
    assert.equal(recording.promptVersion, 12);
    assert.equal(recording.templateHash, "d".repeat(64));
    assert.equal(recording.commit, commit);
    assert.equal(recording.recordedAt, "2026-10-02T00:00:00.000Z");
    assert.deepEqual(
      recording.cases?.map((entry) => entry.id),
      ["resolve_ramp", "asks_questions"],
    );
    assert.deepEqual(recording.cases?.[0]?.usage, {
      inputTokens: 1_000,
      outputTokens: 200,
    });
  });

  it("sends the production request: schema version 5, the prompt row's model and its stored effort", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    assert.deepEqual(rig.seen.schemaVersions, [5, 5]);
    assert.deepEqual(rig.seen.models, ["gpt-6-sol", "gpt-6-sol"]);
    assert.deepEqual(rig.seen.efforts, ["medium", "medium"]);
    assert.deepEqual(rig.seen.messages, [
      "message for resolve_ramp",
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

  it("keeps the captured outputs beside the metadata in the scratch file, so a stopped run loses nothing", async () => {
    const rig = harness();
    await recordLive(record, rig.dependencies);
    const [scratchPath, contents] = [...rig.scratch.entries()][0]!;
    assert.match(scratchPath, /record-2026-10-02T00-00-00-000Z\.json$/u);
    const parsed = JSON.parse(contents) as {
      captured: { caseId: string }[];
      status: string;
    };
    assert.equal(parsed.status, "completed");
    assert.deepEqual(
      parsed.captured.map((entry) => entry.caseId),
      ["resolve_ramp", "asks_questions"],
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
          : message.includes("resolve_ramp")
            ? "resolve_ramp"
            : message,
      ),
      ["resolve_ramp", "asks_questions", "asks_questions"],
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
      message.includes("resolve_ramp") ? "unfinished_search" : "ok",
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
    assert.equal(unfinished?.caseId, "resolve_ramp");
    assert.match(
      unfinished?.webSearchCallStatuses?.at(-1) ?? "",
      /:search:searching$/u,
    );
    assert.equal(other?.webSearchCallStatuses, undefined);
    const noted = lines.filter((entry) =>
      entry.startsWith("Hosted search not completed"),
    );
    assert.equal(noted.length, 1);
    assert.match(
      noted[0]!,
      /^Hosted search not completed in resolve_ramp; the turn went on: webSearchCalls=.*:search:searching$/u,
    );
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
    assert.equal(failed?.failureReason, "spec_company_ungrounded");
    assert.equal(failed?.ungroundedCompanyIdCount, 3);
    assert.equal(failed?.failureIssues?.length, 10);
    assert.deepEqual(Object.keys(failed?.failureIssues?.[1] ?? {}).sort(), [
      "code",
      "path",
    ]);
    assert.equal(failed?.failureIssues?.[0]?.path, "(redacted)");
    assert.equal(failed?.failureIssues?.[1]?.path, "filters[1]");
    assert.doesNotMatch(
      contents,
      /Secret Person Name|Expected string|"10[123]"/u,
    );
    assert.doesNotMatch(contents, /\b10[123]\b/u);
    const line = lines.find((entry) => entry.startsWith("Failure detail:"));
    assert.equal(
      line,
      "Failure detail: reason=spec_company_ungrounded issues=(redacted):invalid_type,filters[1]:invalid_type,filters[2]:invalid_type,filters[3]:invalid_type,filters[4]:invalid_type,filters[5]:invalid_type,filters[6]:invalid_type,filters[7]:invalid_type,filters[8]:invalid_type,filters[9]:invalid_type ungroundedCompanyIds=3 webSearchCalls=none",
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
    assert.deepEqual(
      rig.seen.messages.map((message) =>
        message.includes("asks_questions")
          ? "asks_questions"
          : message.includes("resolve_ramp")
            ? "resolve_ramp"
            : message,
      ),
      ["resolve_ramp", "asks_questions", "asks_questions"],
    );
    const contents = [...rig.scratch.values()].at(-1)!;
    const parsed = JSON.parse(contents) as {
      results: { errorCategory: string | null }[];
      retried: {
        caseId: string;
        errorCategory: string;
        errorCode: string;
        failureIssues: unknown[];
        failureReason: string;
        ungroundedCompanyIdCount: number;
      }[];
    };
    assert.ok(parsed.results.every((entry) => entry.errorCategory === null));
    assert.equal(parsed.retried.length, 1);
    const [first] = parsed.retried;
    assert.equal(first?.caseId, "asks_questions");
    assert.equal(first?.errorCategory, "invalid_output");
    assert.equal(first?.errorCode, "sourcing_chat_output_invalid");
    assert.equal(first?.failureReason, "spec_company_ungrounded");
    assert.equal(first?.ungroundedCompanyIdCount, 3);
    assert.equal(first?.failureIssues.length, 10);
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
    // The first turn costs about US$0.004 and a failed turn with no usage is
    // charged the 0.52 worst case, so a retry would need 0.524 + 0.52 <= 1.0.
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

  it("does not retry an invalid answer when another turn could pass the USD cap", async () => {
    // A failed attempt reports no usage and is charged the 0.52 worst case.
    const rig = harness({ usdCapOverride: 1.0 }, (message) =>
      message.includes("asks_questions") ? "invalid" : "ok",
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
    assert.equal(outcome.scratchPath, out);
  });

  it("writes measurement only: no captured output, no message, no spec", async () => {
    const rig = harness();
    await recordLive(comparison, rig.dependencies);
    assert.deepEqual([...rig.scratch.keys()], [out]);
    const contents = rig.scratch.get(out)!;
    const parsed = JSON.parse(contents) as Record<string, unknown>;
    assert.equal("captured" in parsed, false);
    for (const content of [
      "live reply",
      "live assumption",
      "message for",
      "Ramp",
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
        ["resolve_ramp", true],
        ["asks_questions", true],
      ],
    );
    assert.equal(outcome.report.summary.passRate, 1);
  });

  it("keeps going past a failed turn: that failure is the finding", async () => {
    const rig = harness({}, (message) =>
      message.includes("resolve_ramp") ? "fail" : "ok",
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
      message.includes("resolve_ramp") ? "invalid" : "ok",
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
  it("drops a live case's old rounds outright when the model used no tool", () => {
    const fixture = baseFixture();
    const entry: RecordedCase = {
      caseId: "resolve_ramp",
      completion: undefined,
      errorCategory: null,
      output: { assumptions: [], reply: "no tools this time", spec: null },
      result: {
        caseId: "resolve_ramp",
        crustCreditsMilli: 0,
        durationMs: 0,
        errorCategory: null,
        expect: { kind: "legacy", tools: [] },
        observedKind: "questions",
        toolsUsed: [],
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          reported: true,
          webSearches: 0,
        },
      },
      rounds: [],
    };
    const written = recordedFixtureFrom(
      fixture,
      new Map([["resolve_ramp", entry]]),
      {
        commit,
        model: "gpt-6-sol",
        promptVersion: 12,
        reasoningEffort: "medium",
        recordedAt: "2026-10-02T00:00:00.000Z",
        templateHash: "d".repeat(64),
      },
    );
    const replaced = written.cases[0]!;
    assert.equal("recordedToolRounds" in replaced, false);
    assert.equal(replaced.recordedOutput.reply, "no tools this time");
    // A duration of zero is recorded as one millisecond: the fixture's schema
    // takes a positive integer and a real turn is never instant.
    assert.equal(written.recording.cases?.[0]?.durationMs, 1);
  });
});

describe("previewLines", () => {
  it("lists what a live run would record and what it keeps, and the approved caps, calling nothing", () => {
    const text = previewLines(baseFixture()).join("\n");
    assert.match(text, /PREVIEW -- no network or database call made/u);
    assert.match(text, /Cases a live run would record \(2\)/u);
    assert.match(text, /- resolve_ramp \[legacy; resolve\]/u);
    assert.match(text, /Kept verbatim, never re-recorded \(1\)/u);
    assert.match(text, /- hostile/u);
    assert.match(text, /200 Crust credits/u);
    assert.match(text, /refused and its turn goes on without it/u);
    assert.match(text, /--cases <id,id,...> --out/u);
    assert.match(text, /gpt-6-astra 90 USD/u);
    assert.match(text, /--model gpt-6-luna --effort medium --out/u);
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
      lines.includes("Retried once: asks_questions (spec_company_ungrounded)."),
    );
  });
});
