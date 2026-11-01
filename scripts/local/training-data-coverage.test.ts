import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  assertContentFree,
  criterionStatus,
  evaluateCriteria,
  joinDecisions,
  parseArguments,
  periodKey,
  readDecisionFacts,
  readLabelSamples,
  readLineageFacts,
  readRootIncompleteCount,
  readSourceRunCounts,
  readSuccessCounts,
  renderCriteria,
  renderReport,
  renderSources,
  runTrainingDataCoverageCli,
  summarizeCoverage,
  summarizeSources,
  type CoverageOptions,
  type DecisionFact,
  type JoinedDecision,
  type LineageFact,
  type ReportMeta,
  type SampleFact,
  type SuccessCounts,
} from "./training-data-coverage.js";

const now = new Date("2026-10-14T12:00:00.000Z");

type Answer = (sql: string, parameters: readonly unknown[]) => unknown;

/** A `pg` client that answers `query` from a script and never connects. */
function fakeClient(answer: Answer): Client & {
  readonly calls: { parameters: readonly unknown[]; sql: string }[];
} {
  const calls: { parameters: readonly unknown[]; sql: string }[] = [];
  return {
    calls,
    connect: async () => undefined,
    end: async () => undefined,
    query: async (sql: string, parameters: readonly unknown[] = []) => {
      calls.push({ parameters, sql });
      return answer(sql, parameters);
    },
  } as unknown as Client & { calls: typeof calls };
}

function decision(
  id: string,
  decidedAt: string,
  overrides: Partial<DecisionFact> = {},
): DecisionFact {
  return {
    action: "reject",
    consentAllowed: false,
    decidedAt: new Date(decidedAt),
    hasApprovalTags: false,
    hasContext: false,
    hasCorrections: false,
    hasStructuredReason: false,
    reviewActionId: id,
    source: "crust_search",
    ...overrides,
  };
}

function lineage(
  id: string,
  overrides: Partial<LineageFact> = {},
): LineageFact {
  return {
    hasClientDecision: false,
    hasCompanyBrainVersion: true,
    hasJudgePromptVersion: false,
    hasReplyLabel: false,
    hasRoleBrainVersion: true,
    hasSnapshot: true,
    hasStrategyVersion: true,
    introduced: false,
    judged: false,
    postIntroStage: false,
    reviewActionId: id,
    ...overrides,
  };
}

function zeroCounts(overrides: Partial<SuccessCounts> = {}): SuccessCounts {
  return {
    companies: { active: 0, allowed: 0, denied: 0, missing: 0, unknown: 0 },
    introduced: { due: 0, insideWindow: 0, recorded: 0 },
    labelling: { due: 0, inTime: 0 },
    runs: { completed: 0, meeting: 0, short: 0, undrawn: 0 },
    submitted: {
      submitted: 0,
      withBoth: 0,
      withDecision: 0,
      withReplyLabel: 0,
    },
    ...overrides,
  };
}

function meta(overrides: Partial<ReportMeta> = {}): ReportMeta {
  return {
    asOf: now,
    criteria: evaluateCriteria([], [], zeroCounts()),
    period: "week",
    rootIncomplete: 0,
    since: new Date("2026-10-05T00:00:00.000Z"),
    sources: [],
    totalDecisions: 0,
    unlinked: 0,
    ...overrides,
  };
}

test("parses the period and the first day, and refuses anything else", () => {
  assert.deepEqual(parseArguments([], now), {
    period: "week",
    since: new Date("2026-07-16T00:00:00.000Z"),
  });
  assert.deepEqual(
    parseArguments(["--period=month", "--since=2026-09-01"], now),
    {
      period: "month",
      since: new Date("2026-09-01T00:00:00.000Z"),
    },
  );
  for (const bad of [
    ["--period=year"],
    ["--period"],
    ["--since=2026-02-30"],
    ["--since=yesterday"],
    ["--period=week", "--period=month"],
    ["--database=postgresql://elsewhere"],
    ["extra"],
  ]) {
    assert.deepEqual(parseArguments(bad, now), { usage: true }, bad.join(" "));
  }
});

