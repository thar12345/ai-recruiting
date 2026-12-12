import assert from "node:assert/strict";
import test from "node:test";
import { assertNoPersonalData } from "@provena/testkit";
import {
  parseMarketHeadcountBackfillRequest,
  executeMarketHeadcountBackfill,
  runMarketHeadcountBackfillCli,
  type MarketHeadcountBackfillRequest,
} from "./market-headcount-backfill.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const inspect = {
  operation: "inspect",
  actorMemberId: id(1),
  actorAuthUserId: id(2),
} as const;
const confirm = {
  ...inspect,
  operation: "confirm",
  expectedCompanyCount: 42,
  creditCeiling: 84,
  idempotencyKey: id(5),
  correlationId: id(6),
} as const;
const refusalReceipt = {
  outcome: "actor_forbidden",
  companyCount: null,
  projectedCredits: null,
  projectedMicroUsd: null,
  companiesPerDay: null,
  projectedDays: null,
  uncertainCount: null,
  uncertainCompanyIds: null,
  requestId: null,
  jobId: null,
  outboxEventId: null,
  replayed: false,
} as const;
const inspectedReceipt = {
  ...refusalReceipt,
  outcome: "inspected",
  companyCount: 42,
  projectedCredits: "84",
  projectedMicroUsd: "25200000",
  companiesPerDay: 66,
  projectedDays: 1,
  uncertainCount: 2,
  uncertainCompanyIds: [id(11), id(12)],
} as const;
const createdReceipt = {
  ...refusalReceipt,
  outcome: "created",
  companyCount: 42,
  projectedCredits: "84",
  projectedMicroUsd: "25200000",
  companiesPerDay: 66,
  projectedDays: 1,
  requestId: id(7),
  jobId: id(8),
  outboxEventId: id(9),
} as const;
const replayedReceipt = {
  ...refusalReceipt,
  outcome: "replayed",
  companyCount: 42,
  requestId: id(7),
  jobId: id(8),
  outboxEventId: id(9),
  replayed: true,
} as const;
const countedRefusal = {
  ...refusalReceipt,
  outcome: "count_mismatch",
  companyCount: 40,
  projectedCredits: "80",
  projectedMicroUsd: "24000000",
  companiesPerDay: 66,
  projectedDays: 1,
} as const;

function fixture(result: unknown = createdReceipt) {
  const statements: string[] = [];
  const parameters: (readonly unknown[])[] = [];
  return {
    statements,
    parameters,
    client: {
      connect: async () => {
        statements.push("connect");
      },
      end: async () => {
        statements.push("end");
      },
      query: async (sql: string, values?: readonly unknown[]) => {
        statements.push(sql);
        if (values) parameters.push(values);
        return { rows: sql.includes("from private.") ? [result] : [] };
      },
    },
  };
}

test("a request takes exact keys, identifiers and a count and ceiling in range", () => {
  assert.deepEqual(parseMarketHeadcountBackfillRequest(inspect), inspect);
  assert.deepEqual(parseMarketHeadcountBackfillRequest(confirm), confirm);
  assert.deepEqual(
    parseMarketHeadcountBackfillRequest({
      ...confirm,
      expectedCompanyCount: 10_000,
      creditCeiling: 20_000,
    }),
    { ...confirm, expectedCompanyCount: 10_000, creditCeiling: 20_000 },
  );
  assert.deepEqual(
    parseMarketHeadcountBackfillRequest({
      ...confirm,
      expectedCompanyCount: 1,
      creditCeiling: 1,
    }),
    { ...confirm, expectedCompanyCount: 1, creditCeiling: 1 },
  );
  for (const bad of [
    null,
    [],
    "inspect",
    { ...inspect, operation: "retry" },
    { ...inspect, actorMemberId: "string" },
    { ...inspect, actorAuthUserId: undefined },
    { ...inspect, companyId: id(3) },
    { ...inspect, expectedCompanyCount: 42 },
    { ...confirm, expectedCompanyCount: undefined },
    { ...confirm, expectedCompanyCount: 0 },
    { ...confirm, expectedCompanyCount: 10_001 },
    { ...confirm, expectedCompanyCount: 4.5 },
    { ...confirm, expectedCompanyCount: "42" },
    { ...confirm, creditCeiling: undefined },
    { ...confirm, creditCeiling: 0 },
    { ...confirm, creditCeiling: 20_001 },
    { ...confirm, creditCeiling: 1.5 },
    { ...confirm, creditCeiling: Number.MAX_SAFE_INTEGER + 1 },
    { ...confirm, creditCeiling: null },
    { ...confirm, idempotencyKey: undefined },
    { ...confirm, idempotencyKey: "key" },
    { ...confirm, correlationId: undefined },
    { ...confirm, companyName: "Synthetic Co" },
  ])
    assert.equal(parseMarketHeadcountBackfillRequest(bad), null);
});

