import assert from "node:assert/strict";
import test from "node:test";

import {
  bootstrapMember,
  loadMemberBootstrapConfig,
  memberBootstrapClientConfig,
  normalizeBootstrapEmail,
  parseMemberBootstrapArguments,
  runMemberBootstrapCli,
  type MemberBootstrapConfig,
} from "./bootstrap.js";

const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const stagingProjectRef = "abcdefghijklmnopqrst";
const productionProjectRef = "bcdefghijklmnopqrstu";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const productionHostedUrl =
  "postgresql://postgres.bcdefghijklmnopqrstu:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const hostedProjectConfiguration = {
  PRODUCTION_SUPABASE_PROJECT_REF: productionProjectRef,
  STAGING_SUPABASE_PROJECT_REF: stagingProjectRef,
  SUPABASE_REGION: "us-east-1",
} as const;
const approvedProductionEnvironment = {
  ...hostedProjectConfiguration,
  DIRECT_URL: productionHostedUrl,
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/production-release",
  GITHUB_REPOSITORY: "provena-eng/provena-os",
  PROVENA_GITHUB_ENVIRONMENT: "production",
  SUPABASE_PROJECT_REF: productionProjectRef,
} as const;

test("normalizes one validated Google account email", () => {
  assert.equal(
    normalizeBootstrapEmail("  Operator.Name+Auth@Example.COM "),
    "operator.name+auth@example.com",
  );
  for (const invalid of [
    "",
    "missing-at.example.com",
    "a@b",
    "a b@example.com",
  ]) {
    assert.throws(() => normalizeBootstrapEmail(invalid));
  }
});

test("accepts only explicit email and environment flags", () => {
  assert.deepEqual(
    parseMemberBootstrapArguments([
      "--email",
      "OWNER@EXAMPLE.COM",
      "--environment",
      "staging",
    ]),
    { email: "owner@example.com", environment: "staging" },
  );
  assert.deepEqual(
    parseMemberBootstrapArguments([
      "--",
      "--environment",
      "local",
      "--email",
      "owner@example.com",
    ]),
    { email: "owner@example.com", environment: "local" },
  );
  for (const invalid of [
    [],
    ["--email", "owner@example.com"],
    ["--email", "owner@example.com", "--environment", "preview"],
    ["--email", "owner@example.com", "--email", "other@example.com"],
  ]) {
    assert.equal(parseMemberBootstrapArguments(invalid), undefined);
  }
});

test("validates the owner target and gates production to its protected workflow", () => {
  assert.deepEqual(
    loadMemberBootstrapConfig("local", { DIRECT_URL: localUrl }),
    {
      directUrl: localUrl,
      environment: "local",
    },
  );
  assert.deepEqual(
    loadMemberBootstrapConfig("staging", {
      ...hostedProjectConfiguration,
      DIRECT_URL: hostedUrl,
      SUPABASE_PROJECT_REF: stagingProjectRef,
    }),
    { directUrl: hostedUrl, environment: "staging" },
  );

  assert.throws(() =>
    loadMemberBootstrapConfig("production", { DIRECT_URL: hostedUrl }),
  );
  assert.deepEqual(
    loadMemberBootstrapConfig("production", approvedProductionEnvironment),
    { directUrl: productionHostedUrl, environment: "production" },
  );

  for (const unsafe of [
    "postgresql://postgres:secret@example.com:5432/postgres?sslmode=require",
    hostedUrl.replace("sslmode=require", "sslmode=disable"),
    hostedUrl.replace(":5432/", ":6543/"),
  ]) {
    assert.throws(() =>
      loadMemberBootstrapConfig("staging", {
        ...hostedProjectConfiguration,
        DIRECT_URL: unsafe,
        SUPABASE_PROJECT_REF: stagingProjectRef,
      }),
    );
  }

  for (const unsafeConfiguration of [
    {
      ...hostedProjectConfiguration,
      SUPABASE_REGION: "ca-central-1",
    },
    {
      ...hostedProjectConfiguration,
      STAGING_SUPABASE_PROJECT_REF: undefined,
    },
    {
      ...hostedProjectConfiguration,
      PRODUCTION_SUPABASE_PROJECT_REF: undefined,
    },
    {
      ...hostedProjectConfiguration,
      PRODUCTION_SUPABASE_PROJECT_REF: stagingProjectRef,
    },
    {
      ...hostedProjectConfiguration,
      STAGING_SUPABASE_PROJECT_REF: "not-a-project-ref",
    },
  ]) {
    assert.throws(() =>
      loadMemberBootstrapConfig("staging", {
        ...unsafeConfiguration,
        DIRECT_URL: hostedUrl,
        SUPABASE_PROJECT_REF: stagingProjectRef,
      }),
    );
  }

  assert.throws(() =>
    loadMemberBootstrapConfig("staging", {
      ...hostedProjectConfiguration,
      DIRECT_URL: hostedUrl,
      SUPABASE_PROJECT_REF: productionProjectRef,
    }),
  );
});