test("buckets by UTC calendar week starting Monday and by calendar month", () => {
  assert.equal(
    periodKey(new Date("2026-10-11T23:59:59.999Z"), "week"),
    "2026-W41 (2026-10-05)",
  );
  assert.equal(
    periodKey(new Date("2026-10-12T00:00:00.000Z"), "week"),
    "2026-W42 (2026-10-12)",
  );
  assert.equal(
    periodKey(new Date("2027-01-01T08:00:00.000Z"), "week"),
    "2026-W53 (2026-12-28)",
  );
  assert.equal(
    periodKey(new Date("2026-09-30T23:59:59.999Z"), "month"),
    "2026-09",
  );
  assert.equal(
    periodKey(new Date("2026-10-01T00:00:00.000Z"), "month"),
    "2026-10",
  );
});

const weekOptions: CoverageOptions = {
  period: "week",
  since: new Date("2026-10-05T00:00:00.000Z"),
};

/** Six decisions over two weeks, with every flag set on a known subset. */
function fixture(): {
  decisions: DecisionFact[];
  joined: readonly JoinedDecision[];
  samples: SampleFact[];
} {
  const decisions = [
    decision("d1", "2026-10-06T10:00:00.000Z", {
      action: "approve",
      consentAllowed: true,
      hasApprovalTags: true,
      hasContext: true,
    }),
    decision("d2", "2026-10-07T10:00:00.000Z", {
      action: "approve",
      consentAllowed: true,
      hasContext: true,
    }),
    decision("d3", "2026-10-08T10:00:00.000Z", {
      hasContext: true,
      hasCorrections: true,
    }),
    decision("d4", "2026-10-09T10:00:00.000Z"),
    decision("d5", "2026-10-13T10:00:00.000Z", {
      consentAllowed: true,
      hasContext: true,
    }),
    decision("d6", "2026-10-14T10:00:00.000Z"),
  ];
  const lineages = new Map<string, LineageFact>([
    [
      "d1",
      lineage("d1", {
        hasClientDecision: true,
        introduced: true,
        judged: true,
        postIntroStage: true,
      }),
    ],
    [
      "d2",
      lineage("d2", { hasReplyLabel: true, introduced: true, judged: true }),
    ],
    ["d3", lineage("d3", { judged: true })],
    ["d4", lineage("d4")],
    ["d5", lineage("d5", { judged: true })],
  ]);
  const { joined } = joinDecisions(decisions, [...lineages.values()]);
  const samples: SampleFact[] = [
    {
      drawnAt: new Date("2026-10-06T00:00:00.000Z"),
      labelledAt: new Date("2026-10-13T00:00:00.000Z"),
    },
    { drawnAt: new Date("2026-10-07T00:00:00.000Z"), labelledAt: null },
    { drawnAt: new Date("2026-10-13T00:00:00.000Z"), labelledAt: null },
  ];
  return { decisions, joined, samples };
}

test("computes each percentage over its own denominator, period by period", () => {
  const { decisions, joined, samples } = fixture();
  const rows = summarizeCoverage(decisions, joined, samples, weekOptions, now);
  assert.deepEqual(
    rows.map((row) => row.period),
    ["2026-W41 (2026-10-05)", "2026-W42 (2026-10-12)"],
  );
  const [first, second] = rows;
  assert.deepEqual(first, {
    approvalTagsPercent: 50,
    approvals: 2,
    clientDecisionPercent: 25,
    consentPercent: 50,
    contextPercent: 75,
    correctionsPercent: 25,
    decisions: 4,
    drawnLabelledPercent: 50,
    introducedPercent: 50,
    judgedPercent: 75,
    period: "2026-W41 (2026-10-05)",
    postIntroStagePercent: 25,
    replyLabelPercent: 25,
    samplesDrawn: 2,
    samplesLabelled: 0,
  });
  assert.deepEqual(second, {
    approvalTagsPercent: null,
    approvals: 0,
    clientDecisionPercent: 0,
    consentPercent: 50,
    contextPercent: 50,
    correctionsPercent: 0,
    decisions: 2,
    drawnLabelledPercent: 0,
    introducedPercent: 0,
    judgedPercent: 100,
    period: "2026-W42 (2026-10-12)",
    postIntroStagePercent: 0,
    replyLabelPercent: 0,
    samplesDrawn: 1,
    samplesLabelled: 1,
  });
});

