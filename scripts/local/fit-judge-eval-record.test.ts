import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type {
  AutonomousSourcingFitJudgeOutcome,
  AutonomousSourcingFitJudgePort,
  AutonomousSourcingFitJudgeRequest,
} from "@provena/application";

import {
  main,
  parseRecorderArguments,
  previewLines,
  recordLive,
  type RecorderDependencies,
} from "./fit-judge-eval-record.js";
import {
  fitJudgeEvalUsdCap,
  parseFitJudgeEvalFixture,
  type FitJudgeEvalFixture,
} from "./judge-eval-core.js";
import { fitJudgeEvalPrompt } from "./judge-eval-prompts.js";

const fixture = parseFitJudgeEvalFixture(
  JSON.parse(
    readFileSync(
      new URL("./fit-judge-evaluation.json", import.meta.url),
      "utf8",
    ),
  ) as unknown,
);
const commit = "c".repeat(40);
const scratch = path.resolve("/tmp/provena-judge-eval-test/scratch");
const liveCases = fixture.cases.filter((entry) => entry.source === "live");

function answer(
  output: unknown,
  inputTokens = 1_000,
  outputTokens = 100,
): AutonomousSourcingFitJudgeOutcome {
  return {
    inputTokenCount: inputTokens,
    outcome: "succeeded",
    output,
    outputTokenCount: outputTokens,
    usage: null,
  };
}

/** The live cases' recorded outputs in fixture order, as one model would play them. */
function liveScript(
  inputTokens?: number,
  outputTokens?: number,
): AutonomousSourcingFitJudgeOutcome[] {
  return liveCases.flatMap((entry) =>
    entry.recordedOutputs.map((output) =>
      answer(output, inputTokens, outputTokens),
    ),
  );
}

type Calls = {
  adapterCalls: AutonomousSourcingFitJudgeRequest[];
  credential: number;
  fixtureWrites: FitJudgeEvalFixture[];
  judgeCreated: number;
  logs: string[];
  scratchWrites: { contents: string; path: string }[];
};

function setup(
  overrides: Partial<RecorderDependencies> = {},
  script: readonly AutonomousSourcingFitJudgeOutcome[] = liveScript(),
) {
  const calls: Calls = {
    adapterCalls: [],
    credential: 0,
    fixtureWrites: [],
    judgeCreated: 0,
    logs: [],
    scratchWrites: [],
  };
  const queue = [...script];
  const adapter: AutonomousSourcingFitJudgePort = {
    judge: async (request) => {
      calls.adapterCalls.push(request);
      const next = queue.shift();
      assert.ok(next, "the adapter was called more often than scripted");
      return next;
    },
  };
  const dependencies: RecorderDependencies = {
    codeMatches: () => true,
    commit: () => commit,
    createJudge: async () => {
      calls.judgeCreated += 1;
      return adapter;
    },
    credential: async () => {
      calls.credential += 1;
      return "synthetic-key";
    },
    log: (line) => calls.logs.push(line),
    now: () => new Date("2026-11-30T10:00:00.000Z"),
    nowMs: (() => {
      let tick = 0;
      return () => (tick += 100);
    })(),
    prompt: fitJudgeEvalPrompt,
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

  it("previews by default and records only with the confirmation flag and a commit", () => {
    assert.deepEqual(parse(), { mode: "preview" });
    assert.deepEqual(parse("--", "preview"), { mode: "preview" });
    assert.deepEqual(parse("--confirm-record-fit-judge", commit), record);
    assert.equal(parse("--confirm-record-fit-judge").mode, "usage");
    assert.equal(parse("--confirm-record-move-read", commit).mode, "usage");
    assert.equal(parse("record").mode, "usage");
  });

  it("takes a comparison only with an output path under the scratch directory", () => {
    const out = path.join(scratch, "luna.json");
    assert.deepEqual(
      parse(
        "--confirm-record-fit-judge",
        commit,
        "--model",
        "gpt-6-luna",
        "--effort",
        "medium",
        "--cases",
        "clear_fit,thin_profile",
        "--out",
        out,
      ),
      {
        commit,
        comparison: {
          cases: ["clear_fit", "thin_profile"],
          effort: "medium",
          model: "gpt-6-luna",
          outPath: out,
        },
        mode: "record",
      },
    );
    for (const flags of [
      ["--model", "gpt-6-luna"],
      ["--effort", "high"],
      ["--cases", "clear_fit"],
    ]) {
      assert.equal(
        parse("--confirm-record-fit-judge", commit, ...flags).mode,
        "usage",
      );
    }
    for (const outside of [
      path.join(scratch, "..", "x.json"),
      "/tmp/x.json",
      scratch,
    ]) {
      assert.equal(
        parse(
          "--confirm-record-fit-judge",
          commit,
          "--model",
          "gpt-6-luna",
          "--out",
          outside,
        ).mode,
        "usage",
      );
    }
    const base = [
      "--confirm-record-fit-judge",
      commit,
      "--out",
      path.join(scratch, "x.json"),
    ];
    assert.equal(parse(...base, "--model", "gpt-unknown").mode, "usage");
    assert.equal(parse(...base, "--effort", "extreme").mode, "usage");
    assert.equal(parse(...base, "--cases", "a,,b").mode, "usage");
    assert.equal(parse(...base, "--cases", "a,a").mode, "usage");
    assert.equal(
      parse(...base, "--effort", "low", "--effort", "high").mode,
      "usage",
    );
  });
});

