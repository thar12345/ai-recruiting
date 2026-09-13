import assert from "node:assert/strict";
import test from "node:test";

import {
  admitStagingReadyPool,
  deriveReadyPoolReplaySourceId,
  loadStagingReadyPoolConfig,
  parseStagingReadyPoolArguments,
  runStagingReadyPoolCli,
  stagingReadyPoolClientConfig,
  type StagingReadyPoolArguments,
  type StagingReadyPoolConfig,
} from "./admit-staging-ready-pool.js";

const ids = {
  actor: "123e4567-e89b-42d3-a456-426614174000",
  candidates: [
    "223e4567-e89b-42d3-a456-426614174001",
    "323e4567-e89b-42d3-a456-426614174002",
    "423e4567-e89b-42d3-a456-426614174003",
  ] as const,
  role: "523e4567-e89b-42d3-a456-426614174004",
};
const stagingProjectRef = "abcdefghijklmnopqrst";
const productionProjectRef = "bcdefghijklmnopqrstu";
const arguments_: StagingReadyPoolArguments = {
  actorMemberId: ids.actor,
  candidacyIds: ids.candidates,
  confirmedProjectRef: stagingProjectRef,
  environment: "staging",
  roleId: ids.role,
};
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const config: StagingReadyPoolConfig = {
  directUrl: hostedUrl,
  environment: "staging",
  projectRef: stagingProjectRef,
};

function flags(overrides: readonly string[] = []): string[] {
  return [
    "--environment",
    "staging",
    "--confirm-staging-project-ref",
    stagingProjectRef,
    "--role-id",
    ids.role,
    "--actor-member-id",
    ids.actor,
    ...ids.candidates.flatMap((id) => ["--candidacy-id", id]),
    ...overrides,
  ];
}

test("parses only staging and exactly three distinct canonical UUIDs", () => {
  assert.deepEqual(parseStagingReadyPoolArguments(flags()), arguments_);
  assert.deepEqual(
    parseStagingReadyPoolArguments(["--", ...flags()]),
    arguments_,
  );
  for (const invalid of [
    flags().map((value) => (value === "staging" ? "production" : value)),
    flags().map((value) =>
      value === stagingProjectRef ? "not-a-project-ref" : value,
    ),
    flags().slice(0, -2),
    flags().concat(["--candidacy-id", ids.role]),
    flags().map((value) =>
      value === ids.candidates[2] ? ids.candidates[1] : value,
    ),
    flags().map((value) => (value === ids.actor ? "not-a-uuid" : value)),
  ]) {
    assert.equal(parseStagingReadyPoolArguments(invalid), undefined);
  }
});

test("accepts only the configured staging owner connection", () => {
  const environment = {
    DIRECT_URL: hostedUrl,
    PRODUCTION_SUPABASE_PROJECT_REF: productionProjectRef,
    STAGING_SUPABASE_PROJECT_REF: stagingProjectRef,
    SUPABASE_PROJECT_REF: stagingProjectRef,
    SUPABASE_REGION: "us-east-1",
  } as const;
  assert.deepEqual(loadStagingReadyPoolConfig(environment), config);
  for (const unsafe of [
    { ...environment, SUPABASE_PROJECT_REF: productionProjectRef },
    { ...environment, SUPABASE_REGION: "ca-central-1" },
    { ...environment, DIRECT_URL: hostedUrl.replace("require", "disable") },
    { ...environment, STAGING_SUPABASE_PROJECT_REF: productionProjectRef },
  ]) {
    assert.throws(() => loadStagingReadyPoolConfig(unsafe));
  }
});

test("uses the reviewed hosted TLS projection", () => {
  const clientConfig = stagingReadyPoolClientConfig(hostedUrl);
  assert.equal(
    clientConfig.application_name,
    "provena_staging_ready_pool_admission",
  );
  assert.equal(clientConfig.connectionTimeoutMillis, 10_000);
  assert.equal(clientConfig.query_timeout, 30_000);
  assert.equal(
    clientConfig.connectionString,
    hostedUrl.replace("?sslmode=require", ""),
  );
  assert.equal(typeof clientConfig.ssl, "object");
});