test("prints every period from the first day, empty ones as n/a, and orders them", () => {
  const rows = summarizeCoverage(
    [decision("d1", "2026-10-13T10:00:00.000Z", { hasContext: true })],
    [],
    [],
    { period: "week", since: new Date("2026-09-28T00:00:00.000Z") },
    now,
  );
  assert.deepEqual(
    rows.map((row) => [row.period, row.decisions, row.contextPercent]),
    [
      ["2026-W40 (2026-09-28)", 0, null],
      ["2026-W41 (2026-10-05)", 0, null],
      ["2026-W42 (2026-10-12)", 1, 100],
    ],
  );
  const empty = rows[0]!;
  assert.equal(empty.approvalTagsPercent, null);
  assert.equal(empty.drawnLabelledPercent, null);
  assert.equal(empty.judgedPercent, null);
  const months = summarizeCoverage(
    [],
    [],
    [],
    {
      period: "month",
      since: new Date("2026-08-15T00:00:00.000Z"),
    },
    now,
  );
  assert.deepEqual(
    months.map((row) => row.period),
    ["2026-08", "2026-09", "2026-10"],
  );
});

test("counts a decision without a lineage row as unlinked and changes nothing else", () => {
  const decisions = [
    decision("d1", "2026-10-06T10:00:00.000Z"),
    decision("d2", "2026-10-06T11:00:00.000Z"),
  ];
  const result = joinDecisions(decisions, [lineage("d1"), lineage("other")]);
  assert.equal(result.unlinked, 1);
  assert.deepEqual(
    result.joined.map((entry) => entry.reviewActionId),
    ["d1"],
  );
  const rows = summarizeCoverage(
    decisions,
    result.joined,
    [],
    weekOptions,
    now,
  );
  assert.equal(rows[0]!.decisions, 2);
  assert.equal(rows[0]!.judgedPercent, 0);
});

test("buckets samples by drawn_at and labelled_at separately", () => {
  const rows = summarizeCoverage(
    [],
    [],
    [
      {
        drawnAt: new Date("2026-10-05T00:00:00.000Z"),
        labelledAt: new Date("2026-10-13T00:00:00.000Z"),
      },
      {
        drawnAt: new Date("2026-09-01T00:00:00.000Z"),
        labelledAt: new Date("2026-10-06T00:00:00.000Z"),
      },
    ],
    weekOptions,
    now,
  );
  assert.deepEqual(
    rows.map((row) => [
      row.samplesDrawn,
      row.samplesLabelled,
      row.drawnLabelledPercent,
    ]),
    [
      [1, 1, 100],
      [0, 1, null],
    ],
  );
});

test("reads decision facts through the consent helper, corrections and approval tags", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const client = fakeClient(() => ({
    rows: [
      {
        action: "approve",
        consent_allowed: true,
        decided_at: new Date("2026-10-06T10:00:00.000Z"),
        has_approval_tags: true,
        has_context: true,
        has_corrections: false,
        review_action_id: "d1",
        source: "crust_search",
      },
      {
        action: "reject",
        consent_allowed: false,
        decided_at: "2026-10-07T10:00:00.000Z",
        has_approval_tags: true,
        has_context: false,
        has_corrections: true,
        review_action_id: "d2",
        source: "exa_search",
      },
    ],
  }));
  const facts = await readDecisionFacts(client, since);
  const sql = client.calls[0]!.sql;
  assert.match(sql, /private\.company_training_use_allowed_at\(/u);
  assert.match(sql, /app\.criterion_verdict_corrections/u);
  assert.match(sql, /kind = 'cpl_approval'/u);
  assert.match(sql, /action in \('approve', 'reject'\)/u);
  assert.match(
    sql,
    /join app\.sourcing_runs run on run\.id = result\.sourcing_run_id/u,
  );
  assert.match(sql, /run\.source::text as source/u);
  assert.deepEqual(client.calls[0]!.parameters, [since.toISOString()]);
  assert.deepEqual(
    facts.map((fact) => fact.source),
    ["crust_search", "exa_search"],
  );
  assert.equal(facts[0]!.hasApprovalTags, true);
  assert.equal(
    facts[1]!.hasApprovalTags,
    false,
    "only an Approval carries tags",
  );
  assert.equal(facts[1]!.decidedAt.toISOString(), "2026-10-07T10:00:00.000Z");
});

