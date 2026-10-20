import assert from "node:assert/strict";
import test from "node:test";

import {
  executeSendingReleaseAuthorityOperation,
  loadSendingReleaseAuthorityConfig,
  parseSendingReleaseAuthorityArguments,
  runSendingReleaseAuthorityCli,
  sendingReleaseAuthorityClientConfig,
  type SendingReleaseAuthorityArguments,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";

const ids = Object.freeze({
  actor: "123e4567-e89b-42d3-a456-426614174000",
  authorization: "223e4567-e89b-42d3-a456-426614174001",
  correlation: "323e4567-e89b-42d3-a456-426614174002",
  evidence: "423e4567-e89b-42d3-a456-426614174003",
  idempotency: "523e4567-e89b-42d3-a456-426614174004",
  provider: "623e4567-e89b-42d3-a456-426614174005",
  revocation: "723e4567-e89b-42d3-a456-426614174006",
});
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
const config: SendingReleaseAuthorityConfig = {
  directUrl: hostedUrl,
  environment: "staging",
};

const recordArguments = Object.freeze({
  actorMemberId: ids.actor,
  correlationId: ids.correlation,
  environment: "staging",
  evidenceDigest: `sha256:${"a".repeat(64)}`,
  observedAt: "2026-09-13T16:00:00Z",
  operation: "record-capability",
  providerConnectionId: ids.provider,
  providerCredentialDigest: `sha256:${"b".repeat(64)}`,
  providerWorkspaceKey: "workspace-key",
  validUntil: "2026-10-13T16:00:00Z",
}) satisfies SendingReleaseAuthorityArguments;

const authorizeArguments = Object.freeze({
  actorMemberId: ids.actor,
  capabilityEvidenceId: ids.evidence,
  correlationId: ids.correlation,
  environment: "staging",
  idempotencyKey: ids.idempotency,
  operation: "authorize",
  reason: "Enable the reviewed ordinary release window.",
  validFrom: "2026-09-13T16:00:00Z",
  validUntil: "2026-09-20T16:00:00Z",
}) satisfies SendingReleaseAuthorityArguments;

const revokeArguments = Object.freeze({
  actorMemberId: ids.actor,
  authorizationId: ids.authorization,
  correlationId: ids.correlation,
  environment: "staging",
  idempotencyKey: ids.idempotency,
  operation: "revoke",
  reason: "End the reviewed ordinary release window.",
}) satisfies SendingReleaseAuthorityArguments;

function flagsFor(arguments_: SendingReleaseAuthorityArguments): string[] {
  if (arguments_.operation === "record-capability") {
    return [
      arguments_.operation,
      "--environment",
      arguments_.environment,
      "--provider-connection-id",
      arguments_.providerConnectionId,
      "--provider-credential-digest",
      arguments_.providerCredentialDigest,
      "--provider-workspace-key",
      arguments_.providerWorkspaceKey,
      "--evidence-digest",
      arguments_.evidenceDigest,
      "--observed-at",
      arguments_.observedAt,
      "--valid-until",
      arguments_.validUntil ?? "never",
      "--actor-member-id",
      arguments_.actorMemberId,
      "--correlation-id",
      arguments_.correlationId,
    ];
  }
  if (arguments_.operation === "authorize") {
    return [
      arguments_.operation,
      "--environment",
      arguments_.environment,
      "--capability-evidence-id",
      arguments_.capabilityEvidenceId,
      "--actor-member-id",
      arguments_.actorMemberId,
      "--reason",
      arguments_.reason,
      "--valid-from",
      arguments_.validFrom,
      "--valid-until",
      arguments_.validUntil ?? "never",
      "--idempotency-key",
      arguments_.idempotencyKey,
      "--correlation-id",
      arguments_.correlationId,
    ];
  }
  return [
    arguments_.operation,
    "--environment",
    arguments_.environment,
    "--authorization-id",
    arguments_.authorizationId,
    "--actor-member-id",
    arguments_.actorMemberId,
    "--reason",
    arguments_.reason,
    "--idempotency-key",
    arguments_.idempotencyKey,
    "--correlation-id",
    arguments_.correlationId,
  ];
}

test("parses all three strict, explicit operator operations", () => {
  for (const arguments_ of [
    recordArguments,
    authorizeArguments,
    revokeArguments,
  ]) {
    assert.deepEqual(
      parseSendingReleaseAuthorityArguments(flagsFor(arguments_)),
      arguments_,
    );
  }
  assert.deepEqual(
    parseSendingReleaseAuthorityArguments(["--", ...flagsFor(recordArguments)]),
    recordArguments,
  );
});

test("requires explicit never for non-expiring evidence and authorization", () => {
  for (const arguments_ of [recordArguments, authorizeArguments]) {
    const flags = flagsFor(arguments_);
    const expiryIndex = flags.indexOf("--valid-until") + 1;
    const permanent = [...flags];
    permanent[expiryIndex] = "never";
    assert.deepEqual(parseSendingReleaseAuthorityArguments(permanent), {
      ...arguments_,
      validUntil: null,
    });
    for (const invalid of ["", "null", "undefined", "infinity", "NEVER"]) {
      const invalidFlags = [...flags];
      invalidFlags[expiryIndex] = invalid;
      assert.equal(
        parseSendingReleaseAuthorityArguments(invalidFlags),
        undefined,
      );
    }
    assert.equal(
      parseSendingReleaseAuthorityArguments(
        flags.filter(
          (_value, index) => index !== expiryIndex && index !== expiryIndex - 1,
        ),
      ),
      undefined,
    );
  }
});

test("rejects missing selectors, malformed evidence, duplicate flags, and private positional input", () => {
  const valid = flagsFor(recordArguments);
  for (const invalid of [
    [],
    valid.filter((value, index) => value !== "--environment" && index !== 2),
    valid.map((value) =>
      value === recordArguments.evidenceDigest ? "secret" : value,
    ),
    [...valid, "private@example.com"],
    [...valid, "--environment", "production"],
    flagsFor(authorizeArguments).map((value) =>
      value === authorizeArguments.reason ? " padded reason " : value,
    ),
    flagsFor(revokeArguments).map((value) =>
      value === ids.authorization ? "not-a-uuid" : value,
    ),
  ]) {
    assert.equal(parseSendingReleaseAuthorityArguments(invalid), undefined);
  }
});

test("validates direct owner targets and protects production invocation", () => {
  assert.deepEqual(
    loadSendingReleaseAuthorityConfig("local", { DIRECT_URL: localUrl }),
    { directUrl: localUrl, environment: "local" },
  );
  assert.deepEqual(
    loadSendingReleaseAuthorityConfig("staging", {
      ...hostedProjectConfiguration,
      DIRECT_URL: hostedUrl,
      SUPABASE_PROJECT_REF: stagingProjectRef,
    }),
    config,
  );
  assert.throws(() =>
    loadSendingReleaseAuthorityConfig("staging", {
      ...hostedProjectConfiguration,
      DIRECT_URL: productionHostedUrl,
      SUPABASE_PROJECT_REF: productionProjectRef,
    }),
  );
  assert.throws(() =>
    loadSendingReleaseAuthorityConfig("staging", {
      ...hostedProjectConfiguration,
      DIRECT_URL: hostedUrl.replace("sslmode=require", "sslmode=disable"),
      SUPABASE_PROJECT_REF: stagingProjectRef,
    }),
  );
  assert.throws(() =>
    loadSendingReleaseAuthorityConfig("production", {
      ...hostedProjectConfiguration,
      DIRECT_URL: productionHostedUrl,
      SUPABASE_PROJECT_REF: productionProjectRef,
    }),
  );
  assert.deepEqual(
    loadSendingReleaseAuthorityConfig("production", {
      ...hostedProjectConfiguration,
      DIRECT_URL: productionHostedUrl,
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: `refs/heads/release-candidate/${"a".repeat(40)}`,
      GITHUB_SHA: "a".repeat(40),
      GITHUB_REPOSITORY: "provena-eng/provena-os",
      PROVENA_GITHUB_ENVIRONMENT: "production",
      SUPABASE_PROJECT_REF: productionProjectRef,
    }),
    { directUrl: productionHostedUrl, environment: "production" },
  );
});

test("production rejects mutable, malformed and mismatched candidate sources", () => {
  const source = "a".repeat(40);
  const invocation = {
    ...hostedProjectConfiguration,
    DIRECT_URL: productionHostedUrl,
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: `refs/heads/release-candidate/${source}`,
    GITHUB_SHA: source,
    GITHUB_REPOSITORY: "provena-eng/provena-os",
    PROVENA_GITHUB_ENVIRONMENT: "production",
    SUPABASE_PROJECT_REF: productionProjectRef,
  };
  for (const invalid of [
    { GITHUB_REF: "refs/heads/main" },
    { GITHUB_REF: "refs/heads/release-candidate/reviewed" },
    { GITHUB_REF: `refs/tags/release-candidate/${source}` },
    { GITHUB_REF: `refs/heads/release-candidate/${"b".repeat(40)}` },
    { GITHUB_SHA: undefined },
    { GITHUB_SHA: "" },
    { GITHUB_SHA: "a".repeat(39) },
    { GITHUB_SHA: "A".repeat(40) },
    { GITHUB_ACTIONS: "false" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REPOSITORY: "other/repository" },
    { PROVENA_GITHUB_ENVIRONMENT: "staging" },
  ]) {
    assert.throws(() =>
      loadSendingReleaseAuthorityConfig("production", {
        ...invocation,
        ...invalid,
      }),
    );
  }
});

test("uses reviewed TLS connection projection without exposing its URL", () => {
  const hosted = sendingReleaseAuthorityClientConfig(hostedUrl);
  assert.equal(hosted.application_name, "provena_sending_release_authority");
  assert.equal(hosted.connectionTimeoutMillis, 10_000);
  assert.equal(hosted.query_timeout, 30_000);
  assert.equal(
    hosted.connectionString,
    hostedUrl.replace("?sslmode=require", ""),
  );
  assert.equal(typeof hosted.ssl, "object");
  const local = sendingReleaseAuthorityClientConfig(localUrl);
  assert.equal(local.connectionString, localUrl);
  assert.equal(local.ssl, undefined);
});

test("calls each protected function with parameterized inputs and a migrator transaction", async () => {
  const outcomes = {
    authorize: "authorized",
    "record-capability": "recorded",
    revoke: "revoked",
  } as const;
  for (const arguments_ of [
    recordArguments,
    authorizeArguments,
    revokeArguments,
    { ...recordArguments, validUntil: null },
    { ...authorizeArguments, validUntil: null },
  ]) {
    const resultId =
      arguments_.operation === "record-capability"
        ? { evidenceId: ids.evidence }
        : arguments_.operation === "authorize"
          ? { authorizationId: ids.authorization }
          : { revocationId: ids.revocation };
    const calls: Array<{
      readonly parameters: readonly unknown[] | undefined;
      readonly statement: string;
    }> = [];
    const success = await executeSendingReleaseAuthorityOperation(
      config,
      arguments_,
      (connectionString) => {
        assert.equal(connectionString, hostedUrl);
        return {
          connect: async () => undefined,
          end: async () => undefined,
          query: async (statement, parameters) => {
            calls.push({ parameters, statement });
            return statement.includes("select private.")
              ? {
                  rows: [
                    {
                      result: {
                        ...resultId,
                        actorMemberId: ids.actor,
                        connectionUrl: hostedUrl,
                        correlationId: ids.correlation,
                        outcome: outcomes[arguments_.operation],
                        providerCredentialDigest:
                          recordArguments.providerCredentialDigest,
                        reason: "private operator reason",
                        schemaVersion: 1,
                      },
                    },
                  ],
                }
              : { rows: [] };
          },
        };
      },
    );
    assert.deepEqual(success, {
      operation: arguments_.operation,
      outcome: outcomes[arguments_.operation],
      ...resultId,
    });
    assert.deepEqual(
      calls.slice(0, 5).map(({ statement }) => statement),
      [
        "begin",
        "set local role provena_release_operator",
        "set local search_path = ''",
        "set local lock_timeout = '2s'",
        "set local statement_timeout = '10s'",
      ],
    );
    assert.equal(calls.at(-1)?.statement, "commit");
    const protectedCall = calls.at(-2);
    if (arguments_.operation !== "revoke") {
      assert.equal(
        protectedCall?.parameters?.[
          arguments_.operation === "record-capability" ? 5 : 4
        ],
        arguments_.validUntil,
      );
    }
    assert.match(
      protectedCall?.statement ?? "",
      new RegExp(
        `private[.]${
          arguments_.operation === "record-capability"
            ? "record_sending_release_capability_evidence"
            : arguments_.operation === "authorize"
              ? "authorize_sending_release"
              : "revoke_sending_release_authorization"
        }`,
        "u",
      ),
    );
    for (const parameter of protectedCall?.parameters ?? []) {
      if (typeof parameter === "string") {
        assert.equal(protectedCall?.statement.includes(parameter), false);
      }
    }
  }
});

test("passes the exact closed capability set to evidence recording", async () => {
  let parameters: readonly unknown[] = [];
  await executeSendingReleaseAuthorityOperation(
    config,
    recordArguments,
    () => ({
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement, values) => {
        if (statement.includes("record_sending_release_capability_evidence")) {
          parameters = values ?? [];
          return {
            rows: [
              {
                result: {
                  evidenceId: ids.evidence,
                  outcome: "recorded",
                  schemaVersion: 1,
                },
              },
            ],
          };
        }
        return { rows: [] };
      },
    }),
  );
  assert.equal(parameters[2], recordArguments.providerCredentialDigest);
  assert.deepEqual(parameters[3], [
    "all_step_and_carry_over_counting",
    "counter_reset_time_zone",
    "reopen_unfinished_positions",
    "same_day_counter_preservation",
    "seven_zero_day_restart",
    "stale_control_fencing",
    "unattended_window_expiry",
  ]);
});

