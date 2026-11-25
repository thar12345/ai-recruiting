import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  autonomousJudgeReplayUsageMessage,
  parseAutonomousJudgeReplayArguments,
  parseAutonomousJudgeReplayReportRequest,
  parseAutonomousJudgeReplayRequest,
  readAutonomousJudgeReplayReceipt,
  readAutonomousJudgeReplayReport,
  readAutonomousJudgeReplayReportFromDatabase,
  requestAutonomousJudgeReplay,
  runAutonomousJudgeReplayCli,
  type AutonomousJudgeReplayReceipt,
  type AutonomousJudgeReplayRequest,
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
        readReport: async (_config, replayId) => {
          calls.push(["report", replayId]);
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
