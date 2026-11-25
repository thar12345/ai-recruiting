import assert from "node:assert/strict";
import test from "node:test";

import {
  linkedInDeliveryCapabilities,
  linkedInDeliveryEffectKinds,
} from "../../packages/application/src/linkedin-delivery-ports.ts";
import {
  executeLinkedInDeliveryAuthorityOperation,
  linkedInDeliveryAuthorityClientConfig,
  linkedInDeliveryCapabilityNames,
  linkedInDeliveryEffectKindNames,
  loadLinkedInDeliveryAuthorityConfig,
  parseLinkedInDeliveryAuthorityArguments,
  runLinkedInDeliveryAuthorityCli,
  type LinkedInDeliveryAuthorityArguments,
} from "./linkedin-delivery-authority.js";

const now = new Date("2026-11-23T15:00:00Z");
const ids = Object.freeze({
  actor: "123e4567-e89b-42d3-a456-426614174000",
  authorization: "223e4567-e89b-42d3-a456-426614174001",
  correlation: "323e4567-e89b-42d3-a456-426614174002",
  evidence: "423e4567-e89b-42d3-a456-426614174003",
  idempotency: "523e4567-e89b-42d3-a456-426614174004",
  connection: "623e4567-e89b-42d3-a456-426614174005",
  revocation: "723e4567-e89b-42d3-a456-426614174006",
  sender: "823e4567-e89b-42d3-a456-426614174007",
  company: "923e4567-e89b-42d3-a456-426614174008",
  role: "a23e4567-e89b-42d3-a456-426614174009",
  member: "b23e4567-e89b-42d3-a456-42661417400a",
});
const credential = "c".repeat(64);
const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const hostedVariables = {
  DIRECT_URL: hostedUrl,
  PRODUCTION_SUPABASE_PROJECT_REF: "bcdefghijklmnopqrstu",
  STAGING_SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_REGION: "us-east-1",
} as const;

const record = [
  "record-capability",
  "--provider-connection-id",
  ids.connection,
  "--workspace-id",
  "123",
  "--credential-sha256",
  credential,
  "--evidence-sha256",
  "e".repeat(64),
  "--capabilities",
  "calendar_readback,rate_limits",
  "--valid-until",
  "2027-01-15T15:00:00Z",
  "--actor-member-id",
  ids.actor,
  "--idempotency-key",
  ids.idempotency,
  "--correlation-id",
  ids.correlation,
];
const authorize = (
  overrides: Readonly<Record<string, string>> = {},
): string[] => {
  const flags: Record<string, string> = {
    "--workspace-id": "123",
    "--physical-sender-id": ids.sender,
    "--company-id": ids.company,
    "--role-ids": ids.role,
    "--effect-kinds": "invite_import,invite_start,manual_reply",
    "--member-ids": ids.member,
    "--valid-from": "2026-11-23T15:00:00Z",
    "--valid-until": "2027-02-21T15:00:00Z",
    "--consent-sha256": "d".repeat(64),
    "--actor-member-id": ids.actor,
    "--idempotency-key": ids.idempotency,
    "--correlation-id": ids.correlation,
    ...overrides,
  };
  return [
    "authorize",
    ...Object.entries(flags)
      .filter(([, value]) => value !== "")
      .flat(),
  ];
};
const revoke = [
  "revoke",
  "--authorization-id",
  ids.authorization,
  "--reason-code",
  "consent_withdrawn",
  "--actor-member-id",
  ids.actor,
  "--idempotency-key",
  ids.idempotency,
  "--correlation-id",
  ids.correlation,
];
const parse = (values: readonly string[]) =>
  parseLinkedInDeliveryAuthorityArguments(values, now);