test("inspection is a read-only transaction that is rolled back and carries no confirm intent", async () => {
  const f = fixture(inspectedReceipt);
  const result = await executeMarketHeadcountBackfill(f.client, inspect);
  assert.deepEqual(result, inspectedReceipt);
  assert.deepEqual(f.statements.slice(0, 5), [
    "connect",
    "begin read only",
    "set local statement_timeout = '10s'",
    "set local lock_timeout = '2s'",
    "set local role provena_release_operator",
  ]);
  assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  assert.equal(f.statements.includes("commit"), false);
  assert.deepEqual(f.parameters, [
    [id(1), id(2), null, null, null, null, false],
  ]);
});

test("confirmation uses the restricted operator role, maps every argument and commits", async () => {
  const f = fixture();
  assert.deepEqual(
    await executeMarketHeadcountBackfill(f.client, confirm),
    createdReceipt,
  );
  assert.deepEqual(f.statements.slice(0, 5), [
    "connect",
    "begin",
    "set local statement_timeout = '10s'",
    "set local lock_timeout = '2s'",
    "set local role provena_release_operator",
  ]);
  assert.deepEqual(f.parameters, [[id(1), id(2), 42, 84, id(5), id(6), true]]);
  assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
});

test("a replay answers the same identifiers and a refusal after the key is committed", async () => {
  const replay = fixture(replayedReceipt);
  assert.deepEqual(
    await executeMarketHeadcountBackfill(replay.client, confirm),
    replayedReceipt,
  );
  assert.equal(replay.statements.at(-2), "commit");
  for (const outcome of [
    "count_mismatch",
    "nothing_to_backfill",
    "active_request_exists",
  ] as const) {
    const f = fixture({ ...countedRefusal, outcome });
    assert.equal(
      (await executeMarketHeadcountBackfill(f.client, confirm)).outcome,
      outcome,
    );
    assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
  }
  for (const outcome of [
    "actor_forbidden",
    "invalid_request",
    "idempotency_conflict",
  ] as const) {
    const f = fixture({ ...refusalReceipt, outcome });
    assert.equal(
      (await executeMarketHeadcountBackfill(f.client, confirm)).outcome,
      outcome,
    );
  }
});

test("the uncertain companies come back as identifiers and a count, at most one hundred", async () => {
  const ids = Array.from({ length: 100 }, (_, index) => id(1000 + index));
  const f = fixture({
    ...inspectedReceipt,
    uncertainCount: 130,
    uncertainCompanyIds: ids,
  });
  const result = await executeMarketHeadcountBackfill(f.client, inspect);
  assert.equal(result.uncertainCount, 130);
  assert.deepEqual(result.uncertainCompanyIds, ids);
  const none = fixture({
    ...inspectedReceipt,
    uncertainCount: 0,
    uncertainCompanyIds: [],
  });
  assert.deepEqual(
    (await executeMarketHeadcountBackfill(none.client, inspect))
      .uncertainCompanyIds,
    [],
  );
});