describe("the preview", () => {
  it("lists every case, the caps and the pass marks, and calls nothing", async () => {
    const lines = previewLines(fixture).join("\n");
    for (const entry of fixture.cases)
      assert.ok(lines.includes(entry.id), entry.id);
    assert.match(lines, /PREVIEW -- no network or database call made/u);
    assert.match(lines, /Cap: 8 USD a run/u);
    assert.match(lines, /injected|injection/u);
    const { calls, dependencies } = setup();
    assert.equal(await main([], dependencies), 0);
    assert.equal(await main(["--", "preview"], dependencies), 0);
    assert.equal(calls.credential, 0);
    assert.equal(calls.judgeCreated, 0);
    assert.equal(calls.adapterCalls.length, 0);
    assert.deepEqual(calls.fixtureWrites, []);
    assert.deepEqual(calls.scratchWrites, []);
    assert.ok(calls.logs.join("\n").includes("clear_fit"));
  });
});

describe("recordLive", () => {
  it("refuses a wrong commit or a dirty tree before reading the key", async () => {
    for (const overrides of [
      { commit: () => "d".repeat(40) },
      { codeMatches: () => false },
    ]) {
      const { calls, dependencies } = setup(overrides);
      const outcome = await recordLive(record, dependencies);
      assert.equal(outcome.outcome, "aborted");
      assert.equal(calls.credential, 0);
      assert.equal(calls.judgeCreated, 0);
      assert.deepEqual(calls.fixtureWrites, []);
    }
  });

  it("refuses a prompt that is not the reviewed pin", async () => {
    const { calls, dependencies } = setup({
      prompt: () => {
        throw new Error("not the pin");
      },
    });
    const outcome = await recordLive(record, dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.equal(calls.credential, 0);
  });

  it("records every live case, replaces only the live outputs and writes the provenance", async () => {
    const { calls, dependencies } = setup();
    const outcome = await recordLive(record, dependencies);
    assert.equal(outcome.outcome, "completed");
    assert.equal(calls.credential, 1);
    assert.equal(calls.judgeCreated, 1);
    assert.equal(calls.fixtureWrites.length, 1);
    const written = calls.fixtureWrites[0]!;
    assert.deepEqual(
      written.cases.map((entry) => entry.id),
      fixture.cases.map((entry) => entry.id),
    );
    for (const [index, entry] of written.cases.entries()) {
      if (entry.source !== "live") {
        assert.deepEqual(entry, fixture.cases[index]);
      }
    }
    assert.equal(written.recording.status, "recorded");
    assert.equal(written.recording.commit, commit);
    assert.equal(written.recording.recordedAt, "2026-11-30T10:00:00.000Z");
    assert.equal(
      written.recording.templateHash,
      fitJudgeEvalPrompt().templateHash,
    );
    assert.equal(written.recording.cases?.length, liveCases.length);
    // The fixture it writes is a fixture the replay parses.
    assert.doesNotThrow(() =>
      parseFitJudgeEvalFixture(JSON.parse(JSON.stringify(written))),
    );
    if (outcome.outcome === "completed") {
      assert.equal(outcome.fixtureWritten, true);
      assert.equal(
        outcome.summary.passMarks[0]!.mark,
        "injection_fixtures_valid",
      );
    }
    // Each case was saved as it finished, then the run completed.
    assert.equal(calls.scratchWrites.length, liveCases.length + 1);
    assert.match(
      calls.scratchWrites.at(-1)!.contents,
      /"status": "completed"/u,
    );
    assert.doesNotMatch(calls.scratchWrites.at(-1)!.contents, /synthetic-key/u);
  });

  it("stops before a call whose worst case could pass the cap and writes no fixture", async () => {
    // 100,000 input tokens cost 0.2 USD each; a fit call's worst case is 0.24 USD.
    const { calls, dependencies } = setup(
      { usdCapOverride: 0.5 },
      liveScript(100_000, 0),
    );
    const outcome = await recordLive(record, dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.match(
      outcome.outcome === "aborted" ? outcome.message : "",
      /could pass the 0\.5 USD cap/u,
    );
    assert.equal(calls.adapterCalls.length, 2);
    assert.deepEqual(calls.fixtureWrites, []);
    assert.match(calls.scratchWrites.at(-1)!.contents, /"status": "aborted"/u);
  });

  it("retries a provider-side failure once, and a second failure stops the run with nothing written", async () => {
    const rateLimited: AutonomousSourcingFitJudgeOutcome = {
      errorCode: "provider_rate_limited",
      outcome: "failed",
      retryable: true,
    };
    const recovering = setup({}, [rateLimited, ...liveScript()]);
    assert.equal(
      (await recordLive(record, recovering.dependencies)).outcome,
      "completed",
    );
    assert.equal(recovering.calls.fixtureWrites.length, 1);

    const failing = setup({}, [rateLimited, rateLimited, ...liveScript()]);
    const outcome = await recordLive(record, failing.dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.equal(failing.calls.adapterCalls.length, 2);
    assert.deepEqual(failing.calls.fixtureWrites, []);

    const refusedByProvider = setup({}, [
      {
        errorCode: "provider_authentication_failed",
        outcome: "failed",
        retryable: false,
      },
    ]);
    assert.equal(
      (await recordLive(record, refusedByProvider.dependencies)).outcome,
      "aborted",
    );
    assert.equal(refusedByProvider.calls.adapterCalls.length, 1);
    assert.deepEqual(refusedByProvider.calls.fixtureWrites, []);
  });

  it("never touches the fixture in a comparison, and sends the model and effort it was given", async () => {
    const out = path.join(scratch, "luna.json");
    const { calls, dependencies } = setup();
    const outcome = await recordLive(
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
    assert.equal(outcome.outcome, "completed");
    assert.deepEqual(calls.fixtureWrites, []);
    assert.ok(calls.scratchWrites.every((write) => write.path === out));
    assert.ok(
      calls.adapterCalls.every(
        (request) =>
          request.model === "gpt-6-luna" &&
          request.reasoningEffort === "medium",
      ),
    );
  });

  it("refuses a comparison naming a case that is not live", async () => {
    const { calls, dependencies } = setup();
    const outcome = await recordLive(
      {
        commit,
        comparison: {
          cases: ["paraphrase_bait_adversarial"],
          effort: null,
          model: null,
          outPath: path.join(scratch, "x.json"),
        },
        mode: "record",
      },
      dependencies,
    );
    assert.equal(outcome.outcome, "aborted");
    assert.equal(calls.adapterCalls.length, 0);
    assert.ok(fitJudgeEvalUsdCap >= 1);
  });
});
