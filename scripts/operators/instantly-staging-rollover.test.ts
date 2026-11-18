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
    connectionStatus?: string;
    connectionError?: string | null;
  } = {},
) {
  const statements: string[] = [];
  const parameters: (readonly unknown[] | undefined)[] = [];
  let updates = 0;
  let inspections = 0;
  let outboxReads = 0;
  return {
    statements,
    parameters,
    client: {
      connect: async () => {
        statements.push("connect");
        parameters.push(undefined);
      },
      end: async () => {
        statements.push("end");
        parameters.push(undefined);
      },
      query: async (sql: string, values?: readonly unknown[]) => {
        statements.push(sql);
        parameters.push(values);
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
        if (sql.startsWith("with changed") || sql.startsWith("with previous")) {
          updates++;
          return {
            rows: [
              {
                count: updates === options.failUpdate ? "0" : "1",
                ...(sql.startsWith("with previous")
                  ? {
                      status: options.connectionStatus ?? "connected",
                      last_error_code: options.connectionError ?? null,
                    }
                  : {}),
              },
            ],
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
        s.startsWith("with previous") ||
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
          s.startsWith("with previous") ||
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
  const changes = f.statements.filter(
    (s) => s.startsWith("with changed") || s.startsWith("with previous"),
  );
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

test("inspection and revocation share the exact identity and disabled-provider SQL guard", async () => {
  const f = fixture();
  await executeInstantlyStagingRollover(f.client, archive());
  const inspection = f.statements.find((sql) =>
    sql.includes("as blockers from checks"),
  );
  const revocation = f.statements.find((sql) =>
    sql.startsWith("with previous"),
  );
  assert.ok(inspection);
  assert.ok(revocation);
  const predicate = inspection.match(
    /\('connection', exists\(select 1 from app\.provider_connections where ([\s\S]*?)\)\),/u,
  )?.[1];
  assert.ok(predicate);
  assert.equal(
    predicate,
    `id='${stagingRolloverIds.connection}' and provider='instantly'
 and public_id='${stagingRolloverIds.publicId}' and scope_type='global' and scope_key='global' and company_id is null
 and (status='connected' or (status='disconnected' and last_error_code='provider_not_configured'))
 and revoked_at is null and config_json->>'workspace_id'='${stagingRolloverIds.workspace}'`,
  );
  assert.ok(revocation.includes(`where ${predicate}),`));
  assert.ok(revocation.includes(`where ${predicate} returning id)`));
});

test("archive records the actual prior connection health in its audit", async () => {
  for (const previous of [
    { connectionStatus: "connected", connectionError: null },
    {
      connectionStatus: "disconnected",
      connectionError: "provider_not_configured",
    },
  ]) {
    const f = fixture(previous);
    assert.deepEqual(
      await executeInstantlyStagingRollover(f.client, archive()),
      { outcome: "archived", blockers: [] },
    );
    const auditIndex = f.statements.findIndex((sql) =>
      sql.includes("insert into app.audit_events"),
    );
    assert.ok(auditIndex > 0);
    assert.match(
      f.statements[auditIndex] ?? "",
      /jsonb_build_object\('status',\$10::text,'scopeType','global','lastErrorCode',\$11::text\)/u,
    );
    assert.deepEqual(f.parameters[auditIndex]?.slice(-2), [
      previous.connectionStatus,
      previous.connectionError,
    ]);
    assert.deepEqual(f.statements.slice(-2), ["commit", "end"]);
  }
});

test("unexpected disconnected, revoked or pending connection evidence rolls back without an audit", async () => {
  for (const previous of [
    { connectionStatus: "disconnected", connectionError: null },
    {
      connectionStatus: "disconnected",
      connectionError: "invalid_credentials",
    },
    { connectionStatus: "revoked", connectionError: "provider_not_configured" },
    { connectionStatus: "pending", connectionError: "provider_not_configured" },
  ]) {
    const f = fixture(previous);
    await assert.rejects(
      executeInstantlyStagingRollover(f.client, archive()),
      /rollover_connection_changed/u,
    );
    assert.equal(
      f.statements.some((sql) => sql.includes("insert into app.audit_events")),
      false,
    );
    assert.ok(!f.statements.includes("commit"));
    assert.deepEqual(f.statements.slice(-2), ["rollback", "end"]);
  }
});
