import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type {
  AutonomousSourcingMoveReadOutcome,
  AutonomousSourcingMoveReaderPort,
  AutonomousSourcingMoveReadRequest,
} from "@provena/application";

import {
  parseMoveReadEvalFixture,
  type MoveReadEvalFixture,
} from "./judge-eval-core.js";
import { moveReadEvalPrompt } from "./judge-eval-prompts.js";
import {
  main,
  parseRecorderArguments,
  previewLines,
  recordLive,
  type RecorderDependencies,
} from "./move-read-eval-record.js";

const fixture = parseMoveReadEvalFixture(
  JSON.parse(
    readFileSync(
      new URL("./move-read-evaluation.json", import.meta.url),
      "utf8",
    ),
  ) as unknown,
);
const commit = "c".repeat(40);
const scratch = path.resolve("/tmp/provena-judge-eval-test/move-scratch");
const liveCases = fixture.cases.filter((entry) => entry.source === "live");

function answer(
  output: unknown,
  inputTokens = 500,
): AutonomousSourcingMoveReadOutcome {
  return {
    inputTokenCount: inputTokens,
    outcome: "succeeded",
    output,
    outputTokenCount: 50,
    usage: null,
  };
}

const liveScript = (inputTokens?: number) =>
  liveCases.flatMap((entry) =>
    entry.recordedOutputs.map((output) => answer(output, inputTokens)),
  );

type Calls = {
  adapterCalls: AutonomousSourcingMoveReadRequest[];
  credential: number;
  fixtureWrites: MoveReadEvalFixture[];
  created: number;
  logs: string[];
  scratchWrites: { contents: string; path: string }[];
};

function setup(
  overrides: Partial<RecorderDependencies> = {},
  script: readonly AutonomousSourcingMoveReadOutcome[] = liveScript(),
) {
  const calls: Calls = {
    adapterCalls: [],
    created: 0,
    credential: 0,
    fixtureWrites: [],
    logs: [],
    scratchWrites: [],
  };
  const queue = [...script];
  const adapter: AutonomousSourcingMoveReaderPort = {
    read: async (request) => {
      calls.adapterCalls.push(request);
      const next = queue.shift();
      assert.ok(next, "the adapter was called more often than scripted");
      return next;
    },
  };
  const dependencies: RecorderDependencies = {
    codeMatches: () => true,
    commit: () => commit,
    createReader: async () => {
      calls.created += 1;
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
      return () => (tick += 50);
    })(),
    prompt: moveReadEvalPrompt,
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
  it("previews by default and records only with its own confirmation flag", () => {
    assert.deepEqual(parse(), { mode: "preview" });
    assert.deepEqual(parse("--confirm-record-move-read", commit), record);
    assert.equal(parse("--confirm-record-fit-judge", commit).mode, "usage");
    assert.equal(parse("--confirm-record-move-read").mode, "usage");
    assert.equal(
      parse("--confirm-record-move-read", commit, "--model", "gpt-6-luna").mode,
      "usage",
    );
    assert.equal(
      parse(
        "--confirm-record-move-read",
        commit,
        "--model",
        "gpt-6-luna",
        "--out",
        "/tmp/x.json",
      ).mode,
      "usage",
    );
  });
});

describe("the preview", () => {
  it("lists every case and the cap, and calls nothing", async () => {
    const lines = previewLines(fixture).join("\n");
    for (const entry of fixture.cases)
      assert.ok(lines.includes(entry.id), entry.id);
    assert.match(lines, /Cap: 2 USD a run/u);
    assert.match(lines, /decided by code, never sent to a model/u);
    const { calls, dependencies } = setup();
    assert.equal(await main([], dependencies), 0);
    assert.equal(calls.credential, 0);
    assert.equal(calls.created, 0);
    assert.deepEqual(calls.fixtureWrites, []);
    assert.deepEqual(calls.scratchWrites, []);
  });
});

describe("recordLive", () => {
  it("refuses a wrong commit or a dirty tree before reading the key", async () => {
    for (const overrides of [
      { commit: () => "d".repeat(40) },
      { codeMatches: () => false },
    ]) {
      const { calls, dependencies } = setup(overrides);
      assert.equal((await recordLive(record, dependencies)).outcome, "aborted");
      assert.equal(calls.credential, 0);
    }
  });

  it("runs each live case with something to read five times, never the ones code decides", async () => {
    const { calls, dependencies } = setup();
    const outcome = await recordLive(record, dependencies);
    assert.equal(outcome.outcome, "completed");
    const scored = liveCases.filter(
      (entry) => entry.expect.status === "scored",
    );
    assert.equal(calls.adapterCalls.length, scored.length * 5);
    const written = calls.fixtureWrites[0]!;
    assert.equal(written.recording.status, "recorded");
    for (const entry of written.cases.filter(
      (candidate) =>
        candidate.source === "live" && candidate.expect.status === "scored",
    )) {
      assert.equal(entry.recordedOutputs.length, 5);
    }
    for (const entry of written.cases.filter(
      (candidate) => candidate.expect.status === "not_enough_data",
    )) {
      assert.deepEqual(entry.recordedOutputs, []);
    }
    for (const [index, entry] of written.cases.entries()) {
      if (entry.source !== "live")
        assert.deepEqual(entry, fixture.cases[index]);
    }
    assert.doesNotThrow(() =>
      parseMoveReadEvalFixture(JSON.parse(JSON.stringify(written))),
    );
  });

  it("stops before a call whose worst case could pass the cap and writes no fixture", async () => {
    // 100,000 input tokens cost 0.2 USD each against a 2 USD cap, and a call's worst case is 0.056.
    const { calls, dependencies } = setup({}, liveScript(100_000));
    const outcome = await recordLive(record, dependencies);
    assert.equal(outcome.outcome, "aborted");
    assert.ok(calls.adapterCalls.length <= 10);
    assert.deepEqual(calls.fixtureWrites, []);
    assert.match(calls.scratchWrites.at(-1)!.contents, /"status": "aborted"/u);
  });

  it("stops on a provider failure that survives its one retry", async () => {
    const failure: AutonomousSourcingMoveReadOutcome = {
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    };
    const { calls, dependencies } = setup({}, [
      failure,
      failure,
      ...liveScript(),
    ]);
    assert.equal((await recordLive(record, dependencies)).outcome, "aborted");
    assert.equal(calls.adapterCalls.length, 2);
    assert.deepEqual(calls.fixtureWrites, []);
  });

  it("never touches the fixture in a comparison", async () => {
    const out = path.join(scratch, "luna.json");
    const { calls, dependencies } = setup();
    const outcome = await recordLive(
      {
        commit,
        comparison: {
          cases: null,
          effort: "low",
          model: "gpt-6-luna",
          outPath: out,
        },
        mode: "record",
      },
      dependencies,
    );
    assert.equal(outcome.outcome, "completed");
    assert.deepEqual(calls.fixtureWrites, []);
    assert.ok(
      calls.adapterCalls.every((request) => request.model === "gpt-6-luna"),
    );
    assert.ok(calls.scratchWrites.every((write) => write.path === out));
  });
});
