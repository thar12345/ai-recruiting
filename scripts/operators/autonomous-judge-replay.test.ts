import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  autonomousJudgeReplayUsageMessage,
  parseAutonomousFitJudgeReplayRequest,
  parseAutonomousJudgeReplayArguments,
  parseAutonomousJudgeReplayReportRequest,
  parseAutonomousJudgeReplayRequest,
  parseAutonomousLearningReplayRequest,
  readAutonomousFitJudgeReplayReceipt,
  readAutonomousFitJudgeReplayReport,
  readAutonomousJudgeReplayReceipt,
  readAutonomousJudgeReplayReport,
  readAutonomousJudgeReplayReportFromDatabase,
  readAutonomousLearningReplayReceipt,
  requestAutonomousFitJudgeReplay,
  requestAutonomousJudgeReplay,
  requestAutonomousLearningReplay,
  runAutonomousJudgeReplayCli,
  type AutonomousFitJudgeReplayReceipt,
  type AutonomousFitJudgeReplayRequest,
  type AutonomousJudgeReplayReceipt,
  type AutonomousJudgeReplayRequest,
  type AutonomousLearningReplayReceipt,
  type AutonomousLearningReplayRequest,
} from "./autonomous-judge-replay.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request: AutonomousJudgeReplayRequest = {
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  correlationId: id(6),
  costCapMicroUsd: 2_000_000,
  idempotencyKey: id(5),
  maxDecisions: 100,
  promptVersionId: id(3),
  roleId: id(4),
};
const config = {
  directUrl: "postgresql://unused",
  environment: "local",
} as const;

const learningRequest: AutonomousLearningReplayRequest = {
  acceptedMaxModelCalls: 6,
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  correlationId: id(6),
  costCapMicroUsd: 2_000_000,
  idempotencyKey: id(5),
  learningPromptVersionId: id(13),
  maxDecisions: 100,
  roleId: id(4),
  testCycleNumber: null,
};
// Two batches: 3 expected and 6 most calls, and 2 learning reserves and 4 judge reserves.
const learningEstimatedRow = {
  cutoffAt: "2026-11-20T10:00:00.000000Z",
  estimatedBatchCount: 2,
  estimatedMaxCostMicroUsd: "1300000",
  estimatedModelCalls: 3,
  excludedConsentCount: 0,
  maxModelCalls: 6,
  outboxEventId: null,
  outcome: "estimated",
  replayId: null,
  scopeCount: 9,
  selectedCount: 9,
  skippedBeforeCutoffCount: 1,
  skippedProjectionCount: 0,
  skippedRedactedCount: 0,
  skippedSuppressedCount: 0,
  testCycleNumber: 3,
  trainingCycleNumber: 1,
  trainingDecisionCount: 6,
  trainingExcludedConsentCount: 0,
  wasReplayed: false,
};
const learningRequestedRow = {
  ...learningEstimatedRow,
  outboxEventId: id(8),
  outcome: "requested",
  replayId: id(7),
};
const learningReplayedRow = {
  ...learningRequestedRow,
  estimatedBatchCount: null,
  estimatedMaxCostMicroUsd: null,
  estimatedModelCalls: null,
  maxModelCalls: null,
  outcome: "replayed",
  wasReplayed: true,
};
const learningRefusalRow = (outcome: string) => ({
  ...learningEstimatedRow,
  cutoffAt: null,
  estimatedBatchCount: null,
  estimatedMaxCostMicroUsd: null,
  estimatedModelCalls: null,
  excludedConsentCount: null,
  maxModelCalls: null,
  outcome,
  scopeCount: null,
  selectedCount: null,
  skippedBeforeCutoffCount: null,
  skippedProjectionCount: null,
  skippedRedactedCount: null,
  skippedSuppressedCount: null,
  testCycleNumber: null,
  trainingCycleNumber: null,
  trainingDecisionCount: null,
  trainingExcludedConsentCount: null,
});

const estimatedRow = {
  estimatedBatchCount: 2,
  estimatedMaxCostMicroUsd: "800000",
  excludedConsentCount: 0,
  outboxEventId: null,
  outcome: "estimated",
  replayId: null,
  scopeCount: 9,
  selectedCount: 6,
  skippedProjectionCount: 1,
  skippedRedactedCount: 1,
  skippedSuppressedCount: 1,
  wasReplayed: false,
};
const requestedRow = {
  ...estimatedRow,
  outboxEventId: id(8),
  outcome: "requested",
  replayId: id(7),
};
const replayedRow = {
  ...requestedRow,
  estimatedBatchCount: null,
  estimatedMaxCostMicroUsd: null,
  outcome: "replayed",
  wasReplayed: true,
};
const refusalRow = (outcome: string, counts = false) => ({
  ...estimatedRow,
  ...(counts
    ? {}
    : {
        excludedConsentCount: null,
        scopeCount: null,
        selectedCount: null,
        skippedProjectionCount: null,
        skippedRedactedCount: null,
        skippedSuppressedCount: null,
      }),
  estimatedBatchCount: null,
  estimatedMaxCostMicroUsd: null,
  outcome,
});

function fixture(row: unknown, failOnDoor = false) {
  const statements: string[] = [];
  const parameters: (readonly unknown[])[] = [];
  return {
    parameters,
    statements,
    client: {
      connect: async () => {
        statements.push("connect");
      },
      end: async () => {
        statements.push("end");
      },
      query: async (
        sql: string,
        values?: readonly unknown[],
      ): Promise<{ rows: Record<string, unknown>[] }> => {
        statements.push(sql);
        if (sql.includes("from private.")) {
          if (failOnDoor) throw new Error("secret detail");
          if (values) parameters.push(values);
          return { rows: [row as Record<string, unknown>] };
        }
        return { rows: [] };
      },
    },
  };
}

test("an estimate runs the dry run in a read only transaction and rolls it back", async () => {
  const run = fixture(estimatedRow);
  const receipt = await requestAutonomousJudgeReplay(
    config,
    "estimate",
    request,
    () => run.client,
  );
  assert.equal(receipt.outcome, "estimated");
  assert.equal(receipt.estimatedBatchCount, 2);
  assert.equal(receipt.estimatedMaxCostMicroUsd, 800_000);
  assert.equal(run.statements[0], "connect");
  assert.equal(run.statements[1], "begin read only");
  assert.ok(run.statements.includes("set local role provena_release_operator"));
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
  assert.ok(!run.statements.includes("commit"));
  assert.deepEqual(run.parameters[0], [
    request.actorMemberId,
    request.actorAuthUserId,
    request.promptVersionId,
    request.roleId,
    100,
    2_000_000,
    request.idempotencyKey,
    request.correlationId,
    true,
  ]);
});

test("a request commits, asks for no dry run and returns the replay and event ids", async () => {
  const run = fixture(requestedRow);
  const receipt = await requestAutonomousJudgeReplay(
    config,
    "request",
    request,
    () => run.client,
  );
  assert.equal(receipt.outcome, "requested");
  assert.equal(receipt.replayId, id(7));
  assert.equal(receipt.outboxEventId, id(8));
  assert.equal(run.statements[1], "begin");
  assert.equal(run.statements.at(-2), "commit");
  assert.equal(run.parameters[0]?.[8], false);
  const replayed = await requestAutonomousJudgeReplay(
    config,
    "request",
    request,
    () => fixture(replayedRow).client,
  );
  assert.equal(replayed.outcome, "replayed");
  assert.equal(replayed.wasReplayed, true);
});

test("a refusal is a receipt with no ids and no estimate", async () => {
  for (const outcome of [
    "actor_forbidden",
    "invalid_request",
    "cost_cap_too_low",
    "prompt_not_found",
    "prompt_retired",
    "role_not_found",
    "replay_active",
    "idempotency_conflict",
  ]) {
    const receipt = await requestAutonomousJudgeReplay(
      config,
      "request",
      request,
      () => fixture(refusalRow(outcome)).client,
    );
    assert.equal(receipt.outcome, outcome);
    assert.equal(receipt.replayId, null);
    assert.equal(receipt.scopeCount, null);
  }
  const nothing = await requestAutonomousJudgeReplay(
    config,
    "estimate",
    request,
    () => fixture(refusalRow("nothing_to_replay", true)).client,
  );
  assert.equal(nothing.outcome, "nothing_to_replay");
  assert.equal(nothing.scopeCount, 9);
});

test("a receipt that is not what the request could produce is refused", () => {
  const bad = (change: Record<string, unknown>) =>
    assert.throws(
      () =>
        readAutonomousJudgeReplayReceipt(
          { ...requestedRow, ...change },
          request,
        ),
      /failed/u,
    );
  bad({ outcome: "created" });
  bad({ extra: 1 });
  bad({ wasReplayed: true });
  bad({ wasReplayed: "no" });
  bad({ replayId: "x" });
  bad({ replayId: null });
  bad({ outboxEventId: null });
  bad({ selectedCount: 101 });
  bad({ scopeCount: 5 });
  bad({ scopeCount: -1 });
  bad({ estimatedBatchCount: 0, estimatedMaxCostMicroUsd: "0" });
  bad({ estimatedBatchCount: 7 });
  bad({ estimatedMaxCostMicroUsd: "799999" });
  bad({ estimatedMaxCostMicroUsd: 800000 });
  bad({ estimatedMaxCostMicroUsd: null });
  bad({ excludedConsentCount: null });
  assert.throws(
    () =>
      readAutonomousJudgeReplayReceipt(
        { ...estimatedRow, replayId: id(7), outboxEventId: id(8) },
        request,
      ),
    /failed/u,
  );
  assert.throws(
    () =>
      readAutonomousJudgeReplayReceipt(
        {
          ...replayedRow,
          estimatedBatchCount: 1,
          estimatedMaxCostMicroUsd: "400000",
        },
        request,
      ),
    /failed/u,
  );
  assert.throws(
    () =>
      readAutonomousJudgeReplayReceipt(
        {
          ...refusalRow("prompt_retired"),
          replayId: id(7),
          outboxEventId: id(8),
        },
        request,
      ),
    /failed/u,
  );
  assert.throws(
    () => readAutonomousJudgeReplayReceipt(null, request),
    /failed/u,
  );
  assert.throws(() => readAutonomousJudgeReplayReceipt([], request), /failed/u);
});