test("cannot relabel a production target as staging", () => {
  assert.throws(() =>
    loadMemberBootstrapConfig("staging", approvedProductionEnvironment),
  );
});

test("requires every protected production workflow gate", () => {
  for (const unsafeGate of [
    { GITHUB_ACTIONS: "false" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_REF: "refs/heads/feature" },
    { GITHUB_REPOSITORY: "example/fork" },
    { PROVENA_GITHUB_ENVIRONMENT: "staging" },
  ]) {
    assert.throws(() =>
      loadMemberBootstrapConfig("production", {
        ...approvedProductionEnvironment,
        ...unsafeGate,
      }),
    );
  }
});

test("uses the reviewed TLS projection only for hosted connections", () => {
  const hostedConfig = memberBootstrapClientConfig(hostedUrl);
  assert.equal(hostedConfig.application_name, "provena_member_bootstrap");
  assert.equal(hostedConfig.connectionTimeoutMillis, 10_000);
  assert.equal(hostedConfig.query_timeout, 30_000);
  assert.equal(
    hostedConfig.connectionString,
    hostedUrl.replace("?sslmode=require", ""),
  );
  assert.equal(typeof hostedConfig.ssl, "object");
  if (typeof hostedConfig.ssl !== "object") assert.fail("missing hosted TLS");
  assert.equal(hostedConfig.ssl.rejectUnauthorized, true);
  assert.match(String(hostedConfig.ssl.ca), /BEGIN CERTIFICATE/u);

  const localConfig = memberBootstrapClientConfig(localUrl);
  assert.equal(localConfig.connectionString, localUrl);
  assert.equal(localConfig.ssl, undefined);
});

test("calls only the protected bootstrap function with a parameterized email", async () => {
  const calls: Array<{
    readonly parameters: readonly unknown[] | undefined;
    readonly statement: string;
  }> = [];
  const config: MemberBootstrapConfig = {
    directUrl: hostedUrl,
    environment: "staging",
  };
  await bootstrapMember(config, " Owner@Example.com ", (connectionString) => {
    assert.equal(connectionString, hostedUrl);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement, parameters) => {
        calls.push({ parameters, statement });
        return statement.includes("private.bootstrap_member")
          ? {
              rows: [{ member_id: "123e4567-e89b-42d3-a456-426614174000" }],
            }
          : { rows: [] };
      },
    };
  });

  assert.deepEqual(
    calls.map(({ statement }) => statement),
    [
      "begin",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      `select member.member_id::text as member_id
       from private.bootstrap_member($1::extensions.citext)
         as member(member_id)`,
      "commit",
    ],
  );
  assert.deepEqual(calls.at(-2)?.parameters, ["owner@example.com"]);
  assert.equal(
    calls.some(({ statement }) => statement.includes("owner@example.com")),
    false,
  );
});

test("rolls back and maps failures to fixed credential-free output", async () => {
  const queries: string[] = [];
  const config: MemberBootstrapConfig = {
    directUrl: hostedUrl,
    environment: "staging",
  };
  await assert.rejects(
    bootstrapMember(config, "owner@example.com", () => ({
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement) => {
        queries.push(statement);
        if (statement.includes("private.bootstrap_member")) {
          throw new Error("owner-secret owner@example.com");
        }
        return { rows: [] };
      },
    })),
  );
  assert.equal(queries.at(-1), "rollback");

  const output: string[] = [];
  assert.equal(
    await runMemberBootstrapCli(
      ["--email", "owner@example.com", "--environment", "staging"],
      {
        bootstrap: async () => {
          throw new Error("owner-secret owner@example.com");
        },
        loadConfig: () => config,
        stderr: (message) => output.push(message),
        stdout: (message) => output.push(message),
      },
    ),
    1,
  );
  assert.deepEqual(output, ["Member allowlist bootstrap failed."]);
});

test("rejects malformed arguments before loading credentials", async () => {
  let loads = 0;
  const output: string[] = [];
  assert.equal(
    await runMemberBootstrapCli([], {
      bootstrap: async () => undefined,
      loadConfig: () => {
        loads += 1;
        throw new Error("must not load");
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    2,
  );
  assert.equal(loads, 0);
  assert.match(output[0] ?? "", /^Usage:/u);
});