test("requires the operator-confirmed project ref to match staging config", async () => {
  await assert.rejects(
    admitStagingReadyPool(
      config,
      { ...arguments_, confirmedProjectRef: productionProjectRef },
      () => assert.fail("must reject before connecting"),
    ),
  );
});

test("derives stable per-candidacy replay UUIDs without recipient data", () => {
  const first = deriveReadyPoolReplaySourceId(ids.role, ids.candidates[0]);
  assert.match(first, /^[0-9a-f-]{36}$/u);
  assert.equal(
    first,
    deriveReadyPoolReplaySourceId(ids.role, ids.candidates[0]),
  );
  assert.notEqual(
    first,
    deriveReadyPoolReplaySourceId(ids.role, ids.candidates[1]),
  );
});

type QueryCall = Readonly<{
  parameters: readonly unknown[] | undefined;
  statement: string;
}>;

function successfulClient(
  calls: QueryCall[],
  states: readonly ("cpl_approved" | "surfaced")[] = [
    "surfaced",
    "surfaced",
    "surfaced",
  ],
) {
  return {
    connect: async () => undefined,
    end: async () => undefined,
    query: async (statement: string, parameters?: readonly unknown[]) => {
      calls.push({ parameters, statement });
      if (statement.includes("select role.company_id")) {
        return { rows: [{ company_id: "company-scope" }] };
      }
      if (statement.includes("for update")) {
        return {
          rows: ids.candidates.map((id, index) => ({
            candidacy_id: id,
            lock_version: String(index),
            pipeline_state: states[index],
            role_id: ids.role,
          })),
        };
      }
      if (statement.includes("private.transition_candidate")) {
        return { rows: [{ outcome: "transitioned" }] };
      }
      if (statement.includes("total_approved_count")) {
        return {
          rows: [{ selected_approved_count: 3, total_approved_count: 3 }],
        };
      }
      return { rows: [] };
    },
  };
}

test("locks, transitions, and proves all three in one parameterized transaction", async () => {
  const calls: QueryCall[] = [];
  const result = await admitStagingReadyPool(config, arguments_, () =>
    successfulClient(calls),
  );
  assert.deepEqual(result, {
    alreadyApprovedCount: 0,
    approvedCount: 3,
    transitionedCount: 3,
  });
  assert.deepEqual(
    calls.slice(0, 6).map(({ statement }) => statement),
    [
      "begin",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "lock table app.candidacies in share row exclusive mode",
    ],
  );
  assert.equal(calls.at(-1)?.statement, "commit");
  assert.match(
    calls.find(({ statement }) => statement.includes("select role.company_id"))
      ?.statement ?? "",
    /role[.]status = 'active'.*for share of role, company, member/su,
  );
  assert.equal(
    calls.filter(({ statement }) => statement.includes("for update")).length,
    1,
  );
  assert.equal(
    calls.filter(({ statement }) =>
      statement.includes("private.transition_candidate"),
    ).length,
    3,
  );
  assert.equal(
    calls.some(({ statement }) =>
      [ids.actor, ids.role, ...ids.candidates].some((id) =>
        statement.includes(id),
      ),
    ),
    false,
  );
  const lock = calls.find(({ statement }) => statement.includes("for update"));
  assert.deepEqual(lock?.parameters, [ids.candidates]);
  const transitions = calls.filter(({ statement }) =>
    statement.includes("private.transition_candidate"),
  );
  assert.deepEqual(transitions[0]?.parameters?.slice(0, 2), [
    ids.candidates[0],
    ids.actor,
  ]);
  assert.match(String(transitions[0]?.parameters?.[2]), /^[0-9a-f-]{36}$/u);
});