function fakeClient(result: unknown) {
  const queries: { statement: string; parameters?: readonly unknown[] }[] = [];
  let ended = false;
  return {
    queries,
    ended: () => ended,
    factory: (connectionString: string) => {
      assert.equal(connectionString, localUrl);
      return {
        connect: async () => {},
        end: async () => {
          ended = true;
        },
        query: async (statement: string, parameters?: readonly unknown[]) => {
          queries.push({
            statement,
            ...(parameters === undefined ? {} : { parameters }),
          });
          return {
            rows: statement.startsWith("select private.") ? [{ result }] : [],
          };
        },
      };
    },
  };
}

test("capability and effect names mirror the application contract", () => {
  assert.deepEqual(
    linkedInDeliveryCapabilityNames,
    linkedInDeliveryCapabilities,
  );
  assert.deepEqual(
    linkedInDeliveryEffectKindNames,
    linkedInDeliveryEffectKinds,
  );
});

test("targets the local stack by default", () => {
  assert.equal(parse(record)?.environment, "local");
  assert.equal(parse(revoke)?.environment, "local");
});

test("refuses a hosted target without the separate matching approval flag", () => {
  assert.equal(parse([...record, "--environment", "staging"]), undefined);
  assert.equal(
    parse([
      ...record,
      "--environment",
      "production",
      "--approved-hosted-target",
      "staging",
    ]),
    undefined,
  );
  assert.equal(
    parse([...record, "--approved-hosted-target", "staging"]),
    undefined,
  );
  assert.equal(parse([...record, "--environment", "remote"]), undefined);
  assert.equal(
    parse([
      ...record,
      "--environment",
      "staging",
      "--approved-hosted-target",
      "staging",
    ])?.environment,
    "staging",
  );
});

test("hosted targets still pass the owner URL, project and production checks", () => {
  assert.throws(() =>
    loadLinkedInDeliveryAuthorityConfig("local", { DIRECT_URL: hostedUrl }),
  );
  assert.deepEqual(
    loadLinkedInDeliveryAuthorityConfig("local", { DIRECT_URL: localUrl }),
    { directUrl: localUrl, environment: "local" },
  );
  assert.throws(() =>
    loadLinkedInDeliveryAuthorityConfig("staging", { DIRECT_URL: localUrl }),
  );
  assert.equal(
    loadLinkedInDeliveryAuthorityConfig("staging", hostedVariables).environment,
    "staging",
  );
  // Production also needs the approved release-candidate dispatch.
  assert.throws(() =>
    loadLinkedInDeliveryAuthorityConfig("production", {
      ...hostedVariables,
      SUPABASE_PROJECT_REF: "bcdefghijklmnopqrstu",
      DIRECT_URL: hostedUrl.replaceAll(
        "abcdefghijklmnopqrst",
        "bcdefghijklmnopqrstu",
      ),
    }),
  );
});

test("parses evidence and rejects prefixed digests, unknown capabilities and long validity", () => {
  assert.deepEqual(parse(record), {
    environment: "local",
    operation: "record-capability",
    providerConnectionId: ids.connection,
    workspaceId: "123",
    credentialSha256: credential,
    evidenceSha256: "e".repeat(64),
    capabilities: ["calendar_readback", "rate_limits"],
    validUntil: "2027-01-15T15:00:00Z",
    actorMemberId: ids.actor,
    idempotencyKey: ids.idempotency,
    correlationId: ids.correlation,
  });
  const replace = (flag: string, value: string) => {
    const copy = [...record];
    copy[copy.indexOf(flag) + 1] = value;
    return copy;
  };
  assert.deepEqual(
    (parse(replace("--capabilities", "none")) as { capabilities: unknown })
      .capabilities,
    [],
  );
  for (const [flag, value] of [
    ["--credential-sha256", `sha256:${credential}`],
    ["--credential-sha256", "C".repeat(64)],
    ["--capabilities", "calendar_readback,calendar_readback"],
    ["--capabilities", "send_anything"],
    ["--valid-until", "never"],
    ["--valid-until", "2027-03-01T15:00:00Z"],
    ["--valid-until", "2026-11-23T14:00:00Z"],
    ["--workspace-id", "0"],
  ] as const)
    assert.equal(parse(replace(flag, value)), undefined, `${flag}=${value}`);
  assert.equal(parse(record.slice(0, -2)), undefined);
  assert.equal(
    parse([...record, "--correlation-id", ids.correlation]),
    undefined,
  );
});