test("pages the lineage door per Company until a short page", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const row = (id: string) => ({
    has_client_decision: false,
    has_reply_label: true,
    introduced: false,
    judged: true,
    post_intro_stage: false,
    review_action_id: id,
  });
  const firstPage = Array.from({ length: 500 }, (_, index) => row(`a${index}`));
  const client = fakeClient((sql, parameters) => {
    if (sql.includes("from app.companies")) {
      return { rows: [{ id: "company-1" }, { id: "company-2" }] };
    }
    if (parameters[0] === "company-2") return { rows: [] };
    return {
      rows:
        parameters[2] === null ? firstPage : [row("b0"), row("b1"), row("b2")],
    };
  });
  const facts = await readLineageFacts(client, since);
  assert.equal(facts.length, 503);
  const doorCalls = client.calls.filter((call) =>
    call.sql.includes("private.load_candidate_decision_lineage"),
  );
  assert.deepEqual(
    doorCalls.map((call) => call.parameters),
    [
      ["company-1", since.toISOString(), null],
      ["company-1", since.toISOString(), "a499"],
      ["company-2", since.toISOString(), null],
    ],
  );
  assert.match(
    doorCalls[0]!.sql,
    /null::uuid, \$1::uuid, \$2::timestamptz, 500, \$3::uuid/u,
  );
});

test("reads calibration samples by drawn_at and labelled_at", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const client = fakeClient(() => ({
    rows: [
      { drawn_at: new Date("2026-10-06T00:00:00.000Z"), labelled_at: null },
      {
        drawn_at: "2026-10-07T00:00:00.000Z",
        labelled_at: "2026-10-08T00:00:00.000Z",
      },
    ],
  }));
  const samples = await readLabelSamples(client, since);
  assert.match(client.calls[0]!.sql, /app\.sourcing_label_samples/u);
  assert.match(client.calls[0]!.sql, /drawn_at >= .*or labelled_at >=/su);
  assert.equal(samples[0]!.labelledAt, null);
  assert.equal(
    samples[1]!.labelledAt?.toISOString(),
    "2026-10-08T00:00:00.000Z",
  );
});

test("prints counts and percentages only, never an identifier, address or text", () => {
  const uuid = "123e4567-e89b-42d3-a456-426614174000";
  const text = "Jane Doe <jane.doe@example.test> screamed about salary";
  const decisions = [
    decision(uuid, "2026-10-06T10:00:00.000Z", {
      action: "approve",
      hasApprovalTags: true,
    }),
  ];
  const { joined } = joinDecisions(decisions, [lineage(uuid)]);
  const rows = summarizeCoverage(decisions, joined, [], weekOptions, now);
  const output = renderReport(rows, meta({ totalDecisions: 1 })).join("\n");
  assert.doesNotMatch(output, /[0-9a-f]{8}-[0-9a-f]{4}-/iu);
  assert.doesNotMatch(output, /@/u);
  assert.doesNotMatch(output, /Jane|salary/u);
  assert.match(output, /2026-W41 \(2026-10-05\)/u);
  assert.throws(() => assertContentFree([`row ${uuid}`]));
  assert.throws(() => assertContentFree([text]));
  assert.doesNotThrow(() =>
    assertContentFree(["2026-W41 (2026-10-05)  4  75%"]),
  );
});

test("explains an empty stack and warns about unlinked decisions", () => {
  const empty = renderReport(
    summarizeCoverage([], [], [], weekOptions, now),
    meta({ totalDecisions: 0 }),
  ).join("\n");
  assert.match(empty, /No terminal decisions since 2026-10-05/u);
  assert.match(empty, /n\/a/u);
  const warned = renderReport(
    [],
    meta({ totalDecisions: 3, unlinked: 2 }),
  ).join("\n");
  assert.match(warned, /Warning: 2 decisions had no lineage row/u);
});

test("reads inside a read-only transaction and rolls back even when a read fails", async () => {
  const written: string[] = [];
  const ok = fakeClient((sql) => {
    if (sql.includes("from app.companies")) return { rows: [] };
    return { rows: [] };
  });
  const code = await runTrainingDataCoverageCli(["--since=2026-10-05"], {
    createClient: () => ok,
    now: () => now,
    write: (text) => written.push(text),
  });
  assert.equal(code, 0);
  assert.match(
    ok.calls[0]!.sql,
    /^begin isolation level repeatable read read only$/u,
  );
  assert.equal(ok.calls[3]!.sql, "set local role provena_migrator");
  assert.equal(ok.calls.at(-1)!.sql, "rollback");
  assert.equal(written.length, 1);
  assert.ok(
    ok.calls.every(
      (call) => !/\b(insert|update|delete|truncate)\b/iu.test(call.sql),
    ),
  );

  const failing = fakeClient((sql) => {
    if (sql.includes("review_actions")) throw new Error("read failed");
    return { rows: [] };
  });
  await assert.rejects(
    runTrainingDataCoverageCli([], {
      createClient: () => failing,
      now: () => now,
      write: () => undefined,
    }),
    /read failed/u,
  );
  assert.equal(failing.calls.at(-1)!.sql, "rollback");
});