test("replay leaves already approved rows untouched", async () => {
  const calls: QueryCall[] = [];
  const result = await admitStagingReadyPool(config, arguments_, () =>
    successfulClient(calls, ["cpl_approved", "cpl_approved", "cpl_approved"]),
  );
  assert.deepEqual(result, {
    alreadyApprovedCount: 3,
    approvedCount: 3,
    transitionedCount: 0,
  });
  assert.equal(
    calls.some(({ statement }) =>
      statement.includes("private.transition_candidate"),
    ),
    false,
  );
});

test("role, member, state, transition, and postcondition mismatches roll back", async () => {
  const cases = [
    (statement: string) =>
      statement.includes("select role.company_id") ? [] : undefined,
    (statement: string) =>
      statement.includes("for update")
        ? [
            {
              candidacy_id: ids.candidates[0],
              lock_version: "0",
              pipeline_state: "surfaced",
              role_id: ids.role,
            },
            {
              candidacy_id: ids.candidates[1],
              lock_version: "0",
              pipeline_state: "surfaced",
              role_id: ids.role,
            },
          ]
        : undefined,
    (statement: string) =>
      statement.includes("for update")
        ? ids.candidates.map((id, index) => ({
            candidacy_id: id,
            lock_version: "0",
            pipeline_state: "surfaced",
            role_id: index === 2 ? ids.actor : ids.role,
          }))
        : undefined,
    (statement: string) =>
      statement.includes("for update")
        ? ids.candidates.map((id) => ({
            candidacy_id: id,
            lock_version: "0",
            pipeline_state: "published",
            role_id: ids.role,
          }))
        : undefined,
    (statement: string) =>
      statement.includes("private.transition_candidate")
        ? [{ outcome: "conflict" }]
        : undefined,
    (statement: string) =>
      statement.includes("total_approved_count")
        ? [{ selected_approved_count: 2, total_approved_count: 2 }]
        : undefined,
    (statement: string) =>
      statement.includes("total_approved_count")
        ? [{ selected_approved_count: 3, total_approved_count: 4 }]
        : undefined,
  ];

  for (const override of cases) {
    const calls: QueryCall[] = [];
    const base = successfulClient(calls);
    await assert.rejects(
      admitStagingReadyPool(config, arguments_, () => ({
        ...base,
        query: async (statement, parameters) => {
          const rows = override(statement);
          if (rows !== undefined) {
            calls.push({ parameters, statement });
            return { rows };
          }
          return base.query(statement, parameters);
        },
      })),
    );
    assert.equal(calls.at(-1)?.statement, "rollback");
    assert.equal(
      calls.some(({ statement }) => statement === "commit"),
      false,
    );
  }
});

test("CLI output contains generic counts and maps failures to a fixed message", async () => {
  const output: string[] = [];
  assert.equal(
    await runStagingReadyPoolCli(flags(), {
      admit: async () => ({
        alreadyApprovedCount: 1,
        approvedCount: 3,
        transitionedCount: 2,
      }),
      loadConfig: () => config,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    0,
  );
  assert.deepEqual(output, [
    "Staging ready-pool admission completed: 3 approved (2 transitioned, 1 already approved).",
  ]);
  assert.equal(
    output.some((message) =>
      [ids.actor, ids.role, ...ids.candidates, hostedUrl].some((secret) =>
        message.includes(secret),
      ),
    ),
    false,
  );

  output.length = 0;
  assert.equal(
    await runStagingReadyPoolCli(flags(), {
      admit: async () => {
        throw new Error(`${hostedUrl} ${ids.candidates[0]}`);
      },
      loadConfig: () => config,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    1,
  );
  assert.deepEqual(output, ["Staging ready-pool admission failed."]);
});

test("invalid arguments fail before credentials are loaded", async () => {
  let configLoads = 0;
  const output: string[] = [];
  assert.equal(
    await runStagingReadyPoolCli([], {
      admit: async () => assert.fail("must not execute"),
      loadConfig: () => {
        configLoads += 1;
        return config;
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    2,
  );
  assert.equal(configLoads, 0);
  assert.match(output[0] ?? "", /^Usage:/u);
});