test("authorizations are time-boxed, scoped and name members only for manual replies", () => {
  const parsed = parse(authorize());
  assert.equal(parsed?.operation, "authorize");
  assert.deepEqual(
    (parsed as { roleIds: unknown; memberIds: unknown }).roleIds,
    [ids.role],
  );
  assert.equal(
    (parse(authorize({ "--role-ids": "all" })) as { roleIds: unknown }).roleIds,
    null,
  );
  assert.notEqual(
    parse(
      authorize({ "--effect-kinds": "invite_import", "--member-ids": "none" }),
    ),
    undefined,
  );
  for (const overrides of [
    { "--member-ids": "none" },
    { "--effect-kinds": "invite_import" },
    { "--effect-kinds": "invite_import,send_message" },
    { "--valid-until": "2027-02-21T15:00:01Z" },
    { "--valid-until": "2026-11-23T15:00:00Z" },
    { "--valid-until": "never" },
    { "--consent-sha256": "short" },
    { "--role-ids": "none" },
  ])
    assert.equal(
      parse(authorize(overrides)),
      undefined,
      JSON.stringify(overrides),
    );
});

test("revocations need a reason code, never free text", () => {
  assert.equal(parse(revoke)?.operation, "revoke");
  const copy = [...revoke];
  copy[copy.indexOf("--reason-code") + 1] = "Consent withdrawn by email";
  assert.equal(parse(copy), undefined);
});

test("runs each door as the release operator in one transaction", async () => {
  const fake = fakeClient({
    outcome: "authorized",
    authorizationId: ids.authorization,
    generation: 3,
  });
  const arguments_ = parse(authorize()) as LinkedInDeliveryAuthorityArguments;
  const result = await executeLinkedInDeliveryAuthorityOperation(
    { directUrl: localUrl, environment: "local" },
    arguments_,
    fake.factory,
  );
  assert.deepEqual(result, {
    outcome: "succeeded",
    summary: {
      operation: "authorize",
      outcome: "authorized",
      authorizationId: ids.authorization,
      generation: 3,
    },
  });
  assert.deepEqual(
    fake.queries.map(({ statement }) => statement.split("(")[0]?.trim()),
    [
      "begin",
      "set local role provena_release_operator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "select private.authorize_linkedin_delivery",
      "commit",
    ],
  );
  assert.deepEqual(fake.queries[5]?.parameters, [
    "123",
    ids.sender,
    ids.company,
    [ids.role],
    ["invite_import", "invite_start", "manual_reply"],
    [ids.member],
    "2026-11-23T15:00:00Z",
    "2027-02-21T15:00:00Z",
    "d".repeat(64),
    ids.actor,
    ids.idempotency,
    ids.correlation,
  ]);
  assert.equal(fake.ended(), true);
});

const link = [
  "link-workspace",
  "--company-id",
  ids.company,
  "--workspace-id",
  "123",
  "--actor-member-id",
  ids.actor,
  "--correlation-id",
  ids.correlation,
];

test("link-workspace parses a Company, workspace id, actor and correlation only", () => {
  assert.deepEqual(parse(link), {
    environment: "local",
    operation: "link-workspace",
    companyId: ids.company,
    workspaceId: "123",
    actorMemberId: ids.actor,
    correlationId: ids.correlation,
  });
  assert.equal(parse(link.slice(0, -2)), undefined);
  assert.equal(
    parse([...link, "--idempotency-key", ids.idempotency]),
    undefined,
  );
  assert.equal(
    parse(link.map((value) => (value === "123" ? "0123" : value))),
    undefined,
  );
  assert.equal(
    parse(link.map((value) => (value === ids.company ? "company" : value))),
    undefined,
  );
  assert.equal(parse([...link, "--environment", "production"]), undefined);
  assert.equal(
    parse([
      ...link,
      "--environment",
      "production",
      "--approved-hosted-target",
      "production",
    ])?.environment,
    "production",
  );
});