test("malformed or content-bearing receipts roll back before they can be printed", async () => {
  const cases: readonly [MarketHeadcountBackfillRequest, unknown, string][] = [
    [confirm, { ...createdReceipt, companyName: "Synthetic Co" }, "extra key"],
    [
      confirm,
      { ...createdReceipt, uncertainCompanyIds: [id(11)] },
      "extra ids",
    ],
    [
      confirm,
      Object.fromEntries(
        Object.entries(createdReceipt).filter(([key]) => key !== "replayed"),
      ),
      "missing key",
    ],
    [confirm, { ...createdReceipt, outcome: "unknown" }, "unknown outcome"],
    [confirm, { ...createdReceipt, outcome: "inspected" }, "inspected confirm"],
    [confirm, { ...createdReceipt, companyCount: 41 }, "count not as expected"],
    [confirm, { ...createdReceipt, requestId: null }, "no request id"],
    [confirm, { ...createdReceipt, jobId: "job" }, "bad job id"],
    [confirm, { ...createdReceipt, outboxEventId: null }, "no outbox id"],
    [confirm, { ...createdReceipt, projectedCredits: null }, "no credits"],
    [
      confirm,
      { ...createdReceipt, projectedCredits: "8.4" },
      "decimal credits",
    ],
    [confirm, { ...createdReceipt, projectedMicroUsd: "-1" }, "negative usd"],
    [confirm, { ...createdReceipt, companiesPerDay: -1 }, "negative per day"],
    [confirm, { ...createdReceipt, companyCount: 4.2 }, "fractional count"],
    [confirm, { ...createdReceipt, uncertainCount: 1 }, "uncertain on created"],
    [confirm, { ...createdReceipt, replayed: true }, "created but replayed"],
    [confirm, { ...replayedReceipt, replayed: false }, "replayed flag"],
    [confirm, { ...replayedReceipt, companyCount: 41 }, "replay count"],
    [confirm, { ...replayedReceipt, jobId: null }, "replay without job"],
    [confirm, { ...replayedReceipt, projectedCredits: "84" }, "replay figures"],
    [confirm, { ...countedRefusal, requestId: id(7) }, "refusal with request"],
    [confirm, { ...countedRefusal, projectedCredits: null }, "refusal figures"],
    [confirm, { ...countedRefusal, companyCount: null }, "refusal count"],
    [confirm, { ...refusalReceipt, companyCount: 1 }, "forbidden with count"],
    [
      confirm,
      { ...refusalReceipt, outcome: "invalid_request", jobId: id(8) },
      "refusal job",
    ],
    [confirm, { ...refusalReceipt, replayed: true }, "refusal replayed"],
    [inspect, { ...inspectedReceipt, outcome: "created" }, "created inspect"],
    [
      inspect,
      { ...inspectedReceipt, outcome: "count_mismatch" },
      "refusal inspect",
    ],
    [
      inspect,
      { ...inspectedReceipt, requestId: id(7) },
      "inspect with request",
    ],
    [
      inspect,
      { ...inspectedReceipt, uncertainCount: null },
      "no uncertain count",
    ],
    [inspect, { ...inspectedReceipt, uncertainCompanyIds: null }, "no ids"],
    [
      inspect,
      { ...inspectedReceipt, uncertainCompanyIds: [id(11)] },
      "ids short",
    ],
    [
      inspect,
      { ...inspectedReceipt, uncertainCompanyIds: [id(11), id(11)] },
      "ids repeated",
    ],
    [
      inspect,
      { ...inspectedReceipt, uncertainCompanyIds: [id(11), "name"] },
      "id text",
    ],
    [
      inspect,
      { ...inspectedReceipt, projectedCredits: null },
      "inspect figures",
    ],
    [
      inspect,
      {
        ...inspectedReceipt,
        uncertainCount: 101,
        uncertainCompanyIds: Array.from({ length: 101 }, (_, i) =>
          id(2000 + i),
        ),
      },
      "more than one hundred ids",
    ],
    [inspect, { ...inspectedReceipt, replayed: true }, "inspect replayed"],
    [inspect, { ...refusalReceipt, jobId: id(8) }, "forbidden with job"],
    [inspect, "private text", "not a row"],
    [inspect, null, "null row"],
  ];
  for (const [request, row, label] of cases) {
    const f = fixture(row);
    await assert.rejects(
      executeMarketHeadcountBackfill(f.client, request),
      /^Error: Invalid headcount backfill receipt\.$/u,
      label,
    );
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"], label);
    assert.equal(f.statements.includes("commit"), false, label);
  }
});

