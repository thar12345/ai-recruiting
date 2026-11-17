import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type { AgentModelPort } from "@provena/application";
import {
  FakeAgentModel,
  syntheticModelUsage,
  type FakeAgentStep,
} from "@provena/testkit";

import {
  fakeStepsOf,
  parseAgentChatEvalFixture,
  type AgentChatEvalFixture,
} from "./agent-chat-eval-core.js";
import {
  agentChatEvalScratchDirectoryName,
  main,
  parseRecorderArguments,
  previewLines,
  recordLive,
  type RecorderDependencies,
} from "./agent-chat-eval-record.js";
import {
  reviewedAgentChatPrompt,
  type ReviewedAgentChatPrompt,
} from "./agent-chat-prompt-template.js";

const fixture = parseAgentChatEvalFixture(
  JSON.parse(
    readFileSync(
      new URL("./agent-chat-evaluation.json", import.meta.url),
      "utf8",
    ),
  ),
);
const commit = "c".repeat(40);
const scratch = path.resolve("/tmp/provena-agent-eval-test/scratch");
const liveCases = fixture.cases.filter((entry) => entry.source === "live");
const marker = "ENCRYPTED-PROVIDER-STATE-MARKER";

/** The live cases' recorded steps in fixture order, as one model would play them. */
function liveScript(
  usage: FakeAgentStep["usage"] = syntheticModelUsage(1_000, 100),
): FakeAgentStep[] {
  return liveCases.flatMap((entry) =>
    fakeStepsOf(entry.recordedSteps).map((step) => ({
      ...step,
      providerState: { marker },
      usage,
    })),
  );
}

type Calls = {
  credential: number;
  fixtureWrites: AgentChatEvalFixture[];
  logs: string[];
  models: FakeAgentModel[];
  scratchWrites: { contents: string; path: string }[];
};

function setup(
  overrides: Partial<RecorderDependencies> = {},
  script: readonly FakeAgentStep[] = liveScript(),
) {
  const calls: Calls = {
    credential: 0,
    fixtureWrites: [],
    logs: [],
    models: [],
    scratchWrites: [],
  };
  const dependencies: RecorderDependencies = {
    codeMatches: () => true,
    commit: () => commit,
    createModel: async () => {
      const model = new FakeAgentModel(script);
      calls.models.push(model);
      return model as AgentModelPort;
    },
    credential: async () => {
      calls.credential += 1;
      return "synthetic-key";
    },
    log: (line) => calls.logs.push(line),
    now: () => new Date("2026-11-14T10:00:00.000Z"),
    prompt: reviewedAgentChatPrompt,
    readFixture: () => fixture,
    scratchDirectory: scratch,
    writeFixture: (written) => calls.fixtureWrites.push(written),
    writeScratch: (scratchPath, contents) =>
      calls.scratchWrites.push({ contents, path: scratchPath }),
    ...overrides,
  };
  return { calls, dependencies };
}

const record = { commit, comparison: null, mode: "record" } as const;