test("rolls back refused, conflicting, malformed, and environment-mismatched operations", async () => {
  for (const result of [
    { outcome: "refused", schemaVersion: 1 },
    { outcome: "conflict", schemaVersion: 1 },
    { outcome: "authorized", schemaVersion: 2 },
    "unexpected",
  ]) {
    const queries: string[] = [];
    await assert.rejects(() =>
      executeSendingReleaseAuthorityOperation(
        config,
        authorizeArguments,
        () => ({
          connect: async () => undefined,
          end: async () => undefined,
          query: async (statement) => {
            queries.push(statement);
            return statement.includes("private.authorize_sending_release")
              ? { rows: [{ result }] }
              : { rows: [] };
          },
        }),
      ),
    );
    assert.equal(queries.at(-1), "rollback");
  }
  await assert.rejects(() =>
    executeSendingReleaseAuthorityOperation(
      { ...config, environment: "production" },
      authorizeArguments,
    ),
  );
});

test("emits only fixed output and never loads credentials for malformed input", async () => {
  const output: string[] = [];
  let loads = 0;
  assert.equal(
    await runSendingReleaseAuthorityCli([], {
      execute: async () => ({
        evidenceId: ids.evidence,
        operation: "record-capability",
        outcome: "recorded",
      }),
      loadConfig: () => {
        loads += 1;
        return config;
      },
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    2,
  );
  assert.equal(loads, 0);
  assert.match(output[0] ?? "", /^Usage:/u);

  output.length = 0;
  assert.equal(
    await runSendingReleaseAuthorityCli(flagsFor(authorizeArguments), {
      execute: async () => {
        throw new Error(`${hostedUrl} private@example.com raw-evidence`);
      },
      loadConfig: () => config,
      stderr: (message) => output.push(message),
      stdout: (message) => output.push(message),
    }),
    1,
  );
  assert.deepEqual(output, ["Sending release authority operation failed."]);
  assert.doesNotMatch(
    output.join(" "),
    /owner-secret|private@example|raw-evidence/u,
  );
});

test("emits one machine-readable chaining result without private input", async () => {
  const cases = [
    {
      arguments_: recordArguments,
      success: {
        evidenceId: ids.evidence,
        operation: "record-capability",
        outcome: "recorded",
      } as const,
    },
    {
      arguments_: authorizeArguments,
      success: {
        authorizationId: ids.authorization,
        operation: "authorize",
        outcome: "authorized",
      } as const,
    },
    {
      arguments_: revokeArguments,
      success: {
        operation: "revoke",
        outcome: "revoked",
        revocationId: ids.revocation,
      } as const,
    },
  ];

  for (const { arguments_, success } of cases) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    assert.equal(
      await runSendingReleaseAuthorityCli(flagsFor(arguments_), {
        execute: async () => success,
        loadConfig: () => config,
        stderr: (message) => stderr.push(message),
        stdout: (message) => stdout.push(message),
      }),
      0,
    );
    assert.deepEqual(stderr, []);
    assert.deepEqual(stdout, [JSON.stringify(success)]);
    assert.deepEqual(JSON.parse(stdout[0] ?? ""), success);
    assert.doesNotMatch(
      stdout.join("\n"),
      new RegExp(
        [
          "owner-secret",
          arguments_.actorMemberId,
          arguments_.correlationId,
          "reason" in arguments_ ? arguments_.reason : "workspace-key",
          "idempotencyKey" in arguments_ ? arguments_.idempotencyKey : "",
          "evidenceDigest" in arguments_ ? arguments_.evidenceDigest : "",
          "providerCredentialDigest" in arguments_
            ? arguments_.providerCredentialDigest
            : "",
          "providerWorkspaceKey" in arguments_
            ? arguments_.providerWorkspaceKey
            : "",
        ]
          .filter(Boolean)
          .join("|"),
        "u",
      ),
    );
  }
});
