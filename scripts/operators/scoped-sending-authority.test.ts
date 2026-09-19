import assert from "node:assert/strict";
import test from "node:test";
import {
  executeScopedSendingOperator,
  parseScopedSendingOperatorRequest,
  type ScopedOperatorClient,
} from "./scoped-sending-authority.js";

const id = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = () => ({
  operation: "approve",
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  idempotencyKey: id(3),
  correlationId: id(4),
  scope: {
    campaignId: id(5),
    sendingInboxId: id(6),
    providerConnectionId: id(7),
    sourceVersionId: id(8),
    providerWorkspaceKey: "synthetic-workspace",
    providerCredentialSha256: `sha256:${"a".repeat(64)}`,
    payloadSha256: "b".repeat(64),
    memberIds: [id(9)],
    members: [
      {
        campaignMembershipId: id(9),
        contactMethodId: id(10),
        contactValue: "candidate@example.test",
      },
    ],
    days: [21, 22, 23].map((day) => ({
      policyDay: `2026-09-${day}`,
      opensAt: `2026-09-${day}T13:00:00.000Z`,
      closesAt: `2026-09-${day}T21:00:00.000Z`,
      dailyAllowanceCeiling: 3,
    })),
    validFrom: "2026-09-21T13:00:00.000Z",
    validUntil: "2026-09-23T21:00:00.000Z",
  },
});

test("pins exact expected contacts while client review remains the protected SQL decision", () => {
  assert.deepEqual(parseScopedSendingOperatorRequest(request()), request());
});
for (const [name, mutate] of Object.entries<
  (r: ReturnType<typeof request>) => void
>({
  extra: (r) => {
    Object.assign(r.scope, { verifiedCapabilities: [] });
  },
  missingContact: (r) => {
    r.scope.members = [];
  },
  differentMember: (r) => {
    r.scope.members[0]!.campaignMembershipId = id(11);
  },
  duplicateMember: (r) => {
    r.scope.memberIds.push(id(9));
    r.scope.members.push({ ...r.scope.members[0]! });
  },
  unnormalizedContact: (r) => {
    r.scope.members[0]!.contactValue = " Candidate@example.test ";
  },
  invalidContact: (r) => {
    r.scope.members[0]!.contactValue = "not-an-email";
  },
  emptyCalendar: (r) => {
    r.scope.days = [];
  },
  extension: (r) => {
    r.scope.days[0]!.closesAt = "2026-09-24T21:00:00.000Z";
  },
  impossibleDate: (r) => {
    r.scope.days[0]!.policyDay = "2026-02-30";
  },
  fourthMember: (r) => {
    r.scope.memberIds = [id(9), id(11), id(12), id(13)];
  },
}))
  test(`refuses ${name} before any client exists`, () => {
    const value = request();
    mutate(value);
    assert.equal(parseScopedSendingOperatorRequest(value), null);
  });

function fake(result: unknown, throwRpc = false) {
  const calls: { sql: string; values?: readonly unknown[] }[] = [];
  const client: ScopedOperatorClient = {
    async connect() {
      calls.push({ sql: "connect" });
    },
    async end() {
      calls.push({ sql: "end" });
    },
    async query(sql, values) {
      calls.push({ sql, ...(values === undefined ? {} : { values }) });
      if (sql.startsWith("select private.")) {
        if (throwRpc) throw new Error("private secret");
        return { rows: [{ result }] };
      }
      return { rows: [] };
    },
  };
  return { client, calls };
}
const config = {
  environment: "local" as const,
  directUrl: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
};
test("uses release operator in one transaction and returns only IDs", async () => {
  const value = parseScopedSendingOperatorRequest(request());
  assert.ok(value);
  const h = fake({
    schemaVersion: 1,
    outcome: "approved",
    grantId: id(20),
    providerCampaignId: id(21),
    privateField: "not-output",
  });
  const result = await executeScopedSendingOperator(
    config,
    value,
    () => h.client,
  );
  assert.deepEqual(result, {
    outcome: "approved",
    grantId: id(20),
    providerCampaignId: id(21),
  });
  assert.ok(
    h.calls.findIndex(
      (c) => c.sql === "set local role provena_release_operator",
    ) < h.calls.findIndex((c) => c.sql.startsWith("select private.")),
  );
  assert.equal(
    h.calls.filter((c) => c.sql.startsWith("select private.")).length,
    1,
  );
  assert.deepEqual(
    h.calls.slice(-2).map((c) => c.sql),
    ["commit", "end"],
  );
});
for (const [name, result, throws] of [
  ["refusal", { schemaVersion: 1, outcome: "refused" }, false],
  ["ambiguous error", null, true],
  [
    "wrong shape",
    { schemaVersion: 1, outcome: "approved", grantId: id(20) },
    false,
  ],
] as const)
  test(`rolls back ${name} without retry or raw error`, async () => {
    const value = parseScopedSendingOperatorRequest(request());
    assert.ok(value);
    const h = fake(result, throws);
    await assert.rejects(
      executeScopedSendingOperator(config, value, () => h.client),
      /^Error: Scoped sending authority operation failed\.$/,
    );
    assert.equal(
      h.calls.filter((c) => c.sql.startsWith("select private.")).length,
      1,
    );
    assert.deepEqual(
      h.calls.slice(-2).map((c) => c.sql),
      ["rollback", "end"],
    );
  });
