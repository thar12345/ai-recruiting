import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EvalRunCaseResult } from "./sourcing-chat-eval-core.js";
import {
  comparisonRows,
  formatComparisonMarkdown,
  main,
  parseEvalRunFile,
  parseFixtureExpectations,
  rescoreRunFromFixture,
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

describe("rescoring a run against the fixture's current expectations", () => {
  const fixtureText = JSON.stringify({
    cases: [
      { expect: { kind: ["checklist", "questions"], tools: [] }, id: "asks" },
      { expect: { kind: "legacy", tools: ["resolve"] }, id: "names" },
    ],
  });
  // Stored expectations from when the run was made: `asks` wanted a bundle and
  // `names` did not need its tool.
  const stored = run("gpt-6-sol", [
    turn({
      caseId: "asks",
      expect: { kind: "questions", tools: [] },
      observedKind: "checklist",
      toolsUsed: [],
    }),
    turn({
      caseId: "names",
      expect: { kind: "legacy", tools: [] },
      observedKind: "legacy",
      toolsUsed: [],
    }),
  ]);

  it("reads each case's expect from a fixture, and nothing else", () => {
    const expectations = parseFixtureExpectations(fixtureText)!;
    assert.deepEqual(expectations.get("asks"), {
      kind: ["checklist", "questions"],
      tools: [],
    });
    assert.deepEqual(expectations.get("names"), {
      kind: "legacy",
      tools: ["resolve"],
    });
    assert.equal(parseFixtureExpectations("not json"), null);
    assert.equal(parseFixtureExpectations("{}"), null);
    // A case whose expect is not well-formed makes the whole fixture unusable
    // rather than silently unscored.
    for (const expect of [
      { kind: "maybe", tools: [] },
      { kind: [], tools: [] },
      { kind: ["checklist", "guess"], tools: [] },
      { kind: "legacy", tools: ["telepathy"] },
      { kind: "legacy" },
    ]) {
      assert.equal(
        parseFixtureExpectations(
          JSON.stringify({ cases: [{ expect, id: "x" }] }),
        ),
        null,
      );
    }
  });

  it("replaces every turn's stored expect and changes nothing else about it", () => {
    const rescored = rescoreRunFromFixture(
      stored,
      parseFixtureExpectations(fixtureText)!,
    ) as EvalRunFile;
    assert.deepEqual(
      rescored.results.map((result) => result.expect),
      [
        { kind: ["checklist", "questions"], tools: [] },
        { kind: "legacy", tools: ["resolve"] },
      ],
    );
    // Nothing but the expectation differs between a stored turn and its
    // rescored twin.
    assert.deepEqual(
      rescored.results.map((result) => ({ ...result, expect: null })),
      stored.results.map((result) => ({ ...result, expect: null })),
    );
    assert.equal(rescored.model, stored.model);
    // The stored run is not touched.
    assert.deepEqual(stored.results[0]?.expect, {
      kind: "questions",
      tools: [],
    });
  });

  it("names the turns whose case the fixture no longer has instead of guessing", () => {
    const outcome = rescoreRunFromFixture(
      run("gpt-6-sol", [turn({ caseId: "gone" }), turn({ caseId: "asks" })]),
      parseFixtureExpectations(fixtureText)!,
    );
    assert.deepEqual(outcome, { missing: ["gone"] });
  });

  it("scores by the fixture with the flag and by the stored expect without it", () => {
    const files = new Map([
      ["sol.json", JSON.stringify(stored)],
      ["sourcing-chat-evaluation.json", fixtureText],
    ]);
    const readFile = (file: string): string =>
      [...files].find(([name]) => file.endsWith(name))?.[1] ?? "";

    const without: string[] = [];
    assert.equal(
      main(["--", "sol.json"], readFile, (line) => without.push(line)),
      0,
    );
    // `asks` completed as a checklist but stored a bundle; `names` used no
    // tool but its stored expectation named none.
    assert.match(without.join("\n"), /\| 2 \| 1\/2 \(50%\) \|/u);
    assert.match(without.join("\n"), /\| 1 \| 0 \|\n/u);
    assert.match(without.join("\n"), /the expect each run stored/u);

    const withFlag: string[] = [];
    assert.equal(
      main(["--", "--rescore-from-fixture", "sol.json"], readFile, (line) =>
        withFlag.push(line),
      ),
      0,
    );
    // Now `asks` accepts a checklist, and `names` is judged by the fixture's
    // expect, which asks for `resolve`: the turn used none.
    assert.match(withFlag.join("\n"), /\| 2 \| 1\/2 \(50%\) \|/u);
    assert.match(withFlag.join("\n"), /\| 0 \| 1 \|\n/u);
    assert.match(withFlag.join("\n"), /fixture's current expect/u);
  });

  it("fails rather than scoring when the fixture cannot be read, is malformed or lacks a case", (context) => {
    context.mock.method(console, "error", () => undefined);
    const withRun = (fixture: () => string) => (file: string) =>
      file.endsWith("sourcing-chat-evaluation.json")
        ? fixture()
        : JSON.stringify(stored);
    assert.equal(
      main(
        ["--rescore-from-fixture", "sol.json"],
        withRun(() => {
          throw new Error("ENOENT");
        }),
      ),
      1,
    );
    assert.equal(
      main(
        ["--rescore-from-fixture", "sol.json"],
        withRun(() => "{}"),
      ),
      1,
    );
    assert.equal(
      main(
        ["--rescore-from-fixture", "sol.json"],
        withRun(() => JSON.stringify({ cases: [] })),
      ),
      1,
    );
  });
});