test("link-workspace runs its door and returns only the connection id", async () => {
  const fake = fakeClient({
    outcome: "linked",
    providerConnectionId: ids.connection,
  });
  const result = await executeLinkedInDeliveryAuthorityOperation(
    { directUrl: localUrl, environment: "local" },
    parse(link) as LinkedInDeliveryAuthorityArguments,
    fake.factory,
  );
  assert.deepEqual(result, {
    outcome: "succeeded",
    summary: {
      operation: "link-workspace",
      outcome: "linked",
      providerConnectionId: ids.connection,
    },
  });
  assert.equal(
    fake.queries[5]?.statement.split("(")[0]?.trim(),
    "select private.link_linkedin_company_workspace",
  );
  assert.deepEqual(fake.queries[5]?.parameters, [
    ids.company,
    "123",
    ids.actor,
    ids.correlation,
  ]);
  assert.equal(fake.queries.at(-1)?.statement, "commit");

  const unchanged = fakeClient({
    outcome: "unchanged",
    providerConnectionId: ids.connection,
  });
  assert.equal(
    (
      await executeLinkedInDeliveryAuthorityOperation(
        { directUrl: localUrl, environment: "local" },
        parse(link) as LinkedInDeliveryAuthorityArguments,
        unchanged.factory,
      )
    ).outcome,
    "succeeded",
  );

  const conflict = fakeClient({
    outcome: "conflict",
    providerConnectionId: ids.connection,
  });
  assert.deepEqual(
    await executeLinkedInDeliveryAuthorityOperation(
      { directUrl: localUrl, environment: "local" },
      parse(link) as LinkedInDeliveryAuthorityArguments,
      conflict.factory,
    ),
    { outcome: "refused", code: "conflict" },
  );
  assert.equal(conflict.queries.at(-1)?.statement, "rollback");
});

test("a refusal rolls back and reports only its code", async () => {
  const fake = fakeClient({ outcome: "refused", code: "capability_unproven" });
  const result = await executeLinkedInDeliveryAuthorityOperation(
    { directUrl: localUrl, environment: "local" },
    parse(authorize()) as LinkedInDeliveryAuthorityArguments,
    fake.factory,
  );
  assert.deepEqual(result, { outcome: "refused", code: "capability_unproven" });
  assert.equal(fake.queries.at(-1)?.statement, "rollback");
});

test("an unexpected result shape fails closed and rolls back", async () => {
  const fake = fakeClient({ outcome: "revoked", revocationId: "not-a-uuid" });
  await assert.rejects(
    executeLinkedInDeliveryAuthorityOperation(
      { directUrl: localUrl, environment: "local" },
      parse(revoke) as LinkedInDeliveryAuthorityArguments,
      fake.factory,
    ),
  );
  assert.equal(fake.queries.at(-1)?.statement, "rollback");
});

test("show returns only allow-listed authority fields", async () => {
  const fake = fakeClient({
    outcome: "loaded",
    authorization: {
      authorizationId: ids.authorization,
      evidenceId: ids.evidence,
      generation: 2,
      revoked: false,
      effectKinds: ["invite_import"],
      roleIds: null,
      memberIds: [],
      validFrom: "2026-11-23T15:00:00Z",
      validUntil: "2027-01-15T15:00:00Z",
      capabilities: { calendar_readback: true, credential: credential },
      credentialSha256: credential,
    },
  });
  const result = await executeLinkedInDeliveryAuthorityOperation(
    { directUrl: localUrl, environment: "local" },
    parse([
      "show",
      "--company-id",
      ids.company,
      "--physical-sender-id",
      ids.sender,
    ]) as LinkedInDeliveryAuthorityArguments,
    fake.factory,
  );
  assert.equal(result.outcome, "succeeded");
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, new RegExp(credential, "u"));
  assert.match(text, /"calendar_readback":true/u);
  assert.match(text, /"p10":false/u);
});