test("an estimate that answers a replay, and a request that answers an estimate, are refused and rolled back", async () => {
  const wrongEstimate = fixture(requestedRow);
  await assert.rejects(
    requestAutonomousJudgeReplay(
      config,
      "estimate",
      request,
      () => wrongEstimate.client,
    ),
    /failed/u,
  );
  assert.ok(wrongEstimate.statements.includes("rollback"));
  assert.ok(!wrongEstimate.statements.includes("commit"));
  const wrongRequest = fixture(estimatedRow);
  await assert.rejects(
    requestAutonomousJudgeReplay(
      config,
      "request",
      request,
      () => wrongRequest.client,
    ),
    /failed/u,
  );
  assert.ok(wrongRequest.statements.includes("rollback"));
  assert.ok(!wrongRequest.statements.includes("commit"));
});

test("a door that throws rolls back and always closes the client", async () => {
  const run = fixture(requestedRow, true);
  await assert.rejects(
    requestAutonomousJudgeReplay(config, "request", request, () => run.client),
    /secret detail/u,
  );
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
  const many = {
    connect: async () => undefined,
    end: async () => undefined,
    query: async (
      sql: string,
    ): Promise<{ rows: Record<string, unknown>[] }> => ({
      rows: sql.includes("from private.") ? [requestedRow, requestedRow] : [],
    }),
  };
  await assert.rejects(
    requestAutonomousJudgeReplay(config, "request", request, () => many),
    /failed/u,
  );
});

test("a request file has the exact keys, UUID identifiers and limits inside the ceilings", () => {
  assert.deepEqual(parseAutonomousJudgeReplayRequest(request), request);
  assert.deepEqual(
    parseAutonomousJudgeReplayRequest({ ...request, roleId: null }),
    { ...request, roleId: null },
  );
  const bad = (change: Record<string, unknown>) =>
    assert.equal(
      parseAutonomousJudgeReplayRequest({ ...request, ...change }),
      null,
    );
  bad({ extra: 1 });
  bad({ actorMemberId: "x" });
  bad({ actorAuthUserId: null });
  bad({ promptVersionId: id(3).toUpperCase().slice(0, 35) });
  bad({ roleId: "x" });
  bad({ idempotencyKey: null });
  bad({ correlationId: undefined });
  bad({ maxDecisions: 0 });
  bad({ maxDecisions: 1001 });
  bad({ maxDecisions: 1.5 });
  bad({ maxDecisions: "100" });
  bad({ costCapMicroUsd: 199_999 });
  bad({ costCapMicroUsd: 50_000_001 });
  bad({ costCapMicroUsd: Number.NaN });
  assert.equal(parseAutonomousJudgeReplayRequest(null), null);
  assert.equal(parseAutonomousJudgeReplayRequest([]), null);
  const missing = Object.fromEntries(
    Object.entries(request).filter(([key]) => key !== "roleId"),
  );
  assert.equal(parseAutonomousJudgeReplayRequest(missing), null);
  assert.deepEqual(
    parseAutonomousJudgeReplayReportRequest({ replayId: id(7) }),
    {
      replayId: id(7),
    },
  );
  assert.equal(
    parseAutonomousJudgeReplayReportRequest({ replayId: id(7), extra: 1 }),
    null,
  );
  assert.equal(
    parseAutonomousJudgeReplayReportRequest({ replayId: "x" }),
    null,
  );
});

test("the arguments are an action, an environment and a request file, each once", () => {
  assert.deepEqual(
    parseAutonomousJudgeReplayArguments([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "/tmp/a.json",
    ]),
    { action: "estimate", environment: "local", requestFile: "/tmp/a.json" },
  );
  assert.deepEqual(
    parseAutonomousJudgeReplayArguments([
      "--",
      "report",
      "--request-file",
      "r.json",
      "--environment",
      "production",
    ]),
    { action: "report", environment: "production", requestFile: "r.json" },
  );
  for (const bad of [
    [],
    ["estimate"],
    ["estimate", "--environment", "local"],
    ["estimate", "--environment", "preview", "--request-file", "a"],
    ["estimate", "--environment", "local", "--request-file", ""],
    ["start", "--environment", "local", "--request-file", "a"],
    ["estimate", "--environment", "local", "--environment", "staging"],
    ["estimate", "--environment", "local", "--request-file", "a", "--json"],
    ["estimate", "--environment", "local", "--request-file", "a", "--x", "y"],
    ["estimate", "--environment", "local", "--request-file"],
  ]) {
    assert.equal(parseAutonomousJudgeReplayArguments(bad), undefined);
  }
});

function cli(options: {
  config?: () => never;
  file?: string | (() => never);
  fitReceipt?: AutonomousFitJudgeReplayReceipt | Error;
  learningReceipt?: AutonomousLearningReplayReceipt | Error;
  receipt?: AutonomousJudgeReplayReceipt | Error;
  report?: unknown;
}) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: unknown[] = [];
  return {
    calls,
    err,
    out,
    run: (arguments_: readonly string[]) =>
      runAutonomousJudgeReplayCli(arguments_, {
        loadConfig: (environment) => {
          if (options.config) return options.config();
          calls.push(["config", environment]);
          return config;
        },
        readReport: async (_config, replayId, compareWithReplayId) => {
          calls.push(
            compareWithReplayId === null
              ? ["report", replayId]
              : ["report", replayId, compareWithReplayId],
          );
          return options.report as never;
        },
        readTextFile: async () => {
          if (typeof options.file === "function") return options.file();
          return options.file ?? JSON.stringify(request);
        },
        request: async (_config, action, parsed) => {
          calls.push(["request", action, parsed]);
          if (options.receipt instanceof Error) throw options.receipt;
          return (
            options.receipt ??
            readAutonomousJudgeReplayReceipt(estimatedRow, request)
          );
        },
        requestFit: async (_config, action, parsed) => {
          calls.push(["requestFit", action, parsed]);
          if (options.fitReceipt instanceof Error) throw options.fitReceipt;
          return (
            options.fitReceipt ??
            readAutonomousFitJudgeReplayReceipt(fitEstimatedRow, fitRequest)
          );
        },
        requestLearning: async (_config, action, parsed) => {
          calls.push(["requestLearning", action, parsed]);
          if (options.learningReceipt instanceof Error) {
            throw options.learningReceipt;
          }
          return (
            options.learningReceipt ??
            readAutonomousLearningReplayReceipt(
              learningEstimatedRow,
              learningRequest,
            )
          );
        },
        stderr: (message) => err.push(message),
        stdout: (message) => out.push(message),
      }),
  };
}