test("returns the usage exit code before touching the database", async () => {
  let created = false;
  const code = await runTrainingDataCoverageCli(["--period=year"], {
    createClient: () => {
      created = true;
      return fakeClient(() => ({ rows: [] }));
    },
    now: () => now,
  });
  assert.equal(code, 2);
  assert.equal(created, false);
});

// ---------------------------------------------------------------------------
// Success criteria
// ---------------------------------------------------------------------------

function byId(criteria: ReturnType<typeof evaluateCriteria>, id: string) {
  const found = criteria.find((entry) => entry.id === id);
  assert.ok(found, `criterion ${id}`);
  return found;
}

test("marks a share met at its target, not met below it, and not measurable with no rows", () => {
  assert.equal(criterionStatus({ denominator: 4, numerator: 4 }, 100), "met");
  assert.equal(
    criterionStatus({ denominator: 4, numerator: 3 }, 100),
    "not met",
  );
  // 98 of 100 is not 99%, and 1 of 10 is exactly 10%.
  assert.equal(
    criterionStatus({ denominator: 100, numerator: 98 }, 99),
    "not met",
  );
  assert.equal(criterionStatus({ denominator: 10, numerator: 1 }, 10), "met");
  assert.equal(
    criterionStatus({ denominator: 0, numerator: 0 }, 100),
    "not measurable",
  );
  assert.equal(criterionStatus(null, 80), "not measurable");
});

test("criterion 1 needs the context and a chain that resolves, with the judge link only for judged rows", () => {
  const decisions = [
    decision("a", "2026-10-06T10:00:00.000Z", { hasContext: true }),
    decision("b", "2026-10-06T11:00:00.000Z", { hasContext: true }),
    decision("c", "2026-10-06T12:00:00.000Z", { hasContext: true }),
    decision("d", "2026-10-06T13:00:00.000Z", { hasContext: false }),
    decision("e", "2026-10-06T14:00:00.000Z", { hasContext: true }),
  ];
  const { joined } = joinDecisions(decisions, [
    lineage("a"),
    lineage("b", { hasJudgePromptVersion: true, judged: true }),
    lineage("c", { hasJudgePromptVersion: false, judged: true }),
    lineage("d"),
    // "e" has no lineage row: it cannot be shown to resolve.
  ]);
  const first = byId(evaluateCriteria(decisions, joined, zeroCounts()), "1");
  assert.deepEqual(first.measured, { denominator: 5, numerator: 2 });
  assert.equal(first.status, "not met");
  assert.deepEqual(
    first.lines.map((entry) => [
      entry.label,
      entry.numerator,
      entry.denominator,
    ]),
    [
      ["decision context stored", 4, 5],
      ["profile snapshot and strategy version resolve", 4, 5],
      ["Role Brain version of the strategy version", 4, 5],
      ["Company Brain version of the strategy version", 4, 5],
      ["judge run has a prompt version (judged decisions only)", 1, 2],
      ["context and complete chain together", 2, 5],
    ],
  );
  const broken = joinDecisions(
    [decision("a", "2026-10-06T10:00:00.000Z", { hasContext: true })],
    [lineage("a", { hasCompanyBrainVersion: false })],
  );
  assert.equal(
    byId(evaluateCriteria(broken.joined, broken.joined, zeroCounts()), "1")
      .status,
    "not met",
  );
});