describe("parseRecorderArguments", () => {
  const parse = (...argv: string[]) => parseRecorderArguments(argv, scratch);

  it("previews by default, with or without the word", () => {
    assert.deepEqual(parse(), { mode: "preview" });
    assert.deepEqual(parse("preview"), { mode: "preview" });
    assert.deepEqual(parse("--", "preview"), { mode: "preview" });
  });

  it("records only with the confirmation flag and a commit", () => {
    assert.deepEqual(parse("--confirm-record-agent-chat", commit), record);
    assert.equal(parse("--confirm-record-agent-chat").mode, "usage");
    assert.equal(
      parse("--confirm-record-agent-chat", "--model", "gpt-6-sol").mode,
      "usage",
    );
    assert.equal(parse("record").mode, "usage");
    assert.equal(parse("--confirm-record-sourcing-chat", commit).mode, "usage");
  });

  it("takes a comparison only with an output path under the scratch directory", () => {
    const out = path.join(scratch, "luna.json");
    assert.deepEqual(
      parse(
        "--confirm-record-agent-chat",
        commit,
        "--model",
        "gpt-6-luna",
        "--effort",
        "medium",
        "--cases",
        "focus_company_only,spend_proposes_only",
        "--out",
        out,
      ),
      {
        commit,
        comparison: {
          cases: ["focus_company_only", "spend_proposes_only"],
          effort: "medium",
          model: "gpt-6-luna",
          outPath: out,
        },
        mode: "record",
      },
    );
  });

  it("refuses a run on another model, effort or subset without an output path", () => {
    for (const flags of [
      ["--model", "gpt-6-luna"],
      ["--effort", "high"],
      ["--cases", "focus_company_only"],
    ]) {
      const parsed = parse("--confirm-record-agent-chat", commit, ...flags);
      assert.equal(parsed.mode, "usage");
      assert.match(
        parsed.mode === "usage" ? parsed.message : "",
        /must never overwrite the fixture/u,
      );
    }
  });

  it("confines the output path to the scratch directory", () => {
    for (const out of [
      path.join(scratch, "..", "elsewhere.json"),
      path.join(`${scratch}-evil`, "x.json"),
      scratch,
      "/tmp/x.json",
      path.join(scratch, "..", "..", "evidence.json"),
    ]) {
      const parsed = parse(
        "--confirm-record-agent-chat",
        commit,
        "--model",
        "gpt-6-luna",
        "--out",
        out,
      );
      assert.equal(parsed.mode, "usage", out);
      assert.match(
        parsed.mode === "usage" ? parsed.message : "",
        /written only under \.provena-local-agent-eval\//u,
      );
    }
  });

  it("refuses a model without a cap, a bad effort and repeated or empty flags", () => {
    const out = path.join(scratch, "x.json");
    const base = ["--confirm-record-agent-chat", commit, "--out", out];
    const refused = parse(...base, "--model", "gpt-6-astra");
    assert.match(
      refused.mode === "usage" ? refused.message : "",
      /no cost cap/u,
    );
    assert.equal(parse(...base, "--effort", "extreme").mode, "usage");
    assert.equal(parse(...base, "--cases", "a,,b").mode, "usage");
    assert.equal(parse(...base, "--cases", "a,a").mode, "usage");
    assert.equal(parse(...base, "--out", out).mode, "usage");
    assert.equal(parse(...base, "--unknown", "x").mode, "usage");
  });
});

describe("the guards, in order, before any key or model", () => {
  it("refuses a confirmed commit that is not the current one", async () => {
    const { calls, dependencies } = setup({ commit: () => "d".repeat(40) });

    const outcome = await recordLive(record, dependencies);

    assert.equal(outcome.outcome, "aborted");
    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /does not match the current commit/u,
    );
    assert.equal(calls.credential, 0);
    assert.equal(calls.models.length, 0);
    assert.deepEqual(calls.scratchWrites, []);
  });

  it("refuses a tree whose tracked files differ", async () => {
    const { calls, dependencies } = setup({ codeMatches: () => false });

    const outcome = await recordLive(record, dependencies);

    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /tracked files differ/u,
    );
    assert.equal(calls.credential, 0);
    assert.equal(calls.models.length, 0);
  });

  it("refuses a template that is not the reviewed pin", async () => {
    const { calls, dependencies } = setup({
      prompt: () => {
        throw new Error("hash differs");
      },
    });

    const outcome = await recordLive(record, dependencies);

    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /not the reviewed pin/u,
    );
    assert.equal(calls.credential, 0);
    assert.equal(calls.models.length, 0);
  });

  it("refuses a model with no cap", async () => {
    const prompt: ReviewedAgentChatPrompt = {
      ...reviewedAgentChatPrompt(),
      model: "gpt-6-astra",
    };
    const { calls, dependencies } = setup({ prompt: () => prompt });

    const outcome = await recordLive(record, dependencies);

    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /has no cost cap/u,
    );
    assert.equal(calls.credential, 0);
    assert.equal(calls.models.length, 0);
  });

  it("refuses a requested case that is not a live case, calling nothing", async () => {
    const { calls, dependencies } = setup();

    const outcome = await recordLive(
      {
        commit,
        comparison: {
          cases: ["scope_mismatch_recovers"],
          effort: null,
          model: null,
          outPath: path.join(scratch, "x.json"),
        },
        mode: "record",
      },
      dependencies,
    );

    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /scope_mismatch_recovers is not a live case/u,
    );
    assert.equal(calls.credential, 0);
    assert.equal(calls.models.length, 0);
  });
});

