import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EvalRunCaseResult } from "./sourcing-chat-eval-core.js";
import {
  comparisonRows,
  formatComparisonMarkdown,
  main,
  parseEvalRunFile,
  type EvalRunFile,
} from "./sourcing-chat-eval-compare.js";

function turn(overrides: Partial<EvalRunCaseResult> = {}): EvalRunCaseResult {
  return {
    caseId: "case",
    crustCreditsMilli: 600,
    durationMs: 12_000,
    errorCategory: null,
    expect: { kind: "legacy", tools: ["resolve"] },
    observedKind: "legacy",
    toolsUsed: ["resolve"],
    usage: {
      inputTokens: 40_000,
      outputTokens: 4_000,
      reported: true,
      webSearches: 0,
    },
    ...overrides,
  };
}

function run(
  model: string,
  results: readonly EvalRunCaseResult[],
  status = "completed",
): EvalRunFile {
  return {
    commit: "a".repeat(40),
    model,
    promptVersion: 12,
    reasoningEffort: "medium",
    recordedAt: "2026-10-02T00:00:00.000Z",
    results,
    status,
    templateHash: "b".repeat(64),
  };
}

describe("parseEvalRunFile", () => {
  it("reads a run result and refuses anything else", () => {
    const valid = run("gpt-6-sol", [turn()]);
    assert.deepEqual(parseEvalRunFile(JSON.stringify(valid)), valid);
    assert.equal(parseEvalRunFile("not json"), null);
    assert.equal(parseEvalRunFile("[]"), null);
    assert.equal(
      parseEvalRunFile(JSON.stringify({ ...valid, model: 3 })),
      null,
    );
    assert.equal(
      parseEvalRunFile(JSON.stringify({ ...valid, results: [{ caseId: 1 }] })),
      null,
    );
  });
});

describe("comparison", () => {
  const sol = run("gpt-6-sol", [
    turn({ durationMs: 10_000 }),
    turn({ durationMs: 20_000 }),
    turn({ durationMs: 30_000, observedKind: "questions" }),
    turn({ durationMs: 40_000 }),
  ]);
  const luna = run("gpt-6-luna", [
    turn({ durationMs: 4_000 }),
    turn({
      durationMs: 5_000,
      errorCategory: "invalid_output",
      observedKind: "failed",
    }),
  ]);

  it("scores each run from its own turns at its own model's price", () => {
    const rows = comparisonRows([sol, luna]);
    assert.equal(rows[0]?.summary.passRate, 0.75);
    assert.equal(rows[1]?.summary.passRate, 0.5);
    // The same 40k-in, 4k-out turn: sol $0.12, luna $0.006.
    assert.equal(rows[0]?.summary.costPerTurnUsd?.toFixed(3), "0.120");
    assert.equal(rows[1]?.summary.costPerTurnUsd?.toFixed(3), "0.006");
  });

  it("recomputes the score from the stored turns rather than trusting a stored summary", () => {
    const tampered = {
      ...sol,
      summary: { passRate: 1 },
    } as unknown as EvalRunFile;
    assert.equal(comparisonRows([tampered])[0]?.summary.passRate, 0.75);
  });

  it("formats a Markdown table with one row per run, marking a run that stopped early", () => {
    const table = formatComparisonMarkdown(
      comparisonRows([sol, run("gpt-6-astra", [turn()], "aborted")]),
    );
    const lines = table.split("\n");
    assert.equal(lines.length, 4);
    assert.match(
      lines[2]!,
      /^\| gpt-6-sol at medium \| 4 \| 3\/4 \(75%\) \| 20\.0 s \| 40\.0 s \| \$0\.120 /u,
    );
    assert.match(lines[3]!, /gpt-6-astra at medium \(stopped early\)/u);
    assert.match(lines[0]!, /Pass rate/u);
  });

  it("prints n/a rather than a number it could not compute", () => {
    const table = formatComparisonMarkdown(
      comparisonRows([run("gpt-6-sol", [])]),
    );
    assert.match(table, /n\/a/u);
  });
});

describe("main", () => {
  it("prints the table and each run's provenance, and writes nothing", () => {
    const printed: string[] = [];
    const files = new Map([
      ["sol.json", JSON.stringify(run("gpt-6-sol", [turn()]))],
      ["luna.json", JSON.stringify(run("gpt-6-luna", [turn()]))],
    ]);
    const code = main(
      ["--", "sol.json", "luna.json"],
      (file) => files.get(file) ?? "",
      (line) => printed.push(line),
    );
    assert.equal(code, 0);
    const output = printed.join("\n");
    assert.match(output, /gpt-6-sol at medium/u);
    assert.match(output, /gpt-6-luna at medium/u);
    assert.match(
      output,
      /prompt v12, commit aaaaaaaaaaaa, template bbbbbbbbbbbb/u,
    );
  });

  it("refuses no files, an unreadable file and a file that is not a run result", (context) => {
    context.mock.method(console, "error", () => undefined);
    assert.equal(
      main([], () => ""),
      2,
    );
    assert.equal(
      main(["missing.json"], () => {
        throw new Error("ENOENT");
      }),
      1,
    );
    assert.equal(
      main(["other.json"], () => "{}"),
      1,
    );
  });
});
