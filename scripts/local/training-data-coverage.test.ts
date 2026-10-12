import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  assertContentFree,
  joinDecisions,
  parseArguments,
  periodKey,
  readDecisionFacts,
  readLabelSamples,
  readLineageFacts,
  renderReport,
  runTrainingDataCoverageCli,
  summarizeCoverage,
  type CoverageOptions,
  type DecisionFact,
  type JoinedDecision,
  type LineageFact,
  type SampleFact,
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
    reviewActionId: id,
    ...overrides,
  };
}

function lineage(
  id: string,
  overrides: Partial<LineageFact> = {},
): LineageFact {
  return {
    hasClientDecision: false,
    hasReplyLabel: false,
    introduced: false,
    judged: false,
    postIntroStage: false,
    reviewActionId: id,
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
      },
      {
        action: "reject",
        consent_allowed: false,
        decided_at: "2026-10-07T10:00:00.000Z",
        has_approval_tags: true,
        has_context: false,
        has_corrections: true,
        review_action_id: "d2",
      },
    ],
  }));
  const facts = await readDecisionFacts(client, since);
  const sql = client.calls[0]!.sql;
  assert.match(sql, /private\.company_training_use_allowed_at\(/u);
  assert.match(sql, /app\.criterion_verdict_corrections/u);
  assert.match(sql, /kind = 'cpl_approval'/u);
  assert.match(sql, /action in \('approve', 'reject'\)/u);
  assert.deepEqual(client.calls[0]!.parameters, [since.toISOString()]);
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
  const output = renderReport(rows, {
    period: "week",
    since: weekOptions.since,
    totalDecisions: 1,
    unlinked: 0,
  }).join("\n");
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
  const empty = renderReport(summarizeCoverage([], [], [], weekOptions, now), {
    period: "week",
    since: weekOptions.since,
    totalDecisions: 0,
    unlinked: 0,
  }).join("\n");
  assert.match(empty, /No terminal decisions since 2026-10-05/u);
  assert.match(empty, /n\/a/u);
  const warned = renderReport([], {
    period: "week",
    since: weekOptions.since,
    totalDecisions: 3,
    unlinked: 2,
  }).join("\n");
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