test("zero rows and several rows are refused and rolled back", async () => {
  for (const rows of [[], [createdReceipt, createdReceipt]]) {
    const f = fixture();
    f.client.query = async (sql: string) => {
      f.statements.push(sql);
      return { rows: sql.includes("from private.") ? rows : [] };
    };
    await assert.rejects(
      executeMarketHeadcountBackfill(f.client, confirm),
      /^Error: Invalid headcount backfill receipt\.$/u,
    );
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
});

test("an invalid request never reaches the database", async () => {
  const f = fixture();
  await assert.rejects(
    executeMarketHeadcountBackfill(f.client, {
      ...confirm,
      creditCeiling: 20_001,
    }),
    /^Error: Invalid headcount backfill request\.$/u,
  );
  assert.deepEqual(f.statements, []);
});

test("transport errors are rolled back and never expose the underlying cause", async () => {
  const f = fixture();
  const original = f.client.query;
  f.client.query = async (sql, values) => {
    if (sql.includes("from private.")) throw new Error("private driver detail");
    return original(sql, values);
  };
  const output: string[] = [];
  assert.equal(
    await runMarketHeadcountBackfillCli(["production", "request.json"], {
      loadConfig: () => ({ environment: "production", directUrl: "unused" }),
      execute: (_, request) =>
        executeMarketHeadcountBackfill(f.client, request),
      readRequest: () => JSON.stringify(confirm),
      stdout: (text) => output.push(text),
      stderr: (text) => output.push(text),
    }),
    1,
  );
  assert.deepEqual(output, ["Market headcount backfill operation failed."]);
  assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
});

function cliDependencies(
  overrides: Partial<Parameters<typeof runMarketHeadcountBackfillCli>[1]> = {},
) {
  const output: string[] = [];
  const reads = { target: 0, request: [] as MarketHeadcountBackfillRequest[] };
  return {
    output,
    reads,
    dependencies: {
      loadConfig: () => {
        reads.target++;
        return { environment: "local" as const, directUrl: "unused" };
      },
      execute: async (_: unknown, input: MarketHeadcountBackfillRequest) => {
        reads.request.push(input);
        return countedRefusal;
      },
      readRequest: () => JSON.stringify(confirm),
      stdout: (text: string) => output.push(text),
      stderr: (text: string) => output.push(text),
      ...overrides,
    },
  };
}

test("the CLI validates the request before it reads the target and reports refusals as failures", async () => {
  const bad = cliDependencies({ readRequest: () => '{"unexpected":"input"}' });
  assert.equal(
    await runMarketHeadcountBackfillCli(
      ["local", "request.json"],
      bad.dependencies,
    ),
    1,
  );
  assert.equal(bad.reads.target, 0);
  assert.deepEqual(bad.output, ["Market headcount backfill operation failed."]);

  const refused = cliDependencies();
  assert.equal(
    await runMarketHeadcountBackfillCli(
      ["local", "request.json"],
      refused.dependencies,
    ),
    1,
  );
  assert.deepEqual(refused.reads.request, [confirm]);
  assert.equal(refused.reads.target, 1);
  assert.deepEqual(JSON.parse(refused.output[0]!), countedRefusal);
});

test("the CLI exits zero for inspected, created and replayed and prints their receipt", async () => {
  for (const receipt of [inspectedReceipt, createdReceipt, replayedReceipt]) {
    const run = cliDependencies({ execute: async () => receipt });
    assert.equal(
      await runMarketHeadcountBackfillCli(
        ["local", "request.json"],
        run.dependencies,
      ),
      0,
    );
    assert.deepEqual(run.output, [JSON.stringify(receipt)]);
    assert.deepEqual(JSON.parse(run.output[0]!), receipt);
    assertNoPersonalData("operator output", JSON.parse(run.output[0]!));
  }
});

test("the CLI bounds the request at 4 KiB and rejects unknown targets and extra arguments", async () => {
  const padded = JSON.stringify(inspect).padEnd(4_097, " ");
  const large = cliDependencies({ readRequest: () => padded });
  assert.equal(
    await runMarketHeadcountBackfillCli(
      ["local", "request.json"],
      large.dependencies,
    ),
    1,
  );
  assert.equal(large.reads.target, 0);
  const atBound = cliDependencies({
    readRequest: () => JSON.stringify(inspect).padEnd(4_096, " "),
    execute: async () => inspectedReceipt,
  });
  assert.equal(
    await runMarketHeadcountBackfillCli(
      ["local", "request.json"],
      atBound.dependencies,
    ),
    0,
  );
  for (const args of [
    [],
    ["local"],
    ["local", "request.json", "extra"],
    ["development", "request.json"],
  ]) {
    const usage = cliDependencies();
    assert.equal(
      await runMarketHeadcountBackfillCli(args, usage.dependencies),
      2,
    );
    assert.deepEqual(usage.output, [
      "Usage: market-headcount-backfill <local|staging|production> <request.json>",
    ]);
    assert.equal(usage.reads.target, 0);
  }
});