test("status returns only identifiers, codes and counts", async () => {
  const fake = fakeClient({
    outcome: "loaded",
    budgetDay: "2026-11-24",
    stages: [
      {
        stageId: ids.authorization,
        roleId: ids.company,
        stage: "invite",
        status: "prepared",
        reasonCode: "configuration_verified_schedule_unread",
        startBlockedReason: null,
        providerText: "Hi Ada",
      },
    ],
    budgets: [
      {
        actionKind: "invite",
        cap: 20,
        manualReserve: 0,
        consumed: 1,
        refunded: 0,
      },
    ],
    dispatches: [{ effectKind: "invite_import", state: "observed", count: 1 }],
  });
  const result = await executeLinkedInDeliveryAuthorityOperation(
    { directUrl: localUrl, environment: "local" },
    parse([
      "status",
      "--company-id",
      ids.company,
      "--physical-sender-id",
      ids.sender,
    ]) as LinkedInDeliveryAuthorityArguments,
    fake.factory,
  );
  assert.equal(result.outcome, "succeeded");
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /Hi Ada/u);
  assert.match(text, /"startBlockedReason":null/u);
  assert.match(text, /"consumed":1/u);
});

test("status rejects a malformed stage row", async () => {
  const fake = fakeClient({
    outcome: "loaded",
    budgetDay: "2026-11-24",
    stages: [
      {
        stageId: "not-a-uuid",
        roleId: ids.company,
        stage: "invite",
        status: "prepared",
        reasonCode: null,
        startBlockedReason: null,
      },
    ],
    budgets: [],
    dispatches: [],
  });
  await assert.rejects(
    executeLinkedInDeliveryAuthorityOperation(
      { directUrl: localUrl, environment: "local" },
      parse([
        "status",
        "--company-id",
        ids.company,
        "--physical-sender-id",
        ids.sender,
      ]) as LinkedInDeliveryAuthorityArguments,
      fake.factory,
    ),
  );
});

test("the CLI never prints the connection string or an error message", async () => {
  const output: string[] = [];
  const exitCode = await runLinkedInDeliveryAuthorityCli(revoke, {
    execute: async () => {
      throw new Error(`could not connect to ${hostedUrl}`);
    },
    loadConfig: () => ({ directUrl: localUrl, environment: "local" }),
    now: () => now,
    stderr: (message) => output.push(message),
    stdout: (message) => output.push(message),
  });
  assert.equal(exitCode, 1);
  assert.deepEqual(output, ["LinkedIn delivery authority operation failed."]);
});

test("the CLI prints usage for invalid input and refusal codes with exit 3", async () => {
  const output: string[] = [];
  const dependencies = {
    execute: async () => ({
      outcome: "refused" as const,
      code: "evidence_missing",
    }),
    loadConfig: () => ({ directUrl: localUrl, environment: "local" as const }),
    now: () => now,
    stderr: (message: string) => output.push(message),
    stdout: (message: string) => output.push(message),
  };
  assert.equal(
    await runLinkedInDeliveryAuthorityCli(["grant"], dependencies),
    2,
  );
  assert.match(output[0] ?? "", /^Usage/u);
  assert.equal(await runLinkedInDeliveryAuthorityCli(revoke, dependencies), 3);
  assert.equal(
    output[1],
    "LinkedIn delivery authority operation refused: evidence_missing",
  );
});

test("the client identifies itself and verifies transport", () => {
  assert.equal(
    linkedInDeliveryAuthorityClientConfig(localUrl).application_name,
    "provena_linkedin_delivery_authority",
  );
});