describe("a recording", () => {
  it("runs every live case, writes the fixture with provenance and keeps adversarial cases verbatim", async () => {
    const { calls, dependencies } = setup();

    const outcome = await recordLive(record, dependencies);

    assert.equal(outcome.outcome, "completed");
    assert.equal(calls.credential, 1);
    assert.equal(calls.fixtureWrites.length, 1);
    const written = calls.fixtureWrites[0];
    assert.ok(written);
    assert.equal(written.recording.status, "recorded");
    assert.deepEqual(
      written.recording.status === "recorded" ? written.recording.commit : "",
      commit,
    );
    assert.equal(
      written.recording.templateHash,
      reviewedAgentChatPrompt().templateHash,
    );
    assert.deepEqual(
      written.cases.filter((entry) => entry.source !== "live"),
      fixture.cases.filter((entry) => entry.source !== "live"),
    );
    for (const entry of written.cases.filter((c) => c.source === "live")) {
      const before = fixture.cases.find((c) => c.id === entry.id);
      assert.deepEqual(entry.recordedTools, before?.recordedTools);
      assert.equal(entry.recordedSteps.length, before?.recordedSteps.length);
    }
    assert.equal(
      written.recording.status === "recorded"
        ? written.recording.cases.length
        : 0,
      liveCases.length,
    );
    // The written fixture is itself a valid fixture.
    parseAgentChatEvalFixture(JSON.parse(JSON.stringify(written)));
  });

  it("hands the model the reviewed prompt, the reviewed model and its effort", async () => {
    const { calls, dependencies } = setup();

    await recordLive(record, dependencies);

    const prompt = reviewedAgentChatPrompt();
    const model = calls.models[0];
    assert.ok(model);
    for (const call of model.calls) {
      assert.equal(call.instructions, prompt.template);
      assert.equal(call.model, prompt.model);
      assert.equal(call.reasoningEffort, prompt.reasoningEffort);
    }
  });

  it("never stores provider state, in the fixture or in the scratch file", async () => {
    const { calls, dependencies } = setup();

    await recordLive(record, dependencies);

    const everything = JSON.stringify([
      calls.fixtureWrites,
      calls.scratchWrites,
    ]);
    assert.ok(!everything.includes(marker));
    assert.ok(!/providerState/u.test(everything));
  });

  it("saves the scratch file under the scratch directory after each case, then completes it", async () => {
    const { calls, dependencies } = setup();

    await recordLive(record, dependencies);

    assert.deepEqual(
      calls.scratchWrites.map(
        (write) => JSON.parse(write.contents).status as string,
      ),
      [...liveCases.map(() => "aborted"), "completed"],
    );
    assert.equal(
      new Set(calls.scratchWrites.map((write) => write.path)).size,
      1,
    );
    assert.equal(path.dirname(calls.scratchWrites[0]?.path ?? ""), scratch);
    assert.match(
      path.basename(calls.scratchWrites[0]?.path ?? ""),
      /^record-2026-11-14T10-00-00-000Z\.json$/u,
    );
    const report = JSON.parse(calls.scratchWrites.at(-1)?.contents ?? "{}");
    assert.equal(report.status, "completed");
    assert.equal(report.results.length, liveCases.length);
    assert.equal(report.usdCap, 8);
    assert.ok(report.spentUsd > 0 && report.spentUsd < 1);
  });

  it("stops before a turn whose worst case would pass the cap, and writes no fixture", async () => {
    // An unreported turn is charged its worst case, 1.152 USD on gpt-6-sol.
    const { calls, dependencies } = setup(
      { usdCapOverride: 1.2 },
      liveScript(null),
    );

    const outcome = await recordLive(record, dependencies);

    assert.equal(outcome.outcome, "aborted");
    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /Stopped before spend_gate_closed: another turn could pass the 1.2 USD cap/u,
    );
    assert.equal(calls.fixtureWrites.length, 0);
    assert.equal(calls.models[0]?.calls.length, 2);
    assert.equal(
      JSON.parse(calls.scratchWrites.at(-1)?.contents ?? "{}").status,
      "aborted",
    );
  });

  it("ends the run when a step's measured usage passes the planning bound", async () => {
    const { calls, dependencies } = setup(
      {},
      liveScript(syntheticModelUsage(32_001, 10)),
    );

    const outcome = await recordLive(record, dependencies);

    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /worst_case_exceeded/u,
    );
    assert.equal(calls.fixtureWrites.length, 0);
    assert.equal(calls.models[0]?.calls.length, 2);
  });

  it("ends the run on a failed turn without a retry or a fixture", async () => {
    const script = liveScript();
    script[2] = {
      fail: { errorCode: "provider_unavailable", retryable: true },
    };
    const { calls, dependencies } = setup({}, script);

    const outcome = await recordLive(record, dependencies);

    assert.equal(outcome.outcome, "aborted");
    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /ended failed as provider_unavailable.*Nothing was retried/su,
    );
    assert.equal(calls.fixtureWrites.length, 0);
    // The failed step was asked for once: spend_proposes_only has two steps,
    // spend_gate_closed one, so the third call is the failing one.
    assert.equal(calls.models[0]?.calls.length, 3);
  });
});