test("criterion 2 reports approvals and rejections apart and together, and corrections over judged rows only", () => {
  const decisions = [
    decision("a", "2026-10-06T10:00:00.000Z", {
      action: "approve",
      hasStructuredReason: true,
    }),
    decision("b", "2026-10-06T11:00:00.000Z", { action: "approve" }),
    decision("c", "2026-10-06T12:00:00.000Z", { hasStructuredReason: true }),
    decision("d", "2026-10-06T13:00:00.000Z", {
      hasCorrections: true,
      hasStructuredReason: true,
    }),
    decision("e", "2026-10-06T14:00:00.000Z", {
      hasCorrections: true,
      hasStructuredReason: true,
    }),
  ];
  const { joined } = joinDecisions(decisions, [
    lineage("a", { judged: true }),
    lineage("b", { judged: true }),
    lineage("c"),
    lineage("d", { judged: true }),
    lineage("e"),
  ]);
  const criteria = evaluateCriteria(decisions, joined, zeroCounts());
  const reasons = byId(criteria, "2a");
  assert.deepEqual(
    reasons.lines.map((entry) => [entry.numerator, entry.denominator]),
    [
      [1, 2],
      [3, 3],
      [4, 5],
    ],
  );
  assert.equal(reasons.status, "not met");
  const corrections = byId(criteria, "2b");
  // d is the only correction on a judged row; e is not judged, so it is out.
  assert.deepEqual(corrections.measured, { denominator: 3, numerator: 1 });
  assert.equal(corrections.status, "met");
  assert.deepEqual(corrections.lines[1], {
    denominator: null,
    label: "decisions with no judge run (excluded)",
    numerator: 2,
  });
});

test("criteria 3 to 6 come from the counted rows and print their targets", () => {
  const criteria = evaluateCriteria(
    [],
    [],
    zeroCounts({
      companies: { active: 4, allowed: 2, denied: 1, missing: 1, unknown: 0 },
      introduced: { due: 10, insideWindow: 3, recorded: 8 },
      labelling: { due: 6, inTime: 2 },
      runs: { completed: 5, meeting: 3, short: 1, undrawn: 1 },
      submitted: {
        submitted: 200,
        withBoth: 197,
        withDecision: 199,
        withReplyLabel: 198,
      },
    }),
  );
  assert.deepEqual(
    criteria.map((entry) => [entry.id, entry.target, entry.status]),
    [
      ["1", "100%", "not measurable"],
      ["2a", "100%", "not measurable"],
      ["2b", ">=10%", "not measurable"],
      ["3", "100%", "not met"],
      ["4a", ">=99%", "not met"],
      ["4b", ">=80%", "met"],
      ["5a", "100%", "not met"],
      ["5b", ">=50%", "not met"],
      ["6", "0 hits, reproducible checksum", "not measurable"],
    ],
  );
  assert.deepEqual(byId(criteria, "3").measured, {
    denominator: 4,
    numerator: 3,
  });
  assert.deepEqual(byId(criteria, "5a").measured, {
    denominator: 4,
    numerator: 3,
  });
  assert.match(byId(criteria, "6").note ?? "", /Export not built/u);
  const output = renderCriteria(criteria, now, weekOptions.since).join("\n");
  assert.match(output, /\[not met\] 3\. Active companies/u);
  assert.match(output, /target >=80%; measured 8 \/ 10 \(80%\)/u);
  assert.match(output, /still inside their 60-day window \(excluded\): 3/u);
  assert.match(output, /\[not measurable\] 6\./u);
  assert.doesNotThrow(() => assertContentFree(output.split("\n")));
});

test("reads each criterion's counts with the definitions in its SQL", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const asOf = new Date("2026-10-14T12:00:00.000Z");
  const client = fakeClient((sql) => {
    if (sql.includes("from app.companies")) {
      return {
        rows: [
          {
            active: "4",
            allowed: "2",
            denied: "1",
            missing: "1",
            unknown: "0",
          },
        ],
      };
    }
    if (sql.includes("submission_decisions")) {
      return {
        rows: [
          {
            submitted: "9",
            with_both: "7",
            with_decision: "8",
            with_label: "7",
          },
        ],
      };
    }
    if (sql.includes("with introduced")) {
      return { rows: [{ due: "5", inside_window: "2", recorded: "4" }] };
    }
    if (sql.includes("app.sourcing_runs")) {
      return {
        rows: [{ completed: "4", meeting: "2", short: "1", undrawn: "1" }],
      };
    }
    return { rows: [{ due: "6", in_time: "3" }] };
  });
  const counts = await readSuccessCounts(client, since, asOf);
  assert.deepEqual(counts, {
    companies: { active: 4, allowed: 2, denied: 1, missing: 1, unknown: 0 },
    introduced: { due: 5, insideWindow: 2, recorded: 4 },
    labelling: { due: 6, inTime: 3 },
    runs: { completed: 4, meeting: 2, short: 1, undrawn: 1 },
    submitted: {
      submitted: 9,
      withBoth: 7,
      withDecision: 8,
      withReplyLabel: 7,
    },
  });
  const sql = (needle: string) =>
    client.calls.find((call) => call.sql.includes(needle))!;
  assert.match(sql("from app.companies").sql, /status = 'active'/u);
  assert.match(sql("from app.companies").sql, /archived_at is null/u);
  assert.match(sql("from app.companies").sql, /current_data_use_policy_id/u);
  assert.match(
    sql("submission_decisions").sql,
    /to_state::text = 'submitted'/u,
  );
  assert.match(sql("submission_decisions").sql, /current_label/u);
  const introduced = sql("with introduced");
  assert.match(introduced.sql, /to_state::text = any \(\$3::text\[\]\)/u);
  assert.deepEqual(introduced.parameters[2], [
    "scheduled",
    "interviewing",
    "offer",
    "hired",
    "offer_declined",
    "rejected_by_client",
  ]);
  assert.equal(introduced.parameters[3], 60);
  const runs = sql("app.sourcing_runs");
  assert.match(runs.sql, /sample_kind = 'hidden_random'/u);
  assert.match(runs.sql, /retain_until > \$2::timestamptz/u);
  assert.match(runs.sql, /label_samples_drawn_at/u);
  assert.equal(runs.parameters[2], 5);
  const labelling = sql("as in_time");
  assert.match(labelling.sql, /labelled_at <= sample\.drawn_at/u);
  assert.equal(labelling.parameters[2], 14);
});

