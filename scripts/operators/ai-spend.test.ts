import assert from "node:assert/strict";
import test from "node:test";
import {
  parseAiSpendRequest,
  readAiSpend,
  runAiSpendCli,
  type AiSpendReport,
} from "./ai-spend.js";

const member = "00000000-0000-4000-8000-000000000001";
const row = {
  calculatedMicroUsd: "43000",
  calculatedRuns: "2",
  capability: "agent_chat_turn",
  day: "2026-11-13",
  memberId: member,
  model: "gpt-6-sol",
  unknownRuns: "5",
  unpricedRuns: "1",
  unrecordedRuns: "0",
};

function fixture(rows: readonly unknown[] = [row]) {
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
      query: async (sql: string, values?: readonly unknown[]) => {
        statements.push(sql);
        if (values) parameters.push(values);
        return { rows: sql.includes("from private.") ? rows : [] };
      },
    },
  };
}

test("accepts a real, ordered range of at most 93 days", () => {
  assert.deepEqual(
    parseAiSpendRequest({ from: "2026-01-01", through: "2026-04-03" }),
    { from: "2026-01-01", through: "2026-04-03" },
  );
  assert.deepEqual(
    parseAiSpendRequest({ from: "2026-11-13", through: "2026-11-13" }),
    { from: "2026-11-13", through: "2026-11-13" },
  );
  for (const range of [
    { from: "2026-01-01", through: "2026-04-04" },
    { from: "2026-11-14", through: "2026-11-13" },
    { from: "2026-02-30", through: "2026-03-01" },
    { from: "2026-1-1", through: "2026-03-01" },
    { from: "nope", through: "2026-03-01" },
  ])
    assert.equal(parseAiSpendRequest(range), null, JSON.stringify(range));
});

test("reads in one read-only transaction as the release operator and rolls back", async () => {
  const { client, parameters, statements } = fixture();
  const report = await readAiSpend(client, {
    from: "2026-11-13",
    through: "2026-11-13",
  });
  assert.deepEqual(report, {
    from: "2026-11-13",
    rows: [
      {
        calculatedMicroUsd: 43_000,
        calculatedRuns: 2,
        capability: "agent_chat_turn",
        day: "2026-11-13",
        memberId: member,
        model: "gpt-6-sol",
        unknownRuns: 5,
        unpricedRuns: 1,
        unrecordedRuns: 0,
      },
    ],
    through: "2026-11-13",
  });
  assert.equal(statements[0], "connect");
  assert.equal(statements[1], "begin read only");
  assert.ok(statements.includes("set local role provena_release_operator"));
  assert.ok(
    statements.some((statement) =>
      statement.includes(
        "private.read_ai_spend_by_member_day($1::date, $2::date)",
      ),
    ),
  );
  assert.deepEqual(parameters, [["2026-11-13", "2026-11-13"]]);
  assert.equal(statements.at(-2), "rollback");
  assert.equal(statements.at(-1), "end");
  assert.equal(
    statements.some((statement) =>
      /\b(?:insert|update|delete|commit)\b/iu.test(statement),
    ),
    false,
  );
});

test("reports a system capability under a null Member", async () => {
  const { client } = fixture([{ ...row, memberId: null }]);
  const report = await readAiSpend(client, {
    from: "2026-11-13",
    through: "2026-11-13",
  });
  assert.equal(report.rows[0]?.memberId, null);
});

test("refuses a bad request without connecting", async () => {
  const { client, statements } = fixture();
  await assert.rejects(
    readAiSpend(client, { from: "2026-01-01", through: "2026-12-31" }),
    /Invalid AI spend request/u,
  );
  assert.deepEqual(statements, []);
});

test("fails closed on a row that is not exactly the documented shape", async () => {
  for (const bad of [
    { ...row, extra: "x" },
    { ...row, memberId: "not-a-uuid" },
    { ...row, calculatedMicroUsd: "-1" },
    { ...row, calculatedMicroUsd: "1.5" },
    { ...row, calculatedMicroUsd: "9007199254740993" },
    { ...row, day: "2026-02-30" },
    { ...row, model: "" },
    "nope",
  ]) {
    const { client, statements } = fixture([bad]);
    await assert.rejects(
      readAiSpend(client, { from: "2026-11-13", through: "2026-11-13" }),
      /Invalid AI spend row/u,
    );
    assert.equal(statements.at(-1), "end");
    assert.ok(statements.includes("rollback"));
  }
});

test("the command line prints the report and keeps failures generic", async () => {
  const out: string[] = [];
  const err: string[] = [];
  const report: AiSpendReport = {
    from: "2026-11-13",
    rows: [],
    through: "2026-11-13",
  };
  const base = {
    loadConfig: (() => ({ directUrl: "postgres://synthetic" })) as never,
    stderr: (text: string) => err.push(text),
    stdout: (text: string) => out.push(text),
  };
  assert.equal(
    await runAiSpendCli(
      ["local", "--from", "2026-11-13", "--through", "2026-11-13"],
      { ...base, execute: async () => report },
    ),
    0,
  );
  assert.deepEqual(out, [JSON.stringify(report)]);
  assert.equal(
    await runAiSpendCli(
      ["local", "--from", "2026-01-01", "--through", "2026-12-31"],
      { ...base, execute: async () => report },
    ),
    2,
  );
  assert.equal(
    await runAiSpendCli(
      ["elsewhere", "--from", "2026-11-13", "--through", "2026-11-13"],
      {
        ...base,
        execute: async () => report,
      },
    ),
    2,
  );
  assert.equal(
    await runAiSpendCli(
      ["staging", "--from", "2026-11-13", "--through", "2026-11-13"],
      {
        ...base,
        execute: async () => {
          throw new Error("password=secret host=db.internal");
        },
      },
    ),
    1,
  );
  assert.equal(err.at(-1), "AI spend read failed.");
  assert.equal(err.join("\n").includes("secret"), false);
});
