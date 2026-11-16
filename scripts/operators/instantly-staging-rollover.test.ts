import assert from "node:assert/strict";
import test from "node:test";
import {
  executeInstantlyStagingRollover,
  parseInstantlyStagingRolloverRequest,
  stagingRolloverIds,
} from "./instantly-staging-rollover.js";
import { loadScopedSendingStagingTargetConfig } from "./scoped-sending-staging-target.js";
const identity = {
  actorMemberId: "00000000-0000-4000-8000-000000000001",
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
  correlationId: "00000000-0000-4000-8000-000000000003",
  expectedWorkspaceId: stagingRolloverIds.workspace,
};
function archive() {
  return {
    ...identity,
    operation: "archive",
    confirmQuiesced: true,
    confirmProviderPaused: true,
    confirmStagingGatesOff: true,
    evidenceObservedAt: new Date().toISOString(),
    deploymentSha: "26b175efc6e167ff310afa4078c2a30fae58e59e",
  };
}
function fixture(
  options: {
    blockers?: unknown;
    archiveOutcome?: string;
    failUpdate?: number;
    malformed?: boolean;
    suppress?: boolean;
    suppressionScope?: boolean;
    queuedStops?: number;
    addedOutbox?: boolean;
  } = {},
) {
  const statements: string[] = [];
  let updates = 0;
  let inspections = 0;
  let outboxReads = 0;
  return {
    statements,
    client: {
      connect: async () => {
        statements.push("connect");
      },
      end: async () => {
        statements.push("end");
      },
      query: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("as blockers from checks")) {
          inspections++;
          return {
            rows: options.malformed
              ? []
              : [
                  {
                    blockers:
                      options.blockers ??
                      (options.suppress && inspections === 1
                        ? ["membership"]
                        : []),
                  },
                ],
          };
        }
        if (sql.includes("as allowed"))
          return { rows: [{ allowed: options.suppressionScope ?? true }] };
        if (
          sql.includes("select count(*)::text as count from app.outbox_events")
        ) {
          outboxReads++;
          return {
            rows: [
              { count: outboxReads === 2 && options.addedOutbox ? "1" : "0" },
            ],
          };
        }
        if (sql.includes("from private.apply_company_suppression"))
          return {
            rows: [
              {
                outcome: "created",
                stopped_sequence_member_count: 1,
                queued_provider_stop_count: options.queuedStops ?? 0,
              },
            ],
          };
        if (sql.includes("from private.archive_role"))
          return {
            rows: [
              {
                outcome: options.archiveOutcome ?? "archived",
                released_inbox_count: 1,
              },
            ],
          };
        if (sql.startsWith("with changed")) {
          updates++;
          return {
            rows: [{ count: updates === options.failUpdate ? "0" : "1" }],
          };
        }
        return { rows: [] };
      },
    },
  };
}