test("reads the structured reasons and the judge link in the decision and lineage queries", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const decisionClient = fakeClient(() => ({
    rows: [
      {
        action: "reject",
        consent_allowed: false,
        decided_at: new Date("2026-10-06T10:00:00.000Z"),
        has_approval_tags: false,
        has_context: true,
        has_corrections: false,
        has_structured_reason: true,
        review_action_id: "d1",
        source: "exa_search",
      },
    ],
  }));
  const facts = await readDecisionFacts(decisionClient, since);
  assert.equal(facts[0]!.hasStructuredReason, true);
  assert.match(decisionClient.calls[0]!.sql, /kind = 'cpl_rejection'/u);
  assert.match(
    decisionClient.calls[0]!.sql,
    /btrim\(coalesce\(rejection\.reason_code/u,
  );
  const lineageClient = fakeClient((sql) =>
    sql.includes("from app.companies")
      ? { rows: [{ id: "company-1" }] }
      : {
          rows: [
            {
              has_client_decision: false,
              has_company_brain_version: true,
              has_judge_prompt_version: false,
              has_reply_label: false,
              has_role_brain_version: true,
              has_snapshot: true,
              has_strategy_version: true,
              introduced: false,
              judged: true,
              post_intro_stage: false,
              review_action_id: "d1",
            },
          ],
        },
  );
  const lineageFacts = await readLineageFacts(lineageClient, since);
  assert.equal(lineageFacts[0]!.judged, true);
  const doorSql = lineageClient.calls[1]!.sql;
  assert.match(doorSql, /judge_ai_run_id is not null as judged/u);
  assert.match(doorSql, /strategy_role_brain_version_id is not null/u);
  assert.match(doorSql, /strategy_company_brain_version_id is not null/u);
  assert.match(
    doorSql,
    /post_intro_state in \(\s*'scheduled', 'interviewing', 'offer'/u,
  );
});

// ---------------------------------------------------------------------------
// Per-source coverage and root completeness
// ---------------------------------------------------------------------------

test("reads completed runs and their retained hidden samples per source with criterion 5a's rules", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const asOf = new Date("2026-10-14T12:00:00.000Z");
  const client = fakeClient(() => ({
    rows: [
      {
        completed: "2",
        hidden_samples: "9",
        meeting: "1",
        short: "1",
        source: "crust_search",
        undrawn: "0",
      },
      {
        completed: "1",
        hidden_samples: "3",
        meeting: "0",
        short: "1",
        source: "exa_search",
        undrawn: "0",
      },
    ],
  }));
  const counts = await readSourceRunCounts(client, since, asOf);
  assert.deepEqual(counts, [
    {
      completed: 2,
      hiddenSamples: 9,
      meeting: 1,
      short: 1,
      source: "crust_search",
      undrawn: 0,
    },
    {
      completed: 1,
      hiddenSamples: 3,
      meeting: 0,
      short: 1,
      source: "exa_search",
      undrawn: 0,
    },
  ]);
  const { sql, parameters } = client.calls[0]!;
  assert.match(sql, /group by run\.source/u);
  assert.match(sql, /sample_kind = 'hidden_random'/u);
  assert.match(sql, /retain_until > \$2::timestamptz/u);
  assert.deepEqual(parameters, [since.toISOString(), asOf.toISOString(), 5]);
  assert.deepEqual(
    await readSourceRunCounts(
      fakeClient(() => ({ rows: [] })),
      since,
      asOf,
    ),
    [],
  );
});

test("counts terminal decisions with a broken chain, reading the left joins", async () => {
  const since = new Date("2026-10-05T00:00:00.000Z");
  const client = fakeClient(() => ({ rows: [{ incomplete: "3" }] }));
  assert.equal(await readRootIncompleteCount(client, since), 3);
  const { sql, parameters } = client.calls[0]!;
  for (const needle of [
    "left join app.sourcing_run_results result",
    "left join app.roles role_row",
    "left join app.sourcing_runs run",
    "left join app.strategy_versions strategy_version",
    "left join app.candidacies candidacy",
    "result.id is null",
  ]) {
    assert.ok(sql.includes(needle), needle);
  }
  assert.deepEqual(parameters, [since.toISOString()]);
  assert.equal(
    await readRootIncompleteCount(
      fakeClient(() => ({ rows: [] })),
      since,
    ),
    0,
  );
});

test("summarises decisions, judged corrections and hidden samples by run source", () => {
  const decisions = [
    decision("c1", "2026-10-06T10:00:00.000Z", { action: "approve" }),
    decision("c2", "2026-10-06T11:00:00.000Z", {
      action: "reject",
      hasCorrections: true,
    }),
    decision("e1", "2026-10-07T10:00:00.000Z", {
      action: "approve",
      hasCorrections: true,
      source: "exa_search",
    }),
  ];
  const joined: JoinedDecision[] = decisions.map((entry) => ({
    ...entry,
    lineage: lineage(entry.reviewActionId, {
      judged: entry.reviewActionId !== "c1",
    }),
  }));
  const sources = summarizeSources(decisions, joined, [
    {
      completed: 1,
      hiddenSamples: 7,
      meeting: 1,
      short: 0,
      source: "exa_search",
      undrawn: 0,
    },
    {
      completed: 1,
      hiddenSamples: 0,
      meeting: 0,
      short: 0,
      source: "candidate_csv",
      undrawn: 1,
    },
  ]);
  assert.deepEqual(
    sources.map((entry) => [
      entry.source,
      entry.decisions,
      entry.approvals,
      entry.judgedDecisions,
      entry.correctedJudgedDecisions,
      entry.hiddenSamples,
    ]),
    [
      ["candidate_csv", 0, 0, 0, 0, 0],
      ["crust_search", 2, 1, 1, 1, 0],
      ["exa_search", 1, 1, 1, 1, 7],
    ],
  );
});

test("prints one block per source and the root completeness line, content free", () => {
  const sources = summarizeSources(
    [decision("e1", "2026-10-07T10:00:00.000Z", { source: "exa_search" })],
    [],
    [
      {
        completed: 1,
        hiddenSamples: 6,
        meeting: 1,
        short: 0,
        source: "exa_search",
        undrawn: 0,
      },
      {
        completed: 1,
        hiddenSamples: 5,
        meeting: 1,
        short: 0,
        source: "crust_search",
        undrawn: 0,
      },
    ],
  );
  const lines = renderSources(sources, 0);
  assert.equal(lines.filter((entry) => entry.startsWith("Source ")).length, 2);
  assert.ok(lines.includes("Source crust_search"));
  assert.ok(lines.includes("Source exa_search"));
  assert.deepEqual(
    lines.filter((entry) => entry.includes("hidden samples retained")),
    ["  hidden samples retained: 5", "  hidden samples retained: 6"],
  );
  assert.ok(
    lines.some((entry) => entry.startsWith("Root completeness: 0 terminal")),
  );
  assert.doesNotThrow(() => assertContentFree(lines));
  assert.match(
    renderSources([], 2).join("\n"),
    /No run sources in this window[\s\S]*Root completeness: 2 terminal decisions[\s\S]*dry run stops/u,
  );
  const report = renderReport(
    summarizeCoverage(
      [],
      [],
      [],
      { period: "week", since: new Date("2026-10-05T00:00:00.000Z") },
      now,
    ),
    meta({ rootIncomplete: 0, sources }),
  );
  assert.ok(report.includes("Source exa_search"));
});