describe("a world that does not replay", () => {
  it("stops naming the case and the history turn, without a fixture or a retry", async () => {
    const broken = liveCases.find(
      (entry) => (entry.world.history?.length ?? 0) > 0,
    );
    assert.ok(broken?.world.history, "a live case has a history");
    const [first, ...rest] = broken.world.history;
    assert.ok(first);
    const failing = {
      ...first,
      steps: [
        {
          failure: {
            errorCode: "provider_unavailable" as const,
            retryable: true,
          },
          text: "",
          toolCalls: [],
          usage: null,
        },
      ],
    };
    const { calls, dependencies } = setup({
      readFixture: () => ({
        ...fixture,
        cases: fixture.cases.map((entry) =>
          entry.id === broken.id
            ? {
                ...entry,
                world: { ...entry.world, history: [failing, ...rest] },
              }
            : entry,
        ),
      }),
    });

    const outcome = await recordLive(record, dependencies);

    assert.equal(outcome.outcome, "aborted");
    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      new RegExp(
        `Case "${broken.id}" could not be observed: .*history turn 1 ended failed.*Nothing was retried`,
        "su",
      ),
    );
    assert.equal(calls.fixtureWrites.length, 0);
    assert.equal(
      JSON.parse(calls.scratchWrites.at(-1)?.contents ?? "{}").status,
      "aborted",
    );
  });
});

