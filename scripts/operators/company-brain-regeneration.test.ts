import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCompanyBrainRegenerationRequest,
  executeCompanyBrainRegeneration,
  runCompanyBrainRegenerationCli,
  type CompanyBrainRegenerationRequest,
} from "./company-brain-regeneration.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const inspect = {
  operation: "inspect",
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  companyId: id(3),
} as const;
const regenerate = {
  ...inspect,
  operation: "regenerate",
  expectedCurrentVersionId: id(4),
  expectedLockVersion: 2,
  idempotencyKey: id(5),
  correlationId: id(6),
  confirmReplaceAllSections: true,
} as const;
const receipt = {
  outcome: "created",
  companyBrainId: id(7),
  currentVersionId: id(4),
  lockVersion: "2",
  jobId: id(8),
  outboxEventId: id(9),
  replayed: false,
} as const;

function fixture(result: unknown = receipt) {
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

test("full replacement requires explicit consent, exact identifiers and a safe version", () => {
  assert.equal(parseCompanyBrainRegenerationRequest(regenerate) !== null, true);
  for (const bad of [
    { ...regenerate, confirmReplaceAllSections: false },
    { ...regenerate, confirmReplaceAllSections: undefined },
    { ...regenerate, expectedCurrentVersionId: undefined },
    { ...regenerate, expectedLockVersion: -1 },
    { ...regenerate, expectedLockVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...regenerate, companyId: "string" },
    { ...regenerate, oldBrainText: "sensitive" },
    { ...inspect, confirmReplaceAllSections: true },
  ])
    assert.equal(parseCompanyBrainRegenerationRequest(bad) !== null, false);
});

test("inspection is a read-only transaction with no replacement intent", async () => {
  const f = fixture({
    ...receipt,
    outcome: "inspected",
    jobId: null,
    outboxEventId: null,
  });
  const result = await executeCompanyBrainRegeneration(f.client, inspect);
  assert.equal(result.outcome, "inspected");
  assert.ok(f.statements.includes("begin read only"));
  assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  assert.deepEqual(f.parameters[0], [
    id(1),
    id(2),
    id(3),
    null,
    null,
    null,
    null,
    false,
  ]);
});

test("regeneration uses the restricted operator role and binds the reviewed snapshot", async () => {
  const f = fixture();
  assert.deepEqual(
    await executeCompanyBrainRegeneration(f.client, regenerate),
    receipt,
  );
  assert.ok(f.statements.includes("set local role provena_release_operator"));
  assert.deepEqual(f.parameters[0], [
    id(1),
    id(2),
    id(3),
    id(4),
    2,
    id(5),
    id(6),
    true,
  ]);
  assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
});

test("malformed or content-bearing receipts roll back before they can be printed", async () => {
  for (const row of [
    { ...receipt, body: "private text" },
    { ...receipt, outcome: "unknown" },
    { ...receipt, currentVersionId: null },
    { ...receipt, currentVersionId: id(999) },
    { ...receipt, lockVersion: "3" },
    { ...receipt, jobId: null },
    { ...receipt, lockVersion: "9007199254740992" },
    { ...receipt, replayed: true },
    { ...receipt, outcome: "inspected" },
  ]) {
    const f = fixture(row);
    await assert.rejects(executeCompanyBrainRegeneration(f.client, regenerate));
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
    assert.equal(f.statements.includes("commit"), false);
  }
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
    await runCompanyBrainRegenerationCli(["production", "request.json"], {
      loadConfig: () => ({ environment: "production", directUrl: "unused" }),
      execute: (_, request) =>
        executeCompanyBrainRegeneration(f.client, request),
      readRequest: () => JSON.stringify(regenerate),
      stdout: (text) => output.push(text),
      stderr: (text) => output.push(text),
    }),
    1,
  );
  assert.deepEqual(output, ["Company Brain regeneration operation failed."]);
  assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
});

test("CLI validates requests before target access and reports refusals as failures", async () => {
  let targetReads = 0;
  let request: CompanyBrainRegenerationRequest | undefined;
  const output: string[] = [];
  const dependencies = {
    loadConfig: () => {
      targetReads++;
      return { environment: "local" as const, directUrl: "unused" };
    },
    execute: async (_: unknown, input: CompanyBrainRegenerationRequest) => {
      request = input;
      return {
        ...receipt,
        outcome: "conflict" as const,
        companyBrainId: null,
        currentVersionId: null,
        lockVersion: null,
        jobId: null,
        outboxEventId: null,
      };
    },
    readRequest: () => JSON.stringify(regenerate),
    stdout: (text: string) => output.push(text),
    stderr: (text: string) => output.push(text),
  };
  assert.equal(
    await runCompanyBrainRegenerationCli(["local", "request.json"], {
      ...dependencies,
      readRequest: () => '{"unexpected":"input"}',
    }),
    1,
  );
  assert.equal(targetReads, 0);
  assert.equal(
    await runCompanyBrainRegenerationCli(
      ["local", "request.json"],
      dependencies,
    ),
    1,
  );
  assert.deepEqual(request, regenerate);
  assert.equal(targetReads, 1);
  assert.equal(JSON.parse(output[1]!).outcome, "conflict");
});