test("the command prints the receipt as JSON and exits 0 only for a successful outcome", async () => {
  const estimate = cli({});
  assert.equal(
    await estimate.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  assert.equal(JSON.parse(estimate.out[0]!).outcome, "estimated");
  assert.deepEqual(estimate.calls[0], ["config", "local"]);
  const refused = cli({
    receipt: readAutonomousJudgeReplayReceipt(
      refusalRow("prompt_retired"),
      request,
    ),
  });
  assert.equal(
    await refused.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.equal(JSON.parse(refused.out[0]!).outcome, "prompt_retired");
  for (const outcome of ["requested", "replayed"] as const) {
    const row = outcome === "requested" ? requestedRow : replayedRow;
    const done = cli({
      receipt: readAutonomousJudgeReplayReceipt(row, request),
    });
    assert.equal(
      await done.run([
        "request",
        "--environment",
        "staging",
        "--request-file",
        "a",
      ]),
      0,
    );
  }
});

test("the command prints usage and never reaches a database for a bad argument or file", async () => {
  const bad = cli({});
  assert.equal(await bad.run(["estimate"]), 2);
  assert.equal(bad.err[0], autonomousJudgeReplayUsageMessage);
  assert.deepEqual(bad.calls, []);
  for (const file of [
    "not json",
    JSON.stringify({ ...request, maxDecisions: 5000 }),
    JSON.stringify({ replayId: id(7) }),
    (): never => {
      throw new Error("ENOENT");
    },
  ]) {
    const run = cli({ file });
    assert.equal(
      await run.run([
        "request",
        "--environment",
        "local",
        "--request-file",
        "a",
      ]),
      2,
    );
    assert.deepEqual(run.calls, []);
  }
  const report = cli({ file: JSON.stringify(request) });
  assert.equal(
    await report.run([
      "report",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    2,
  );
});

test("a failure prints one generic line and nothing the database said", async () => {
  const failing = cli({ receipt: new Error("password=hunter2 at host") });
  assert.equal(
    await failing.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.deepEqual(failing.err, ["Autonomous judge replay command failed."]);
  const config = cli({
    config: () => {
      throw new Error("DIRECT_URL is wrong");
    },
  });
  assert.equal(
    await config.run([
      "estimate",
      "--environment",
      "production",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.deepEqual(config.err, ["Autonomous judge replay command failed."]);
});

const reportRow = {
  cubeJson: [
    {
      count: 12,
      human: "approved",
      original: "strong",
      population: "queue",
      replay: "strong",
      samePrompt: true,
    },
    {
      count: 2,
      human: "rejected",
      original: "strong",
      population: "queue",
      replay: "no",
      samePrompt: true,
    },
  ],
  outcome: "loaded",
  readingsJson: [
    { compared: 28, matching: 26, population: "queue", samePrompt: true },
  ],
  replayJson: {
    completedAt: "2026-11-25T10:00:00.000Z",
    costCapMicroUsd: 2_000_000,
    costMicroUsd: 90_000,
    counts: {
      excludedConsent: 0,
      scope: 14,
      selected: 14,
      skippedProjection: 0,
      skippedRedacted: 0,
      skippedSuppressed: 0,
    },
    createdAt: "2026-11-25T09:00:00.000Z",
    errorCode: null,
    id: id(7),
    kind: "prompt",
    learning: null,
    maxDecisions: 100,
    promptVersionId: id(3),
    results: {
      invalid: 0,
      judged: 14,
      notReached: 0,
      pending: 0,
      skippedConsentWithdrawn: 0,
      skippedProfileRedacted: 0,
      skippedSuppressed: 0,
    },
    roleId: null,
    status: "completed",
    stopReason: null,
  },
};

test("a report is the replay's own counts and the scores the domain computes from the cube", () => {
  const view = readAutonomousJudgeReplayReport(reportRow, id(7));
  assert.equal(view.replay.status, "completed");
  assert.equal(view.score.all.all.judged, 14);
  assert.deepEqual(view.score.all.all.humanAgreement.replay, {
    denominator: 14,
    kind: "rate",
    numerator: 14,
  });
  assert.deepEqual(view.score.all.all.humanAgreement.original, {
    denominator: 14,
    kind: "rate",
    numerator: 12,
  });
  assert.equal(view.score.wholeReplayIsBaseline, true);
  assert.deepEqual(view.score.expectedNoiseFlipRate, {
    denominator: 14,
    kind: "rate",
    numerator: 2,
  });
});

test("a report that is not what the door could produce is refused", () => {
  const bad = (change: Record<string, unknown>) =>
    assert.throws(() =>
      readAutonomousJudgeReplayReport({ ...reportRow, ...change }, id(7)),
    );
  bad({ outcome: "not_found" });
  bad({ extra: 1 });
  bad({ cubeJson: null });
  bad({ cubeJson: [{ ...reportRow.cubeJson[0], extra: true }] });
  bad({ cubeJson: [{ ...reportRow.cubeJson[0], replay: "great" }] });
  bad({ cubeJson: [{ ...reportRow.cubeJson[0], samePrompt: "yes" }] });
  bad({ cubeJson: [reportRow.cubeJson[0], reportRow.cubeJson[0]] });
  bad({
    cubeJson: [{ ...reportRow.cubeJson[0], count: 11 }, reportRow.cubeJson[1]],
  });
  bad({
    readingsJson: [
      { compared: 1, matching: 2, population: "queue", samePrompt: true },
    ],
  });
  bad({ replayJson: { ...reportRow.replayJson, id: id(9) } });
  bad({ replayJson: { ...reportRow.replayJson, status: "done" } });
  bad({ replayJson: { ...reportRow.replayJson, stopReason: "tired" } });
  bad({ replayJson: { ...reportRow.replayJson, kind: "learning" } });
  bad({ replayJson: { ...reportRow.replayJson, createdAt: "yesterday" } });
  bad({ replayJson: { ...reportRow.replayJson, extra: 1 } });
  bad({ replayJson: { ...reportRow.replayJson, counts: { scope: 1 } } });
  bad({ replayJson: { ...reportRow.replayJson, roleId: "x" } });
  assert.throws(() => readAutonomousJudgeReplayReport(null, id(7)), /failed/u);
});

test("a report is read in a read only transaction that is rolled back", async () => {
  const statements: string[] = [];
  const client = {
    connect: async () => undefined,
    end: async () => undefined,
    query: async (
      sql: string,
    ): Promise<{ rows: Record<string, unknown>[] }> => {
      statements.push(sql);
      return { rows: sql.includes("from private.") ? [reportRow] : [] };
    },
  };
  const view = await readAutonomousJudgeReplayReportFromDatabase(
    config,
    id(7),
    () => client,
  );
  assert.equal(view.score.all.all.judged, 14);
  assert.equal(statements[0], "begin read only");
  assert.ok(statements.includes("set local role provena_release_operator"));
  assert.equal(statements.at(-1), "rollback");
  assert.ok(!statements.includes("commit"));
});

test("the command reads no provider key and calls no provider", () => {
  const source = readFileSync(
    new URL("./autonomous-judge-replay.ts", import.meta.url),
    "utf8",
  );
  for (const forbidden of [
    "OPENAI",
    "EXA_API_KEY",
    "CRUSTDATA",
    "fetch(",
    "inngest",
    "update app.ai_prompt_versions",
  ]) {
    assert.ok(!source.includes(forbidden), `${forbidden} is not used`);
  }
});

// ---------------------------------------------------------------------------
// PRO-663. A learning replay
// ---------------------------------------------------------------------------

const learningFile = { ...learningRequest, kind: "learning" };

test("a learning request file has the exact keys, one Role, a cycle number or null and room for a batch", () => {
  assert.deepEqual(
    parseAutonomousLearningReplayRequest(learningFile),
    learningRequest,
  );
  assert.deepEqual(
    parseAutonomousLearningReplayRequest({
      ...learningFile,
      acceptedMaxModelCalls: null,
      testCycleNumber: 4,
    }),
    { ...learningRequest, acceptedMaxModelCalls: null, testCycleNumber: 4 },
  );
  const bad = (change: Record<string, unknown>) =>
    assert.equal(
      parseAutonomousLearningReplayRequest({ ...learningFile, ...change }),
      null,
      JSON.stringify(change),
    );
  bad({ kind: "prompt" });
  bad({ kind: undefined });
  bad({ extra: 1 });
  bad({ roleId: null });
  bad({ roleId: "x" });
  bad({ learningPromptVersionId: "x" });
  bad({ testCycleNumber: 0 });
  bad({ testCycleNumber: 1.5 });
  bad({ testCycleNumber: "3" });
  bad({ acceptedMaxModelCalls: 0 });
  bad({ acceptedMaxModelCalls: "6" });
  bad({ maxDecisions: 0 });
  bad({ maxDecisions: 1_001 });
  bad({ costCapMicroUsd: 449_999 });
  bad({ costCapMicroUsd: 50_000_001 });
  bad({ idempotencyKey: "x" });
  for (const key of Object.keys(learningFile)) {
    const missing: Record<string, unknown> = { ...learningFile };
    delete missing[key];
    assert.equal(parseAutonomousLearningReplayRequest(missing), null, key);
  }
  assert.equal(parseAutonomousLearningReplayRequest(null), null);
  assert.equal(parseAutonomousLearningReplayRequest([]), null);
  assert.equal(
    parseAutonomousLearningReplayRequest({
      ...learningFile,
      costCapMicroUsd: 450_000,
    })?.costCapMicroUsd,
    450_000,
  );
});

test("a prompt request may name its kind, and keeps the exact keys it had", () => {
  assert.deepEqual(
    parseAutonomousJudgeReplayRequest({ ...request, kind: "prompt" }),
    request,
  );
  assert.equal(
    parseAutonomousJudgeReplayRequest({ ...request, kind: "learning" }),
    null,
  );
  assert.equal(
    parseAutonomousJudgeReplayRequest({ ...request, kind: "prompt", extra: 1 }),
    null,
  );
  assert.equal(parseAutonomousJudgeReplayRequest(learningFile), null);
});

test("a learning estimate runs the dry run in a read only transaction, rolls it back and shows the call estimate", async () => {
  const run = fixture(learningEstimatedRow);
  const receipt = await requestAutonomousLearningReplay(
    config,
    "estimate",
    { ...learningRequest, acceptedMaxModelCalls: null },
    () => run.client,
  );
  assert.equal(receipt.outcome, "estimated");
  assert.equal(receipt.estimatedModelCalls, 3);
  assert.equal(receipt.maxModelCalls, 6);
  assert.equal(receipt.estimatedMaxCostMicroUsd, 1_300_000);
  assert.equal(receipt.testCycleNumber, 3);
  assert.equal(receipt.trainingCycleNumber, 1);
  assert.equal(receipt.trainingDecisionCount, 6);
  assert.equal(receipt.skippedBeforeCutoffCount, 1);
  assert.equal(receipt.cutoffAt, "2026-11-20T10:00:00.000000Z");
  assert.equal(run.statements[0], "connect");
  assert.equal(run.statements[1], "begin read only");
  assert.ok(run.statements.includes("set local role provena_release_operator"));
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
  assert.ok(!run.statements.includes("commit"));
  assert.ok(
    run.statements.some((sql) =>
      sql.includes("private.request_autonomous_sourcing_learning_replay_v2("),
    ),
  );
  assert.deepEqual(run.parameters[0], [
    learningRequest.actorMemberId,
    learningRequest.actorAuthUserId,
    learningRequest.learningPromptVersionId,
    learningRequest.roleId,
    null,
    100,
    2_000_000,
    null,
    learningRequest.idempotencyKey,
    learningRequest.correlationId,
    true,
  ]);
});

test("a learning request commits with the accepted maximum and returns the replay and event ids", async () => {
  const run = fixture(learningRequestedRow);
  const receipt = await requestAutonomousLearningReplay(
    config,
    "request",
    learningRequest,
    () => run.client,
  );
  assert.equal(receipt.outcome, "requested");
  assert.equal(receipt.replayId, id(7));
  assert.equal(receipt.outboxEventId, id(8));
  assert.equal(run.statements.at(-2), "commit");
  assert.ok(!run.statements.includes("rollback"));
  assert.equal(run.parameters[0]![7], 6);
  assert.equal(run.parameters[0]!.at(-1), false);
});

test("a learning request without an accepted maximum never reaches the database", async () => {
  const run = fixture(learningRequestedRow);
  await assert.rejects(
    requestAutonomousLearningReplay(
      config,
      "request",
      { ...learningRequest, acceptedMaxModelCalls: null },
      () => run.client,
    ),
  );
  assert.deepEqual(run.statements, []);
});

test("an estimate that answers a replay, and a request that answers an estimate, are refused and rolled back", async () => {
  const dry = fixture(learningRequestedRow);
  await assert.rejects(
    requestAutonomousLearningReplay(
      config,
      "estimate",
      learningRequest,
      () => dry.client,
    ),
  );
  assert.equal(dry.statements.at(-2), "rollback");
  assert.equal(dry.statements.at(-1), "end");
  const live = fixture(learningEstimatedRow);
  await assert.rejects(
    requestAutonomousLearningReplay(
      config,
      "request",
      learningRequest,
      () => live.client,
    ),
  );
  assert.ok(!live.statements.includes("commit"));
  assert.equal(live.statements.at(-2), "rollback");
});

test("a learning door that throws rolls back and closes the client", async () => {
  const run = fixture(learningEstimatedRow, true);
  await assert.rejects(
    requestAutonomousLearningReplay(
      config,
      "estimate",
      learningRequest,
      () => run.client,
    ),
    /secret detail/u,
  );
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
});

test("a request accepted below the most calls is a receipt with the fresh figures and no replay", () => {
  const exceeded = {
    ...learningEstimatedRow,
    outcome: "estimate_exceeded",
  };
  const receipt = readAutonomousLearningReplayReceipt(exceeded, {
    ...learningRequest,
    acceptedMaxModelCalls: 5,
  });
  assert.equal(receipt.outcome, "estimate_exceeded");
  assert.equal(receipt.maxModelCalls, 6);
  assert.equal(receipt.replayId, null);
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(exceeded, {
      ...learningRequest,
      acceptedMaxModelCalls: 6,
    }),
  );
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(exceeded, {
      ...learningRequest,
      acceptedMaxModelCalls: null,
    }),
  );
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(
      { ...exceeded, replayId: id(7), outboxEventId: id(8) },
      { ...learningRequest, acceptedMaxModelCalls: 5 },
    ),
  );
});

test("every refusal of the learning door is a receipt with no ids and no estimate", () => {
  for (const outcome of [
    "actor_forbidden",
    "invalid_request",
    "learning_prompt_not_found",
    "learning_prompt_retired",
    "learning_prompt_schema_unsupported",
    "role_not_found",
    "test_cycle_not_found",
    "test_cycle_not_decided",
    "too_few_decided_cycles",
    "judge_prompt_retired",
    "no_training_decisions",
    "nothing_to_replay",
    "cost_cap_too_low",
    "replay_active",
    "idempotency_conflict",
  ]) {
    const receipt = readAutonomousLearningReplayReceipt(
      learningRefusalRow(outcome),
      learningRequest,
    );
    assert.equal(receipt.outcome, outcome);
    assert.equal(receipt.replayId, null);
    assert.equal(receipt.estimatedBatchCount, null);
  }
  // A refusal after the split carries the cycles and the counts it computed.
  const late = readAutonomousLearningReplayReceipt(
    {
      ...learningRefusalRow("nothing_to_replay"),
      cutoffAt: "2026-11-20T10:00:00.000Z",
      excludedConsentCount: 1,
      scopeCount: 1,
      selectedCount: 0,
      skippedBeforeCutoffCount: 0,
      skippedProjectionCount: 0,
      skippedRedactedCount: 0,
      skippedSuppressedCount: 0,
      testCycleNumber: 2,
      trainingCycleNumber: 1,
    },
    learningRequest,
  );
  assert.equal(late.testCycleNumber, 2);
});

// The rows the door really answers a refusal with: it fills the figures stage by stage and stops at the
// refusal (supabase/tests/356 builds the same rows from the database), so a Role with one decided cycle
// answers with the test cycle set and the training cycle null.
const doorRefusalRows = {
  judge_prompt_retired: {
    ...learningRefusalRow("judge_prompt_retired"),
    cutoffAt: "2026-11-20T10:00:00.000Z",
    testCycleNumber: 3,
    trainingCycleNumber: 1,
  },
  no_training_decisions: {
    ...learningRefusalRow("no_training_decisions"),
    cutoffAt: "2026-11-20T10:00:00.000Z",
    excludedConsentCount: 0,
    scopeCount: 4,
    selectedCount: 4,
    skippedBeforeCutoffCount: 0,
    skippedProjectionCount: 0,
    skippedRedactedCount: 0,
    skippedSuppressedCount: 0,
    testCycleNumber: 3,
    trainingCycleNumber: 1,
    trainingDecisionCount: 0,
    trainingExcludedConsentCount: 2,
  },
  test_cycle_not_decided: {
    ...learningRefusalRow("test_cycle_not_decided"),
    testCycleNumber: 2,
  },
  too_few_decided_cycles: {
    ...learningRefusalRow("too_few_decided_cycles"),
    testCycleNumber: 1,
  },
} as const;

test("a refusal that carries the test cycle and no training cycle is a receipt, and its code is printed", async () => {
  for (const [name, row] of Object.entries(doorRefusalRows)) {
    const receipt = readAutonomousLearningReplayReceipt(row, {
      ...learningRequest,
      testCycleNumber: row.testCycleNumber,
    });
    assert.equal(receipt.outcome, name);
    assert.equal(receipt.testCycleNumber, row.testCycleNumber);
    assert.equal(receipt.replayId, null);
  }
  const only = readAutonomousLearningReplayReceipt(
    doorRefusalRows.too_few_decided_cycles,
    learningRequest,
  );
  assert.equal(only.testCycleNumber, 1);
  assert.equal(only.trainingCycleNumber, null);
  for (const name of [
    "test_cycle_not_decided",
    "too_few_decided_cycles",
  ] as const) {
    const row = doorRefusalRows[name];
    const done = cli({
      file: JSON.stringify({
        ...learningFile,
        testCycleNumber: row.testCycleNumber,
      }),
      learningReceipt: readAutonomousLearningReplayReceipt(row, {
        ...learningRequest,
        testCycleNumber: row.testCycleNumber,
      }),
    });
    assert.equal(
      await done.run([
        "estimate",
        "--environment",
        "local",
        "--request-file",
        "a",
      ]),
      1,
      name,
    );
    assert.equal(JSON.parse(done.out[0]!).outcome, name);
    assert.deepEqual(done.err, []);
  }
});

test("only the shapes the door answers are read: a training cycle without a test cycle, or figures the refusal never reached", () => {
  const bad = (row: unknown) =>
    assert.throws(() =>
      readAutonomousLearningReplayReceipt(row, learningRequest),
    );
  bad({
    ...doorRefusalRows.too_few_decided_cycles,
    testCycleNumber: null,
    trainingCycleNumber: 1,
  });
  bad({ ...doorRefusalRows.test_cycle_not_decided, trainingCycleNumber: 1 });
  bad({
    ...doorRefusalRows.test_cycle_not_decided,
    cutoffAt: "2026-11-20T10:00:00.000Z",
  });
  bad({ ...doorRefusalRows.too_few_decided_cycles, trainingDecisionCount: 1 });
  bad({ ...doorRefusalRows.too_few_decided_cycles, wasReplayed: true });
  bad({ ...learningRefusalRow("role_not_found"), testCycleNumber: 2 });
  bad({ ...learningRefusalRow("replay_active"), testCycleNumber: 2 });
  bad({ ...doorRefusalRows.judge_prompt_retired, scopeCount: 1 });
  bad({
    ...doorRefusalRows.no_training_decisions,
    trainingExcludedConsentCount: null,
  });
  // The estimate, the request and the replay always have both cycles.
  bad({ ...learningEstimatedRow, trainingCycleNumber: null });
  bad({ ...learningRequestedRow, trainingCycleNumber: null });
  bad({ ...learningReplayedRow, trainingCycleNumber: null });
});

test("a refusal the door stored under the idempotency key and answers again carries no figures", async () => {
  const stored = learningRefusalRow("estimate_exceeded");
  const request = { ...learningRequest, acceptedMaxModelCalls: 5 };
  const receipt = readAutonomousLearningReplayReceipt(stored, request);
  assert.equal(receipt.outcome, "estimate_exceeded");
  assert.equal(receipt.maxModelCalls, null);
  assert.equal(receipt.replayId, null);
  assert.equal(receipt.wasReplayed, false);
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(stored, {
      ...learningRequest,
      acceptedMaxModelCalls: null,
    }),
  );
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(
      { ...stored, replayId: id(7), outboxEventId: id(8) },
      request,
    ),
  );
  const done = cli({
    file: JSON.stringify({ ...learningFile, acceptedMaxModelCalls: 5 }),
    learningReceipt: receipt,
  });
  assert.equal(
    await done.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.equal(JSON.parse(done.out[0]!).outcome, "estimate_exceeded");
});

test("a request that lost the race for the one active replay is a receipt with its figures and no ids, and its code is printed", async () => {
  // Two live requests both pass the unlocked check; the loser's insert violates the one-active key, is
  // rolled back, and the door answers replay_active with the figures it had worked out.
  const race = { ...learningEstimatedRow, outcome: "replay_active" };
  const receipt = readAutonomousLearningReplayReceipt(race, learningRequest);
  assert.equal(receipt.outcome, "replay_active");
  assert.equal(receipt.maxModelCalls, 6);
  assert.equal(receipt.replayId, null);
  assert.equal(receipt.outboxEventId, null);
  assert.equal(receipt.wasReplayed, false);
  // The same answer without figures: before the split, or stored under the key and answered again.
  assert.equal(
    readAutonomousLearningReplayReceipt(
      learningRefusalRow("replay_active"),
      learningRequest,
    ).outcome,
    "replay_active",
  );
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(
      { ...race, replayId: id(7), outboxEventId: id(8) },
      learningRequest,
    ),
  );
  assert.throws(() =>
    readAutonomousLearningReplayReceipt(
      { ...race, estimatedModelCalls: 4 },
      learningRequest,
    ),
  );
  const done = cli({
    file: JSON.stringify(learningFile),
    learningReceipt: receipt,
  });
  assert.equal(
    await done.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.equal(JSON.parse(done.out[0]!).outcome, "replay_active");
  assert.deepEqual(done.err, []);
});

test("a refusal for want of selection or training decisions is held to what the door always answers", () => {
  const bad = (row: unknown) =>
    assert.throws(() =>
      readAutonomousLearningReplayReceipt(row, learningRequest),
    );
  const noneToReplay = {
    ...doorRefusalRows.no_training_decisions,
    outcome: "nothing_to_replay",
    selectedCount: 0,
    trainingDecisionCount: null,
    trainingExcludedConsentCount: null,
  };
  assert.equal(
    readAutonomousLearningReplayReceipt(noneToReplay, learningRequest).outcome,
    "nothing_to_replay",
  );
  bad({ ...noneToReplay, selectedCount: 1 });
  readAutonomousLearningReplayReceipt(
    doorRefusalRows.no_training_decisions,
    learningRequest,
  );
  bad({ ...doorRefusalRows.no_training_decisions, trainingDecisionCount: 1 });
  bad({ ...doorRefusalRows.no_training_decisions, selectedCount: 0 });
});

test("a learning receipt that is not what the door could produce is refused", () => {
  const bad = (row: unknown, requestOverride = learningRequest) =>
    assert.throws(() =>
      readAutonomousLearningReplayReceipt(row, requestOverride),
    );
  readAutonomousLearningReplayReceipt(learningEstimatedRow, learningRequest);
  readAutonomousLearningReplayReceipt(learningRequestedRow, learningRequest);
  readAutonomousLearningReplayReceipt(learningReplayedRow, learningRequest);
  bad(null);
  bad([]);
  bad({ ...learningEstimatedRow, extra: 1 });
  for (const key of Object.keys(learningEstimatedRow)) {
    const missing: Record<string, unknown> = { ...learningEstimatedRow };
    delete missing[key];
    bad(missing);
  }
  bad({ ...learningEstimatedRow, outcome: "fine" });
  bad({ ...learningEstimatedRow, wasReplayed: "no" });
  bad({ ...learningEstimatedRow, estimatedModelCalls: 4 });
  bad({ ...learningEstimatedRow, maxModelCalls: 7 });
  bad({ ...learningEstimatedRow, estimatedMaxCostMicroUsd: "1300001" });
  bad({ ...learningEstimatedRow, estimatedMaxCostMicroUsd: "1.3e6" });
  bad({ ...learningEstimatedRow, estimatedBatchCount: 0 });
  bad({ ...learningEstimatedRow, estimatedBatchCount: 10 });
  bad({ ...learningEstimatedRow, estimatedBatchCount: null });
  bad({ ...learningEstimatedRow, selectedCount: 101 });
  bad({ ...learningEstimatedRow, scopeCount: 8 });
  bad({ ...learningEstimatedRow, scopeCount: null });
  bad({ ...learningEstimatedRow, trainingCycleNumber: 3 });
  bad({ ...learningEstimatedRow, trainingCycleNumber: 0 });
  bad({ ...learningEstimatedRow, trainingCycleNumber: null });
  bad({ ...learningEstimatedRow, testCycleNumber: "3" });
  bad({ ...learningEstimatedRow, trainingDecisionCount: 0 });
  bad({ ...learningEstimatedRow, trainingDecisionCount: 501 });
  bad({ ...learningEstimatedRow, cutoffAt: null });
  bad({ ...learningEstimatedRow, cutoffAt: "yesterday" });
  bad({ ...learningEstimatedRow, replayId: id(7), outboxEventId: id(8) });
  bad({ ...learningEstimatedRow, wasReplayed: true });
  bad(learningEstimatedRow, { ...learningRequest, testCycleNumber: 4 });
  bad({ ...learningRequestedRow, outboxEventId: null });
  bad({ ...learningRequestedRow, replayId: "x" });
  bad({ ...learningRequestedRow, wasReplayed: true });
  bad({ ...learningReplayedRow, wasReplayed: false });
  bad({ ...learningReplayedRow, estimatedBatchCount: 2 });
  bad({ ...learningReplayedRow, replayId: null });
  bad({
    ...learningRefusalRow("replay_active"),
    replayId: id(7),
    outboxEventId: id(8),
  });
  bad({ ...learningRefusalRow("replay_active"), wasReplayed: true });
  bad({ ...learningRefusalRow("replay_active"), estimatedBatchCount: 2 });
  bad({ ...learningRefusalRow("replay_active"), scopeCount: 5 });
});

test("the command prints a learning receipt as JSON and exits 0 only for a successful outcome", async () => {
  const estimate = cli({});
  assert.equal(
    await estimate.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  const learning = cli({ file: JSON.stringify(learningFile) });
  assert.equal(
    await learning.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  assert.equal(JSON.parse(learning.out[0]!).outcome, "estimated");
  assert.equal(JSON.parse(learning.out[0]!).maxModelCalls, 6);
  assert.deepEqual(learning.calls[0], ["config", "local"]);
  assert.equal((learning.calls[1] as unknown[])[0], "requestLearning");
  assert.equal(learning.calls.length, 2);
  for (const [name, row, exitCode] of [
    ["requested", learningRequestedRow, 0],
    ["replayed", learningReplayedRow, 0],
    ["role_not_found", learningRefusalRow("role_not_found"), 1],
  ] as const) {
    const done = cli({
      file: JSON.stringify(learningFile),
      learningReceipt: readAutonomousLearningReplayReceipt(
        row,
        learningRequest,
      ),
    });
    assert.equal(
      await done.run([
        "request",
        "--environment",
        "local",
        "--request-file",
        "a",
      ]),
      exitCode,
      name,
    );
    assert.equal(JSON.parse(done.out[0]!).outcome, name);
  }
  const exceeded = cli({
    file: JSON.stringify({ ...learningFile, acceptedMaxModelCalls: 5 }),
    learningReceipt: readAutonomousLearningReplayReceipt(
      { ...learningEstimatedRow, outcome: "estimate_exceeded" },
      { ...learningRequest, acceptedMaxModelCalls: 5 },
    ),
  });
  assert.equal(
    await exceeded.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.equal(JSON.parse(exceeded.out[0]!).outcome, "estimate_exceeded");
  assert.equal(JSON.parse(exceeded.out[0]!).replayId, null);
});

test("the command refuses a learning request without an accepted maximum before any database call", async () => {
  const none = cli({
    file: JSON.stringify({ ...learningFile, acceptedMaxModelCalls: null }),
  });
  assert.equal(
    await none.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    2,
  );
  assert.deepEqual(none.err, [autonomousJudgeReplayUsageMessage]);
  assert.deepEqual(none.calls, []);
  // An estimate needs none.
  const estimate = cli({
    file: JSON.stringify({ ...learningFile, acceptedMaxModelCalls: null }),
  });
  assert.equal(
    await estimate.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  for (const bad of [
    { ...learningFile, roleId: null },
    { ...learningFile, extra: 1 },
    { ...learningFile, costCapMicroUsd: 1 },
  ]) {
    const refused = cli({ file: JSON.stringify(bad) });
    assert.equal(
      await refused.run([
        "estimate",
        "--environment",
        "local",
        "--request-file",
        "a",
      ]),
      2,
    );
    assert.deepEqual(refused.calls, []);
  }
});

test("a learning failure prints one generic line and nothing the database said", async () => {
  const failing = cli({
    file: JSON.stringify(learningFile),
    learningReceipt: new Error("password=hunter2 at host"),
  });
  assert.equal(
    await failing.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.deepEqual(failing.err, ["Autonomous judge replay command failed."]);
});

const learningBlock = {
  attempts: 2,
  baseLearningsVersionNumber: 2,
  costMicroUsd: 280_000,
  counts: {
    agentLinesWritten: 2,
    examplesFilled: 1,
    examplesWritten: 3,
    humanLinesKept: 2,
    humanLinesScreenedOut: 0,
    skippedBeforeCutoff: 0,
    trainingDecisions: 6,
    trainingExcludedConsent: 0,
  },
  cutoffAt: "2026-11-20T10:00:00.000Z",
  dropped: {
    dismissed: 6,
    duplicate: 5,
    mixedOutcome: 1,
    overLimit: 7,
    personalData: 4,
    protected: 3,
    uncited: 2,
  },
  learningPromptVersionId: id(13),
  originalLearningsVersionNumber: 2,
  status: "completed",
  stopReason: null,
  testCycleNumber: 3,
  trainingCycleNumber: 1,
};
const learningReport = {
  ...reportRow,
  replayJson: {
    ...reportRow.replayJson,
    costMicroUsd: 330_000,
    kind: "learning",
    learning: learningBlock,
    roleId: id(4),
  },
};

test("a learning report adds the learning block's numbers, counts and cost to the scores", () => {
  const view = readAutonomousJudgeReplayReport(learningReport, id(7));
  assert.equal(view.replay.kind, "learning");
  assert.deepEqual(view.replay.learning, learningBlock);
  assert.equal(view.score.all.all.judged, 14);
  const prompt = readAutonomousJudgeReplayReport(reportRow, id(7));
  assert.equal(prompt.replay.learning, null);
  const stopped = readAutonomousJudgeReplayReport(
    {
      ...learningReport,
      replayJson: {
        ...learningReport.replayJson,
        learning: {
          ...learningBlock,
          attempts: 2,
          status: "stopped",
          stopReason: "learning_output_invalid",
        },
        stopReason: "learning_output_invalid",
      },
    },
    id(7),
  );
  assert.equal(
    (stopped.replay.learning as { stopReason: string }).stopReason,
    "learning_output_invalid",
  );
  const abandoned = readAutonomousJudgeReplayReport(
    {
      ...learningReport,
      replayJson: {
        ...learningReport.replayJson,
        errorCode: "run_lost",
        learning: { ...learningBlock, status: "abandoned" },
        status: "failed",
      },
    },
    id(7),
  );
  assert.equal(
    (abandoned.replay.learning as { status: string }).status,
    "abandoned",
  );
});

test("a learning report that is not what the door could produce is refused", () => {
  const bad = (learning: unknown, change: Record<string, unknown> = {}) =>
    assert.throws(() =>
      readAutonomousJudgeReplayReport(
        {
          ...learningReport,
          replayJson: { ...learningReport.replayJson, ...change, learning },
        },
        id(7),
      ),
    );
  bad(null);
  bad("lines");
  // The learning state is held to what the replay's own status can carry.
  bad({ ...learningBlock, status: "abandoned" }, { status: "judging" });
  bad({ ...learningBlock, status: "abandoned" }, { status: "queued" });
  bad({ ...learningBlock, status: "pending" }, { status: "completed" });
  bad({ ...learningBlock, status: "pending" }, { status: "failed" });
  bad({ ...learningBlock, status: "completed" }, { status: "queued" });
  bad({ ...learningBlock, extra: 1 });
  bad({ ...learningBlock, lines: ["a line"] });
  for (const key of Object.keys(learningBlock)) {
    const missing: Record<string, unknown> = { ...learningBlock };
    delete missing[key];
    bad(missing);
  }
  bad({ ...learningBlock, status: "done" });
  bad({ ...learningBlock, stopReason: "tired" });
  bad({ ...learningBlock, status: "stopped", stopReason: null });
  bad({
    ...learningBlock,
    status: "completed",
    stopReason: "consent_withdrawn",
  });
  bad({ ...learningBlock, status: "completed", attempts: 0 });
  bad({ ...learningBlock, attempts: 3 });
  bad({ ...learningBlock, costMicroUsd: 330_001 });
  bad({ ...learningBlock, trainingCycleNumber: 3 });
  bad({ ...learningBlock, testCycleNumber: "3" });
  bad({ ...learningBlock, learningPromptVersionId: "x" });
  bad({ ...learningBlock, cutoffAt: "yesterday" });
  bad({ ...learningBlock, counts: { ...learningBlock.counts, extra: 1 } });
  bad({ ...learningBlock, counts: { trainingDecisions: 1 } });
  bad({ ...learningBlock, dropped: { ...learningBlock.dropped, uncited: -1 } });
  bad({ ...learningBlock, baseLearningsVersionNumber: "2" });
  assert.throws(() =>
    readAutonomousJudgeReplayReport(
      {
        ...reportRow,
        replayJson: { ...reportRow.replayJson, learning: learningBlock },
      },
      id(7),
    ),
  );
  assert.throws(() =>
    readAutonomousJudgeReplayReport(
      {
        ...reportRow,
        replayJson: Object.fromEntries(
          Object.entries(reportRow.replayJson).filter(
            ([key]) => key !== "learning",
          ),
        ),
      },
      id(7),
    ),
  );
});

test("a report prints no line, example or note of a learning replay", () => {
  const printed = JSON.stringify(
    readAutonomousJudgeReplayReport(learningReport, id(7)),
  );
  for (const forbidden of [
    "lines",
    'examples"',
    "note",
    "text",
    "learningsJson",
  ]) {
    assert.ok(!printed.includes(forbidden), forbidden);
  }
});

// ---------------------------------------------------------------------------
// PRO-794. A fit judge replay
// ---------------------------------------------------------------------------

const fitRequest: AutonomousFitJudgeReplayRequest = {
  acceptedMaxModelCalls: 32,
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  correlationId: id(6),
  costCapMicroUsd: 8_000_000,
  idempotencyKey: id(5),
  maxDecisions: 100,
  promptVersionId: id(3),
  roleId: id(4),
};
const fitFile = { ...fitRequest, kind: "fit" };
// Eight decisions selected: eight batches of one profile, four calls each and the reserve of 200,000 each.
const fitEstimatedRow = {
  estimatedBatchCount: 8,
  estimatedMaxCostMicroUsd: "6400000",
  estimatedMaxModelCalls: 32,
  excludedConsentCount: 1,
  outboxEventId: null,
  outcome: "estimated",
  replayId: null,
  scopeCount: 12,
  selectedCount: 8,
  skippedRedactedCount: 1,
  skippedSuppressedCount: 2,
  wasReplayed: false,
};
const fitRequestedRow = {
  ...fitEstimatedRow,
  outboxEventId: id(8),
  outcome: "requested",
  replayId: id(7),
};
const fitReplayedRow = {
  ...fitRequestedRow,
  outcome: "replayed",
  wasReplayed: true,
};
const fitRefusalRow = (outcome: string) => ({
  ...fitEstimatedRow,
  estimatedBatchCount: null,
  estimatedMaxCostMicroUsd: null,
  estimatedMaxModelCalls: null,
  excludedConsentCount: null,
  outcome,
  scopeCount: null,
  selectedCount: null,
  skippedRedactedCount: null,
  skippedSuppressedCount: null,
});
const fitCountsOnly = (outcome: string, selected = 8) => ({
  ...fitRefusalRow(outcome),
  excludedConsentCount: 1,
  scopeCount: 12,
  selectedCount: selected,
  skippedRedactedCount: 1,
  skippedSuppressedCount: 2,
});

test("a fit request file has the exact keys, one Role and an accepted maximum that is a number or null", () => {
  assert.deepEqual(parseAutonomousFitJudgeReplayRequest(fitFile), fitRequest);
  assert.deepEqual(
    parseAutonomousFitJudgeReplayRequest({
      ...fitFile,
      acceptedMaxModelCalls: null,
    }),
    { ...fitRequest, acceptedMaxModelCalls: null },
  );
  const bad = (change: Record<string, unknown>) =>
    assert.equal(
      parseAutonomousFitJudgeReplayRequest({ ...fitFile, ...change }),
      null,
      JSON.stringify(change),
    );
  bad({ kind: "prompt" });
  bad({ kind: undefined });
  bad({ extra: 1 });
  bad({ roleId: null });
  bad({ roleId: "x" });
  bad({ promptVersionId: "x" });
  bad({ acceptedMaxModelCalls: 0 });
  bad({ acceptedMaxModelCalls: 1.5 });
  bad({ acceptedMaxModelCalls: "32" });
  bad({ maxDecisions: 0 });
  bad({ maxDecisions: 1001 });
  bad({ costCapMicroUsd: 199_999 });
  bad({ costCapMicroUsd: 50_000_001 });
  assert.equal(parseAutonomousFitJudgeReplayRequest(null), null);
  assert.equal(parseAutonomousFitJudgeReplayRequest(fitRequest), null);
  // The batch judge's and the learning parsers refuse a fit file, and this one refuses theirs.
  assert.equal(parseAutonomousJudgeReplayRequest(fitFile), null);
  assert.equal(parseAutonomousLearningReplayRequest(fitFile), null);
  assert.equal(
    parseAutonomousFitJudgeReplayRequest({
      ...learningRequest,
      kind: "learning",
    }),
    null,
  );
});

test("a fit estimate runs the dry run in a read only transaction, rolls it back and shows the call estimate", async () => {
  const run = fixture(fitEstimatedRow);
  const receipt = await requestAutonomousFitJudgeReplay(
    config,
    "estimate",
    { ...fitRequest, acceptedMaxModelCalls: null },
    () => run.client,
  );
  assert.equal(receipt.outcome, "estimated");
  assert.equal(receipt.estimatedBatchCount, 8);
  assert.equal(receipt.estimatedMaxModelCalls, 32);
  assert.equal(receipt.estimatedMaxCostMicroUsd, 6_400_000);
  assert.equal(run.statements[1], "begin read only");
  assert.ok(run.statements.includes("set local role provena_release_operator"));
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
  assert.ok(!run.statements.includes("commit"));
  assert.ok(
    run.statements.some((sql) =>
      sql.includes("private.request_autonomous_sourcing_fit_judge_replay("),
    ),
  );
  assert.deepEqual(run.parameters[0], [
    fitRequest.actorMemberId,
    fitRequest.actorAuthUserId,
    fitRequest.promptVersionId,
    fitRequest.roleId,
    100,
    8_000_000,
    null,
    fitRequest.idempotencyKey,
    fitRequest.correlationId,
    true,
  ]);
});

test("a fit request commits with the accepted maximum and returns the replay and event ids", async () => {
  const run = fixture(fitRequestedRow);
  const receipt = await requestAutonomousFitJudgeReplay(
    config,
    "request",
    fitRequest,
    () => run.client,
  );
  assert.equal(receipt.outcome, "requested");
  assert.equal(receipt.replayId, id(7));
  assert.equal(receipt.outboxEventId, id(8));
  assert.equal(run.statements[1], "begin");
  assert.equal(run.statements.at(-2), "commit");
  assert.equal(run.parameters[0]![6], 32);
  assert.equal(run.parameters[0]!.at(-1), false);
  const replayed = await requestAutonomousFitJudgeReplay(
    config,
    "request",
    fitRequest,
    () => fixture(fitReplayedRow).client,
  );
  assert.equal(replayed.outcome, "replayed");
  assert.equal(replayed.wasReplayed, true);
});

test("a fit request without an accepted maximum never reaches the database", async () => {
  const run = fixture(fitRequestedRow);
  await assert.rejects(
    requestAutonomousFitJudgeReplay(
      config,
      "request",
      { ...fitRequest, acceptedMaxModelCalls: null },
      () => run.client,
    ),
    /failed/u,
  );
  assert.deepEqual(run.statements, []);
});

test("every outcome of the fit door is a receipt in the shape the door answers it", () => {
  const read = (row: unknown, from = fitRequest) =>
    readAutonomousFitJudgeReplayReceipt(row, from);
  for (const outcome of [
    "actor_forbidden",
    "invalid_request",
    "cost_cap_too_low",
    "prompt_not_found",
    "prompt_retired",
    "prompt_schema_unsupported",
    "role_not_found",
    "brief_not_ready",
    "idempotency_conflict",
    "replay_active",
    "nothing_to_replay",
    "estimate_exceeded",
  ]) {
    const receipt = read(fitRefusalRow(outcome));
    assert.equal(receipt.outcome, outcome);
    assert.equal(receipt.replayId, null);
    assert.equal(receipt.estimatedMaxModelCalls, null);
  }
  assert.equal(read(fitCountsOnly("nothing_to_replay", 0)).selectedCount, 0);
  // A request that lost the race for the one active replay carries what it had worked out.
  assert.equal(read(fitEstimatedRow_as("replay_active")).replayId, null);
  assert.equal(
    read(fitEstimatedRow_as("estimate_exceeded"), {
      ...fitRequest,
      acceptedMaxModelCalls: 31,
    }).estimatedMaxModelCalls,
    32,
  );
  assert.equal(read(fitReplayedRow).wasReplayed, true);
  assert.equal(read(fitRequestedRow).estimatedMaxCostMicroUsd, 6_400_000);
  assert.equal(
    read(fitEstimatedRow, { ...fitRequest, acceptedMaxModelCalls: null })
      .outcome,
    "estimated",
  );
});

function fitEstimatedRow_as(outcome: string) {
  return { ...fitEstimatedRow, outcome };
}

test("a fit receipt that is not what the door could produce is refused", () => {
  const bad = (row: unknown, from = fitRequest) =>
    assert.throws(
      () => readAutonomousFitJudgeReplayReceipt(row, from),
      /failed/u,
      JSON.stringify(row),
    );
  bad(null);
  bad({ ...fitEstimatedRow, extra: 1 });
  bad({ ...fitEstimatedRow, outcome: "elsewhere" });
  bad({ ...fitEstimatedRow, wasReplayed: "no" });
  bad({ ...fitEstimatedRow, wasReplayed: true });
  bad({ ...fitReplayedRow, wasReplayed: false });
  // A group is all or nothing.
  bad({ ...fitEstimatedRow, excludedConsentCount: null });
  bad({ ...fitEstimatedRow, estimatedMaxModelCalls: null });
  bad({ ...fitRequestedRow, outboxEventId: null });
  // The estimate is the domain's arithmetic: one batch each, four calls each, the reserve for every call.
  bad({ ...fitEstimatedRow, estimatedBatchCount: 7 });
  bad({ ...fitEstimatedRow, estimatedMaxModelCalls: 31 });
  bad({ ...fitEstimatedRow, estimatedMaxCostMicroUsd: "6400001" });
  bad({ ...fitEstimatedRow, estimatedMaxCostMicroUsd: "6.4" });
  // Counts that do not add up, or pass the request's limit.
  bad({ ...fitEstimatedRow, scopeCount: 11 });
  bad({ ...fitEstimatedRow, selectedCount: 101, scopeCount: 200 });
  bad({ ...fitEstimatedRow, selectedCount: -1 });
  // Shapes the door never answers.
  bad({ ...fitEstimatedRow, replayId: id(7), outboxEventId: id(8) });
  bad({ ...fitRequestedRow, replayId: "x" });
  bad({ ...fitRefusalRow("prompt_retired"), scopeCount: 12 });
  bad({ ...fitEstimatedRow_as("prompt_retired") });
  bad({ ...fitEstimatedRow_as("actor_forbidden") });
  bad(fitCountsOnly("estimated"));
  bad(fitCountsOnly("nothing_to_replay"));
  bad({ ...fitEstimatedRow_as("nothing_to_replay") });
  bad(fitCountsOnly("requested"));
  bad({ ...fitReplayedRow, estimatedBatchCount: null });
  // An accepted maximum under the most calls is never a written replay, and is the refusal it is named.
  bad(fitRequestedRow, { ...fitRequest, acceptedMaxModelCalls: 31 });
  bad(fitReplayedRow, { ...fitRequest, acceptedMaxModelCalls: 31 });
  bad(fitEstimatedRow_as("estimate_exceeded"), fitRequest);
  bad(fitEstimatedRow_as("estimate_exceeded"), {
    ...fitRequest,
    acceptedMaxModelCalls: null,
  });
  bad(fitRefusalRow("estimate_exceeded"), {
    ...fitRequest,
    acceptedMaxModelCalls: null,
  });
});

test("a fit estimate that answers a replay, and a fit request that answers an estimate, are refused and rolled back", async () => {
  const estimate = fixture(fitRequestedRow);
  await assert.rejects(
    requestAutonomousFitJudgeReplay(
      config,
      "estimate",
      fitRequest,
      () => estimate.client,
    ),
    /failed/u,
  );
  assert.equal(estimate.statements.at(-2), "rollback");
  assert.equal(estimate.statements.at(-1), "end");
  const live = fixture(fitEstimatedRow);
  await assert.rejects(
    requestAutonomousFitJudgeReplay(
      config,
      "request",
      fitRequest,
      () => live.client,
    ),
    /failed/u,
  );
  assert.ok(!live.statements.includes("commit"));
  assert.equal(live.statements.at(-2), "rollback");
});

test("a fit door that throws rolls back and closes the client without saying why", async () => {
  const run = fixture(fitRequestedRow, true);
  await assert.rejects(
    requestAutonomousFitJudgeReplay(
      config,
      "request",
      fitRequest,
      () => run.client,
    ),
    /secret detail/u,
  );
  assert.equal(run.statements.at(-2), "rollback");
  assert.equal(run.statements.at(-1), "end");
});

test("the command prints a fit receipt as JSON and exits 0 only for a successful outcome", async () => {
  const estimate = cli({ file: JSON.stringify(fitFile) });
  assert.equal(
    await estimate.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  assert.equal(JSON.parse(estimate.out[0]!).outcome, "estimated");
  assert.equal(JSON.parse(estimate.out[0]!).estimatedMaxModelCalls, 32);
  assert.deepEqual(estimate.calls, [
    ["config", "local"],
    ["requestFit", "estimate", fitRequest],
  ]);
  for (const [outcome, row] of [
    ["requested", fitRequestedRow],
    ["replayed", fitReplayedRow],
  ] as const) {
    const done = cli({
      file: JSON.stringify(fitFile),
      fitReceipt: readAutonomousFitJudgeReplayReceipt(row, fitRequest),
    });
    assert.equal(
      await done.run([
        "request",
        "--environment",
        "staging",
        "--request-file",
        "a",
      ]),
      0,
    );
    assert.equal(JSON.parse(done.out[0]!).outcome, outcome);
  }
  const refused = cli({
    file: JSON.stringify(fitFile),
    fitReceipt: readAutonomousFitJudgeReplayReceipt(
      fitRefusalRow("brief_not_ready"),
      fitRequest,
    ),
  });
  assert.equal(
    await refused.run([
      "request",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    1,
  );
  assert.equal(JSON.parse(refused.out[0]!).outcome, "brief_not_ready");
});

test("the command refuses a fit request without an accepted maximum before any database call", async () => {
  const run = cli({
    file: JSON.stringify({ ...fitFile, acceptedMaxModelCalls: null }),
  });
  assert.equal(
    await run.run([
      "request",
      "--environment",
      "production",
      "--request-file",
      "a",
    ]),
    2,
  );
  assert.deepEqual(run.calls, []);
  assert.deepEqual(run.err, [autonomousJudgeReplayUsageMessage]);
  // The same file is a fine estimate.
  const estimate = cli({
    file: JSON.stringify({ ...fitFile, acceptedMaxModelCalls: null }),
  });
  assert.equal(
    await estimate.run([
      "estimate",
      "--environment",
      "production",
      "--request-file",
      "a",
    ]),
    0,
  );
  const bad = cli({ file: JSON.stringify({ ...fitFile, roleId: null }) });
  assert.equal(
    await bad.run([
      "estimate",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    2,
  );
  assert.deepEqual(bad.calls, []);
});

test("a fit failure prints one generic line and nothing the database said", async () => {
  const run = cli({
    file: JSON.stringify(fitFile),
    fitReceipt: new Error("secret detail"),
  });
  assert.equal(
    await run.run(["request", "--environment", "local", "--request-file", "a"]),
    1,
  );
  assert.deepEqual(run.out, []);
  assert.deepEqual(run.err, ["Autonomous judge replay command failed."]);
});

// The cube of the batch judge's report, and a fit block that agrees with it: twelve strong answers a Member
// approved, and two no answers a Member rejected, fourteen answers in all.
const fitReportRow = {
  ...reportRow,
  replayJson: {
    ...reportRow.replayJson,
    costMicroUsd: 90_000,
    kind: "fit",
    roleId: id(4),
    stopReason: null,
  },
};
const fitBlockJson = {
  brainChanged: 0,
  briefId: id(20),
  briefRoleBrainVersionId: id(21),
  cost: {
    averageMicroUsd: 6_428,
    calls: 16,
    cycleCapMicroUsd: 5_000_000,
    judgedPerCycleMax: 30,
    maxMicroUsd: 9_500,
    p90MicroUsd: 9_000,
    profiles: 14,
    totalMicroUsd: 90_000,
    unpricedCalls: 0,
  },
  inferred: [
    {
      count: 2,
      human: "rejected",
      inferredReadings: 1,
      mustHaveReadings: 4,
      replay: "no",
      withInferred: 1,
      withInferredMet: false,
    },
    {
      count: 12,
      human: "approved",
      inferredReadings: 0,
      mustHaveReadings: 24,
      replay: "strong",
      withInferred: 0,
      withInferredMet: false,
    },
  ],
  invalid: { approved: 0, byReason: [], rejected: 0 },
  turns: { one: 12, two: 2 },
};
const fitDoorRow = {
  comparisonJson: null,
  fitJson: fitBlockJson,
  outcome: "loaded",
};
const comparisonJson = [
  {
    count: 10,
    fit: "strong",
    human: "approved",
    population: "queue",
    prompt: "strong",
  },
  {
    count: 2,
    fit: "strong",
    human: "approved",
    population: "queue",
    prompt: "maybe",
  },
  {
    count: 2,
    fit: "no",
    human: "rejected",
    population: "queue",
    prompt: "strong",
  },
];

test("a fit report adds the fit judge's figures and the pass marks to the batch judge's scores", () => {
  const view = readAutonomousFitJudgeReplayReport(
    fitReportRow,
    fitDoorRow,
    id(7),
    null,
  );
  assert.equal(view.replay.kind, "fit");
  assert.equal(view.replay.learning, null);
  assert.equal(view.score.all.all.judged, 14);
  assert.equal(view.fit.brief.briefId, id(20));
  assert.deepEqual(view.fit.repair, {
    answers: 14,
    rate: { denominator: 14, kind: "rate", numerator: 2 },
    twoTurn: 2,
  });
  assert.deepEqual(view.fit.approvalsRejected.rate, {
    denominator: 12,
    kind: "rate",
    numerator: 0,
  });
  assert.equal(view.fit.comparison, null);
  assert.deepEqual(
    view.passMarks.map((entry) => [entry.mark, entry.status]),
    [
      ["approvals_rejected", "pass"],
      ["strong_over_maybe", "too_few"],
      ["replay_decisions", "too_few"],
    ],
  );
  const compared = readAutonomousFitJudgeReplayReport(
    fitReportRow,
    { ...fitDoorRow, comparisonJson },
    id(7),
    id(9),
  );
  assert.equal(compared.fit.comparison?.all.all.judged, 14);
});

test("a fit report that is not what the doors could produce is refused", () => {
  const bad = (
    change: Record<string, unknown>,
    compare: string | null = null,
    base: unknown = fitReportRow,
  ) =>
    assert.throws(
      () =>
        readAutonomousFitJudgeReplayReport(
          base,
          { ...fitDoorRow, ...change },
          id(7),
          compare,
        ),
      /failed/u,
      JSON.stringify(change),
    );
  const block = (change: Record<string, unknown>) => ({
    fitJson: { ...fitBlockJson, ...change },
  });
  bad({ outcome: "not_found" });
  bad({ outcome: "compare_not_found" });
  bad({ extra: 1 });
  bad({ fitJson: null });
  bad(block({ extra: 1 }));
  bad(block({ reason: "A reason that is text" }));
  bad(block({ turns: { one: 12, two: 3 } }));
  bad(block({ turns: { one: 12, two: 2, extra: 1 } }));
  bad(block({ briefId: "x" }));
  bad(block({ brainChanged: 15 }));
  bad(block({ brainChanged: -1 }));
  bad(block({ inferred: null }));
  bad(block({ inferred: [{ ...fitBlockJson.inferred[0]!, extra: 1 }] }));
  bad(block({ inferred: [{ ...fitBlockJson.inferred[0]!, replay: "great" }] }));
  bad(block({ inferred: [fitBlockJson.inferred[1]!] }));
  bad(
    block({
      inferred: [
        { ...fitBlockJson.inferred[0]!, count: 3 },
        fitBlockJson.inferred[1]!,
      ],
    }),
  );
  bad(
    block({
      invalid: {
        approved: 1,
        byReason: [{ count: 1, reason: "made_up" }],
        rejected: 0,
      },
    }),
  );
  bad(block({ invalid: { approved: 1, byReason: [], rejected: 0 } }));
  bad(block({ cost: { ...fitBlockJson.cost, extra: 1 } }));
  bad(block({ cost: { ...fitBlockJson.cost, profiles: 13 } }));
  bad(block({ cost: { ...fitBlockJson.cost, unpricedCalls: 17 } }));
  bad(block({ cost: { ...fitBlockJson.cost, p90MicroUsd: 10_000 } }));
  bad(block({ cost: { ...fitBlockJson.cost, averageMicroUsd: 1.5 } }));
  // A comparison is answered exactly when it was asked for, and is held to its own shape.
  bad({ comparisonJson }, null);
  bad({}, id(9));
  bad({ comparisonJson: {} }, id(9));
  bad({ comparisonJson: [{ ...comparisonJson[0]!, extra: 1 }] }, id(9));
  bad({ comparisonJson: [{ ...comparisonJson[0]!, fit: "great" }] }, id(9));
  bad(
    { comparisonJson: [{ ...comparisonJson[0]!, population: "all" }] },
    id(9),
  );
  // The batch judge's documents are held to their own rules, and the replay must be a fit replay.
  bad({}, null, reportRow);
  bad({}, null, {
    ...fitReportRow,
    replayJson: { ...fitReportRow.replayJson, learning: learningBlock },
  });
  bad({}, null, {
    ...fitReportRow,
    replayJson: { ...fitReportRow.replayJson, stopReason: "tired" },
  });
});

test("a fit report reads both doors in one read only transaction that is rolled back", async () => {
  const statements: string[] = [];
  const parameters: (readonly unknown[] | undefined)[] = [];
  const client = {
    connect: async () => undefined,
    end: async () => undefined,
    query: async (
      sql: string,
      values?: readonly unknown[],
    ): Promise<{ rows: Record<string, unknown>[] }> => {
      statements.push(sql);
      parameters.push(values);
      if (sql.includes("read_autonomous_sourcing_fit_judge_replay_report")) {
        return { rows: [{ ...fitDoorRow, comparisonJson }] };
      }
      return { rows: sql.includes("from private.") ? [fitReportRow] : [] };
    },
  };
  const view = await readAutonomousJudgeReplayReportFromDatabase(
    config,
    id(7),
    () => client,
    id(9),
  );
  assert.ok("fit" in view);
  assert.equal(statements[0], "begin read only");
  assert.ok(statements.includes("set local role provena_release_operator"));
  assert.equal(statements.at(-1), "rollback");
  assert.ok(!statements.includes("commit"));
  const fitCall = statements.findIndex((sql) =>
    sql.includes("read_autonomous_sourcing_fit_judge_replay_report"),
  );
  assert.deepEqual(parameters[fitCall], [id(7), id(9)]);

  // A batch judge replay reads the one door, and never asks the fit door.
  const asked: string[] = [];
  const prompt = await readAutonomousJudgeReplayReportFromDatabase(
    config,
    id(7),
    () => ({
      ...client,
      query: async (sql: string) => {
        asked.push(sql);
        return { rows: sql.includes("from private.") ? [reportRow] : [] };
      },
    }),
  );
  assert.ok(!("fit" in prompt));
  assert.ok(!asked.some((sql) => sql.includes("fit_judge_replay_report")));
});

test("a report file may name a replay to compare with, and the command refuses a comparison of another kind", async () => {
  assert.deepEqual(
    parseAutonomousJudgeReplayReportRequest({
      compareWithReplayId: id(9),
      replayId: id(7),
    }),
    { compareWithReplayId: id(9), replayId: id(7) },
  );
  for (const value of [
    { compareWithReplayId: "x", replayId: id(7) },
    { compareWithReplayId: id(9) },
    { compareWithReplayId: null, replayId: id(7) },
    { compareWithReplayId: id(9), extra: 1, replayId: id(7) },
  ]) {
    assert.equal(parseAutonomousJudgeReplayReportRequest(value), null);
  }
  const fit = readAutonomousFitJudgeReplayReport(
    fitReportRow,
    { ...fitDoorRow, comparisonJson },
    id(7),
    id(9),
  );
  const compared = cli({
    file: JSON.stringify({ compareWithReplayId: id(9), replayId: id(7) }),
    report: fit,
  });
  assert.equal(
    await compared.run([
      "report",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    0,
  );
  assert.deepEqual(compared.calls.at(-1), ["report", id(7), id(9)]);
  const printed = JSON.parse(compared.out[0]!);
  assert.equal(printed.fit.comparison.all.all.judged, 14);
  assert.equal(printed.passMarks.length, 3);

  const batch = readAutonomousJudgeReplayReport(reportRow, id(7));
  const refused = cli({
    file: JSON.stringify({ compareWithReplayId: id(9), replayId: id(7) }),
    report: batch,
  });
  assert.equal(
    await refused.run([
      "report",
      "--environment",
      "local",
      "--request-file",
      "a",
    ]),
    2,
  );
  assert.deepEqual(refused.out, []);
});

test("a fit report prints no profile, reason, quote or reading", () => {
  const view = readAutonomousFitJudgeReplayReport(
    fitReportRow,
    fitDoorRow,
    id(7),
    null,
  );
  const printed = JSON.stringify(view);
  for (const word of [
    "reason",
    "quote",
    "profileText",
    "fullName",
    "stillToCheck",
  ]) {
    assert.ok(!printed.includes(word), `${word} is not printed`);
  }
});