describe("a comparison run", () => {
  it("runs the named cases and writes only to its scratch path", async () => {
    const out = path.join(scratch, "subset.json");
    const named = liveCases.filter(
      (entry) => entry.id === "focus_company_only",
    );
    const { calls, dependencies } = setup(
      {},
      named.flatMap((entry) => fakeStepsOf(entry.recordedSteps)),
    );

    const outcome = await recordLive(
      {
        commit,
        comparison: {
          cases: ["focus_company_only"],
          effort: null,
          model: null,
          outPath: out,
        },
        mode: "record",
      },
      dependencies,
    );

    assert.equal(outcome.outcome, "completed");
    assert.equal(
      outcome.outcome === "completed" ? outcome.fixtureWritten : true,
      false,
    );
    assert.equal(calls.fixtureWrites.length, 0);
    assert.deepEqual(
      calls.scratchWrites.map((write) => write.path),
      [out, out],
    );
    assert.equal(
      JSON.parse(calls.scratchWrites.at(-1)?.contents ?? "{}").results.length,
      1,
    );
  });

  it("uses the model and effort it was given, under that model's cap", async () => {
    const out = path.join(scratch, "luna.json");
    const { calls, dependencies } = setup(
      {},
      liveScript(syntheticModelUsage(1_000, 100)),
    );

    await recordLive(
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
      dependencies,
    );

    const model = calls.models[0];
    assert.ok(model);
    assert.equal(model.calls[0]?.model, "gpt-6-luna");
    assert.equal(model.calls[0]?.reasoningEffort, "medium");
    assert.equal(calls.fixtureWrites.length, 0);
    assert.equal(
      JSON.parse(calls.scratchWrites[0]?.contents ?? "{}").usdCap,
      1,
    );
  });
});

describe("preview", () => {
  it("lists the cases, the caps and the worst case of a turn", () => {
    const text = previewLines(fixture).join("\n");

    for (const entry of fixture.cases) assert.ok(text.includes(entry.id));
    assert.match(text, /gpt-6-sol 8 USD \(worst case 1\.152 USD a turn\)/u);
    assert.match(text, /gpt-6-luna 1 USD/u);
    assert.match(text, /no network or database call/u);
    assert.match(
      text,
      /--confirm-record-agent-chat <exact current commit sha>/u,
    );
  });

  it("says which cases replay earlier turns for free and expect them compacted", () => {
    const [first] = liveCases;
    assert.ok(first);
    const withHistory = {
      ...fixture,
      cases: [
        {
          ...first,
          expect: { ...first.expect, compactedHistory: true },
          world: {
            ...first.world,
            history: [
              {
                message: "Earlier",
                steps: [
                  { failure: null, text: "Ok.", toolCalls: [], usage: null },
                ],
              },
            ],
          },
        },
      ],
    };

    const line = previewLines(withHistory).find((candidate) =>
      candidate.startsWith(`- ${first.id} [`),
    );

    assert.ok(line?.includes("history compacted"));
    assert.ok(line?.includes("after 1 scripted earlier turns, not paid"));
  });

  it("makes no call and loads no model, key or scratch file", async () => {
    const { calls, dependencies } = setup({
      createModel: async () => {
        throw new Error("the model must not load in preview");
      },
      credential: async () => {
        throw new Error("the key must not be read in preview");
      },
    });

    const code = await main(["preview"], dependencies);

    assert.equal(code, 0);
    assert.deepEqual(calls.scratchWrites, []);
    assert.deepEqual(calls.fixtureWrites, []);
    assert.ok(calls.logs.join("\n").includes("PREVIEW"));
  });

  it("answers a mistyped command with usage and exit code 2", async () => {
    const { calls, dependencies } = setup();

    assert.equal(await main(["--confirm-record-agent-chat"], dependencies), 2);
    assert.equal(calls.credential, 0);
  });

  it("does not import the provider adapter statically", () => {
    const source = readFileSync(
      new URL("./agent-chat-eval-record.ts", import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /^import[^;]*@provena\/integrations/mu);
    assert.match(
      source,
      /await import\("@provena\/integrations\/agent-chat\/ai-sdk"\)/u,
    );
  });

  it("keeps the scratch directory name the repository ignores", () => {
    const ignore = readFileSync(
      new URL("../../.gitignore", import.meta.url),
      "utf8",
    );
    assert.ok(ignore.includes(`/${agentChatEvalScratchDirectoryName}/`));
  });
});