test("rollover defaults to read-only and rejects extra scope or missing attestations", () => {
  assert.equal(
    parseInstantlyStagingRolloverRequest(identity)?.operation,
    "inspect",
  );
  for (const request of [
    { ...identity, companyId: identity.actorMemberId },
    { ...archive(), confirmQuiesced: false },
    { ...archive(), confirmProviderPaused: false },
    { ...archive(), confirmStagingGatesOff: false },
    {
      ...archive(),
      expectedWorkspaceId: "22c259e7-76ef-46e5-aeec-6958dd95d8ef",
    },
    { ...archive(), deploymentSha: "main" },
    { ...archive(), deploymentSha: "8bc7d3b8682cc067a0a97a97e994340a859dd9cb" },
    { ...archive(), evidenceObservedAt: "2026-11-16" },
  ]) {
    assert.equal(parseInstantlyStagingRolloverRequest(request), null);
  }
});
test("runtime target refuses production, local and wrong staging identity before connecting", () => {
  for (const ref of [
    "rnhlaavrhzcjalzhsomi",
    "different",
    "awlmdhtbmdygijyshhyp",
  ]) {
    assert.throws(() =>
      loadScopedSendingStagingTargetConfig({
        SUPABASE_PROJECT_REF: ref,
        SUPABASE_REGION: "us-east-1",
        DIRECT_URL: "postgresql://postgres:synthetic@127.0.0.1:54322/postgres",
      }),
    );
  }
});
test("inspect cannot acquire write locks or execute archive even when ready", async () => {
  const f = fixture();
  assert.deepEqual(await executeInstantlyStagingRollover(f.client, identity), {
    outcome: "ready",
    blockers: [],
  });
  assert.ok(
    f.statements.includes("begin isolation level repeatable read read only"),
  );
  assert.ok(f.statements.includes("rollback"));
  assert.equal(
    f.statements.some(
      (s) =>
        s.startsWith("lock table") ||
        s.startsWith("with changed") ||
        s.includes("from private.archive_role") ||
        s === "commit",
    ),
    false,
  );
});
test("eligible membership and unresolved evidence refuse without changing any state", async () => {
  for (const blocker of [
    "membership",
    "queued_create_controls",
    "stale_day_transition",
    "unknown_effects",
    "general_authority",
    "connection",
    "schema",
    "archival_provenance_schema",
  ]) {
    const f = fixture({ blockers: [blocker] });
    assert.deepEqual(
      await executeInstantlyStagingRollover(f.client, archive()),
      { outcome: "blocked", blockers: [blocker] },
    );
    assert.equal(
      f.statements.some(
        (s) =>
          s.includes("from private.archive_role") ||
          s.startsWith("with changed") ||
          s === "commit",
      ),
      false,
    );
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
});
test("canonical archive refusal and every partial update failure roll back the whole transaction", async () => {
  for (const options of [
    { archiveOutcome: "outreach_in_flight" },
    ...[1, 2, 3, 4].map((failUpdate) => ({ failUpdate })),
  ]) {
    const f = fixture(options);
    await assert.rejects(executeInstantlyStagingRollover(f.client, archive()));
    assert.ok(!f.statements.includes("commit"));
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
});
test("malformed database evidence and stale external evidence fail closed", async () => {
  for (const options of [
    { malformed: true },
    { blockers: ["address@example.com"] },
    { blockers: "none" },
  ]) {
    const f = fixture(options);
    await assert.rejects(executeInstantlyStagingRollover(f.client, archive()));
    assert.ok(!f.statements.includes("commit"));
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
  const f = fixture();
  await assert.rejects(
    executeInstantlyStagingRollover(f.client, {
      ...archive(),
      evidenceObservedAt: "2026-01-01T00:00:00Z",
    }),
  );
  assert.deepEqual(f.statements, []);
});
test("successful archive uses canonical command then exact retirements and audit, preserving old control states", async () => {
  const f = fixture();
  assert.deepEqual(await executeInstantlyStagingRollover(f.client, archive()), {
    outcome: "archived",
    blockers: [],
  });
  const changes = f.statements.filter((s) => s.startsWith("with changed"));
  assert.equal(changes.length, 4);
  assert.ok(
    f.statements.findIndex((s) => s.includes("from private.archive_role")) <
      f.statements.indexOf(changes[0] ?? ""),
  );
  assert.ok(
    f.statements.some((s) =>
      s.includes("provider.staging_connection_archived"),
    ),
  );
  assert.equal(
    changes.some(
      (s) =>
        s.includes("delete ") ||
        s.includes("update app.provider_campaign_control_requests") ||
        s.includes("update app.provider_campaign_transitions"),
    ),
    false,
  );
  assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
});

test("suppression requires its explicit archive-only confirmation", () => {
  assert.equal(
    parseInstantlyStagingRolloverRequest({
      ...identity,
      confirmSuppressPriorTestRecipient: true,
    }),
    null,
  );
  assert.equal(
    parseInstantlyStagingRolloverRequest({
      ...archive(),
      confirmSuppressPriorTestRecipient: false,
    }),
    null,
  );
  assert.equal(
    parseInstantlyStagingRolloverRequest({
      ...archive(),
      confirmSuppressPriorTestRecipient: true,
    })?.operation,
    "archive",
  );
});
test("approved exact recipient suppression precedes canonical archive in the same transaction", async () => {
  const f = fixture({ suppress: true });
  assert.deepEqual(
    await executeInstantlyStagingRollover(f.client, {
      ...archive(),
      confirmSuppressPriorTestRecipient: true,
    }),
    { outcome: "archived", blockers: [] },
  );
  assert.ok(
    f.statements.findIndex((s) =>
      s.includes("from private.apply_company_suppression"),
    ) < f.statements.findIndex((s) => s.includes("from private.archive_role")),
  );
  assert.equal(
    f.statements.filter((s) => s.includes("as blockers from checks")).length,
    2,
  );
  assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
});
test("widened suppression scope, queued provider work and later failure roll back suppression too", async () => {
  for (const options of [
    { suppressionScope: false },
    { queuedStops: 1 },
    { addedOutbox: true },
    { failUpdate: 4 },
    { archiveOutcome: "outreach_in_flight" },
  ]) {
    const f = fixture({ suppress: true, ...options });
    await assert.rejects(
      executeInstantlyStagingRollover(f.client, {
        ...archive(),
        confirmSuppressPriorTestRecipient: true,
      }),
    );
    assert.ok(!f.statements.includes("commit"));
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
});
