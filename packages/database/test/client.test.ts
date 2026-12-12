import { readFile } from "node:fs/promises";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeMemberEmail } from "@provena/domain";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../src/schema-compatibility.js";

const prismaClient = vi.hoisted(() => ({
  disconnect: vi.fn<() => Promise<void>>(),
  executeRaw: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {},
}));

vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: {
    TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" },
  },
  PrismaClient: class {
    readonly $disconnect = prismaClient.disconnect;
    readonly $executeRaw = prismaClient.executeRaw;
    readonly $queryRaw = prismaClient.queryRaw;
    readonly $transaction = prismaClient.transaction;
  },
}));

import {
  createDatabase,
  createDatabasePoolConfig,
  RuntimeDatabaseError,
} from "../src/client.js";
import { resetSharedDatabaseRuntimes } from "../src/shared-database-runtime.js";

const connectionString =
  "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres?sslmode=disable";

function normalizedEmail(value = "operator@example.com") {
  const result = normalizeMemberEmail(value);
  if (!result.ok) throw new Error("Invalid test fixture.");
  return result.value;
}

const memberIdentity = Object.freeze({
  authUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  avatarUrl: null,
  displayName: "Provena Operator",
  email: normalizedEmail(),
});
const roleDraftCommand = Object.freeze({
  actorAuthUserId: memberIdentity.authUserId,
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  company: Object.freeze({
    companyId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    kind: "existing" as const,
  }),
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  hiringManagerEmail: null,
  hiringManagerName: null,
  idempotencyKey: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  jobDescription: Object.freeze({ kind: "none" as const }),
  schedulingUrl: null,
  title: "Account Executive",
  weeklyApprovalTarget: 3,
});
const outboxEventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const outboxClaimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const outboxNow = new Date("2026-09-02T12:00:00.000Z");
const outboxClaimInput = Object.freeze({
  batchSize: 50,
  claimToken: outboxClaimToken,
  eventTypes: Object.freeze(["provena/role-sending.setup.requested.v1"]),
  leaseSeconds: 300,
  now: outboxNow,
  workerId: "inngest:synthetic-run",
});
const outboxPublicationInput = Object.freeze({
  claimToken: outboxClaimToken,
  externalEventId: outboxEventId,
  id: outboxEventId,
  now: outboxNow,
});
const outboxFailureInput = Object.freeze({
  claimToken: outboxClaimToken,
  errorCode: "publisher_unavailable",
  id: outboxEventId,
  now: outboxNow,
  plan: Object.freeze({
    attemptCount: 1,
    decision: "dead_letter" as const,
    reason: "outbox_permanent_failure" as const,
  }),
});
const operatorAlert = Object.freeze({
  dedupeKey: `outbox_event:${outboxEventId}`,
  reasonCode: "outbox_permanent_failure",
  subjectId: outboxEventId,
  subjectType: "outbox_event" as const,
  type: "provider_failure" as const,
});
const providerEffectIdentity = Object.freeze({
  idempotencyKey: `v1|send_sequence_step|${outboxEventId}`,
  scope: "provider_effect:instantly",
});
const providerEffectClaimInput = Object.freeze({
  ...providerEffectIdentity,
  leaseSeconds: 300,
  now: outboxNow,
  requestFingerprint: providerEffectIdentity.idempotencyKey,
});
const providerEffectCompletionInput = Object.freeze({
  ...providerEffectIdentity,
  externalId: "external-1",
  now: outboxNow,
  resourceType: "sequence_message",
});
const providerEffectFailureInput = Object.freeze({
  ...providerEffectIdentity,
  errorCode: "provider_422",
  now: outboxNow,
});
const providerEffectAmbiguityInput = Object.freeze({
  ...providerEffectIdentity,
  now: outboxNow,
  reasonCode: "provider_exposes_no_queryable_resource",
});
const sendingSyncObservation = Object.freeze({
  origin: "provisioned" as const,
  healthStatus: "warming",
  observedAt: outboxNow,
  providerReportedDailyCap: 30,
  sendingInboxId: outboxEventId,
  setupPending: false,
  slowRampEnabled: true,
  warmupHealthScore: 40,
  warmupInboxCount: 9,
  warmupSentCount: 10,
  warmupStartedAt: new Date("2026-09-01T12:00:00.000Z"),
  warmupStatus: "warming" as const,
});
const sendingSyncProvisioning = Object.freeze({
  externalId: "sample@sync-lane.example.invalid",
  sendingInboxId: outboxEventId,
});
const sendingSyncProbe = Object.freeze({
  errorCode: null,
  provider: "instantly" as const,
  status: "connected" as const,
});
const sendingSyncConnection = Object.freeze({ provider: "instantly" as const });
const provisioningIntentQuery = Object.freeze({
  sendingDomainId: outboxEventId,
});
const provisioningMailboxQuery = Object.freeze({
  sendingInboxId: outboxEventId,
});
const provisioningOrder = Object.freeze({
  externalId: "order-lane.example.invalid",
  sendingDomainId: outboxEventId,
});
const provisioningDomainFailure = Object.freeze({
  failureCode: "payment_failed" as const,
  sendingDomainId: outboxEventId,
});
const provisioningInboxFailure = Object.freeze({
  failureCode: "mailbox_invalid" as const,
  sendingInboxId: outboxEventId,
});

describe("runtime database client", () => {
  beforeEach(async () => {
    await resetSharedDatabaseRuntimes();
    prismaClient.disconnect.mockReset().mockResolvedValue(undefined);
    prismaClient.queryRaw.mockReset();
  });

  it("uses the bounded interactive web pool profile", () => {
    expect(createDatabasePoolConfig(connectionString, "web")).toEqual({
      allowExitOnIdle: true,
      application_name: "provena_web",
      connectionString,
      connectionTimeoutMillis: 10_000,
      idle_in_transaction_session_timeout: 10_000,
      idleTimeoutMillis: 30_000,
      keepAlive: true,
      lock_timeout: 2_000,
      max: 10,
      min: 0,
      query_timeout: 10_000,
      statement_timeout: 10_000,
    });
  });

  it("uses one short-lived connection for readiness", () => {
    expect(createDatabasePoolConfig(connectionString, "web-readiness")).toEqual(
      {
        allowExitOnIdle: true,
        application_name: "provena_web_readiness",
        connectionString,
        connectionTimeoutMillis: 1_000,
        idle_in_transaction_session_timeout: 1_000,
        idleTimeoutMillis: 30_000,
        keepAlive: true,
        max: 1,
        min: 0,
        query_timeout: 1_000,
        statement_timeout: 1_000,
      },
    );
  });

  it("identifies workflow readiness connections separately", () => {
    expect(
      createDatabasePoolConfig(connectionString, "worker-readiness"),
    ).toMatchObject({
      application_name: "provena_workflows_readiness",
      connectionTimeoutMillis: 1_000,
      max: 1,
      query_timeout: 1_000,
      statement_timeout: 1_000,
    });
  });

  it("uses the bounded background-worker pool profile", () => {
    const poolConfig = createDatabasePoolConfig(connectionString, "worker");
    expect(poolConfig).toMatchObject({
      application_name: "provena_workflows",
      idle_in_transaction_session_timeout: 60_000,
      max: 5,
      query_timeout: 60_000,
      statement_timeout: 60_000,
    });
    expect(poolConfig).not.toHaveProperty("lock_timeout");
  });

  it.each(["web", "web-readiness", "worker-readiness"] as const)(
    "refuses shared Triage history admission and cooldown on a %s handle before querying",
    async (runtime) => {
      const database = createDatabase(connectionString, { runtime });
      await expect(
        database.admitTriageReplyHistoryRead({
          sendId: outboxEventId,
          mailboxAddress: "sender@example.test",
          threadId: "synthetic-thread",
          budgetMs: 120_000,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.recordTriageReplyHistoryCooldown({
          sendId: outboxEventId,
          retryAt: outboxNow,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(prismaClient.queryRaw).not.toHaveBeenCalled();
      await database.close();
    },
  );

  it("forwards both shared history operations only while the worker handle is open", async () => {
    const admission = {
      sendId: outboxEventId,
      mailboxAddress: "sender@example.test",
      threadId: "synthetic-thread",
      budgetMs: 120_000,
    };
    const cooldown = {
      sendId: outboxEventId,
      retryAt: new Date(outboxNow.valueOf() + 60000),
    };
    prismaClient.queryRaw
      .mockResolvedValueOnce([
        { outcome: "deferred", retryAt: cooldown.retryAt },
      ])
      .mockResolvedValueOnce([{ recorded: true }]);
    const database = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      database.admitTriageReplyHistoryRead(admission),
    ).resolves.toEqual({ outcome: "deferred", retryAt: cooldown.retryAt });
    await expect(
      database.recordTriageReplyHistoryCooldown(cooldown),
    ).resolves.toBeUndefined();
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaClient.queryRaw.mock.calls[0]?.slice(1)).toEqual([
      admission.sendId,
      admission.mailboxAddress,
      admission.threadId,
      admission.budgetMs,
    ]);
    expect(prismaClient.queryRaw.mock.calls[1]?.slice(1)).toEqual([
      cooldown.sendId,
      cooldown.retryAt,
    ]);
    await database.close();
    await expect(
      database.admitTriageReplyHistoryRead(admission),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordTriageReplyHistoryCooldown(cooldown),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each(["worker", "web-readiness", "worker-readiness"] as const)(
    "keeps historical reply review behind the web runtime on %s",
    async (runtime) => {
      const database = createDatabase(connectionString, { runtime });
      const actor = {
        actorMemberId: outboxEventId,
        actorAuthUserId: outboxClaimToken,
      };
      await expect(
        database.loadHistoricalReplyReviews({
          actor,
          conversationId: outboxEventId,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.reviewHistoricalReply({
          actor,
          conversationId: outboxEventId,
          replyMessageId: outboxEventId,
          expectedLockVersion: 0,
          idempotencyKey: outboxEventId,
          correlationId: outboxEventId,
          classifierEnabled: false,
          decision: { kind: "dismiss", note: null },
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(prismaClient.queryRaw).not.toHaveBeenCalled();
      await database.close();
    },
  );

  it("forwards historical reply reviews only while the web handle is open", async () => {
    const actor = {
      actorMemberId: outboxEventId,
      actorAuthUserId: outboxClaimToken,
    };
    const query = { actor, conversationId: outboxEventId };
    const command = {
      ...query,
      replyMessageId: outboxEventId,
      expectedLockVersion: 0,
      idempotencyKey: outboxEventId,
      correlationId: outboxEventId,
      classifierEnabled: false,
      decision: { kind: "dismiss" as const, note: null },
    };
    prismaClient.queryRaw.mockResolvedValue([
      { result: { outcome: "not_found" } },
    ]);
    const database = createDatabase(connectionString, { runtime: "web" });
    await expect(database.loadHistoricalReplyReviews(query)).resolves.toEqual({
      outcome: "not_found",
    });
    await expect(database.reviewHistoricalReply(command)).resolves.toEqual({
      outcome: "not_found",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(2);
    await database.close();
    await expect(
      database.loadHistoricalReplyReviews(query),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.reviewHistoricalReply(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each(["worker", "web-readiness", "worker-readiness"] as const)(
    "refuses public mailbox capabilities outside the web runtime on %s",
    async (runtime) => {
      const database = createDatabase(connectionString, { runtime });
      const tokenHash = "a".repeat(64);
      await expect(
        database.loadClientMailboxInvitation(tokenHash, "connect"),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.requestClientMailboxConnection(tokenHash),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadClientMailboxes(
          { actorMemberId: outboxEventId, actorAuthUserId: outboxClaimToken },
          { companyId: outboxEventId, roleId: outboxEventId },
        ),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadClientMailboxRemediation(
          { actorMemberId: outboxEventId, actorAuthUserId: outboxClaimToken },
          outboxEventId,
        ),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(prismaClient.queryRaw).not.toHaveBeenCalled();
      await database.close();
    },
  );
  it.each(["web", "web-readiness", "worker-readiness"] as const)(
    "refuses OAuth work claims outside the worker runtime on %s",
    async (runtime) => {
      const database = createDatabase(connectionString, { runtime });
      await expect(database.claimClientMailboxWork()).rejects.toBeInstanceOf(
        RuntimeDatabaseError,
      );
      expect(prismaClient.queryRaw).not.toHaveBeenCalled();
      await database.close();
    },
  );
  it("forwards mailbox capability reads while web is open and fences a closed handle", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      { value: { outcome: "unavailable" } },
    ]);
    const database = createDatabase(connectionString, { runtime: "web" });
    await expect(
      database.loadClientMailboxInvitation("a".repeat(64), "admin"),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(prismaClient.queryRaw.mock.calls[0]?.slice(1)).toEqual([
      "a".repeat(64),
      "admin",
    ]);
    await database.close();
    await expect(
      database.loadClientMailboxInvitation("a".repeat(64), "admin"),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);
  });

  it("keeps provisional send evidence lookup worker-only", async () => {
    prismaClient.queryRaw.mockResolvedValue([]);
    const input = {
      evidence: [],
      maxAttributionCandidatesPerObservation: 50,
      maxCandidatesPerEvidence: 8,
      occurrenceToleranceMs: 60_000,
      providerConnectionId: "11111111-1111-4111-8111-111111111111",
    } as const;
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(worker.listRelevant(input)).resolves.toEqual([]);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);
    await worker.close();

    prismaClient.queryRaw.mockClear();
    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(web.listRelevant(input)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("uses the verified Supabase transport for a hosted runtime", () => {
    const hosted =
      "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only" +
      "@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require";
    const poolConfig = createDatabasePoolConfig(hosted, "web");

    expect(
      new URL(poolConfig.connectionString ?? "").searchParams.has("sslmode"),
    ).toBe(false);
    expect(poolConfig.ssl).toMatchObject({ rejectUnauthorized: true });
  });

  it("constructs without connecting and closes idempotently", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    expect(Object.isFrozen(database)).toBe(true);
    await database.close();
    await database.close();
    await expect(database.checkSchemaCompatibility()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });

  it("returns independently owned handles", async () => {
    const first = createDatabase(connectionString, { runtime: "web" });
    const second = createDatabase(connectionString, { runtime: "web" });

    expect(first).not.toBe(second);
    await Promise.all([first.close(), second.close()]);
  });

  it("reports sql timing to each facade's own diagnostics on the shared pool", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        authUserId: memberIdentity.authUserId,
        avatarUrl: memberIdentity.avatarUrl,
        displayName: memberIdentity.displayName,
        email: memberIdentity.email,
        lockVersion: 0n,
        memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      },
    ]);
    const firstReport = vi.fn();
    const secondReport = vi.fn();
    const first = createDatabase(connectionString, {
      runtime: "web",
      readDiagnostics: firstReport,
    });
    const second = createDatabase(connectionString, {
      runtime: "web",
      readDiagnostics: secondReport,
    });

    await first.findActiveMember(memberIdentity);

    expect(firstReport).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "database_query",
        stage: "sql",
        outcome: "success",
      }),
    );
    expect(secondReport).not.toHaveBeenCalledWith(
      expect.objectContaining({ stage: "sql" }),
    );
    await Promise.all([first.close(), second.close()]);
  });

  it("exposes the protected Member adapter on an interactive web handle", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        authUserId: memberIdentity.authUserId,
        avatarUrl: memberIdentity.avatarUrl,
        displayName: memberIdentity.displayName,
        email: memberIdentity.email,
        lockVersion: 0n,
        memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      },
    ]);
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.findActiveMember(memberIdentity),
    ).resolves.toMatchObject({
      authUserId: memberIdentity.authUserId,
      email: memberIdentity.email,
      status: "active",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledOnce();

    await database.close();
  });

  it("composes Roles-home activity through the reviewed M13 adapter", async () => {
    const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    prismaClient.queryRaw.mockResolvedValue([
      {
        result: {
          contactedCount: 7,
          inSequenceCount: 3,
          outcome: "loaded",
          roleId,
        },
      },
    ]);
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.loadRoleActivity({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        asOf: new Date("2026-09-10T12:00:00.000Z"),
        roleIds: [roleId],
      }),
    ).resolves.toEqual({
      facts: [{ contactedCount: 7, inSequenceCount: 3, roleId }],
      outcome: "loaded",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledOnce();

    await database.close();
  });

  it("exposes protected Member administration only on an interactive web handle", async () => {
    const memberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const memberRow = {
      avatarUrl: null,
      displayName: memberIdentity.displayName,
      email: memberIdentity.email,
      lockVersion: 0n,
      memberId,
      status: "active",
    };
    prismaClient.queryRaw
      .mockResolvedValueOnce([memberRow])
      .mockResolvedValueOnce([{ ...memberRow, outcome: "already_active" }])
      .mockResolvedValueOnce([
        {
          ...memberRow,
          lockVersion: 1n,
          outcome: "revoked",
          status: "revoked",
        },
      ]);
    const database = createDatabase(connectionString, { runtime: "web" });

    const actor = {
      actorAuthUserId: memberIdentity.authUserId,
      actorMemberId: memberId,
    };
    await expect(database.listActiveMembers(actor)).resolves.toHaveLength(1);
    await expect(
      database.addAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: memberId,
        email: memberIdentity.email,
      }),
    ).resolves.toMatchObject({ outcome: "already_active" });
    await expect(
      database.revokeAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: memberId,
        expectedLockVersion: 0n,
        targetMemberId: memberId,
      }),
    ).resolves.toMatchObject({ outcome: "revoked" });
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(3);

    await database.close();
    await expect(database.listActiveMembers(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      database.addAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: memberId,
        email: memberIdentity.email,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.revokeAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: memberId,
        expectedLockVersion: 0n,
        targetMemberId: memberId,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(3);
  });

  it("exposes protected Draft Role creation only on an open web handle", async () => {
    const roleId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    prismaClient.queryRaw
      .mockResolvedValueOnce([
        {
          companyId: null,
          jobDescriptionVersionId: null,
          outcome: "ready",
          roleBrainId: null,
          roleId: null,
          wasReplayed: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          companyId: roleDraftCommand.company.companyId,
          jobDescriptionVersionId: null,
          outcome: "created",
          roleBrainId: "99999999-9999-4999-8999-999999999999",
          roleId,
          wasReplayed: false,
        },
      ]);
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.preflightDraftRole(roleDraftCommand),
    ).resolves.toEqual({ outcome: "ready" });
    await expect(database.createDraftRole(roleDraftCommand)).resolves.toEqual({
      outcome: "created",
      role: expect.objectContaining({ roleId }),
    });

    await database.close();
    await expect(
      database.createDraftRole(roleDraftCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.preflightDraftRole(roleDraftCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });

  it.each(["worker", "web-readiness", "worker-readiness"] as const)(
    "refuses company-domain commands from %s before querying",
    async (runtime) => {
      const database = createDatabase(connectionString, { runtime });
      const scope = {
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      };
      await expect(
        database.loadReusableCompanySendingDomains(scope),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.reuseCompanySendingDomain({
          ...scope,
          companySendingDomainId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          expectedRoleLockVersion: 0n,
          idempotencyKey: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          correlationId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          inboxes: [
            {
              localPart: "alex",
              firstName: "Alex",
              lastName: "Example",
              title: "Founder",
            },
          ],
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(prismaClient.queryRaw).not.toHaveBeenCalled();
      await database.close();
    },
  );

  it("fails closed before querying from a non-interactive runtime", async () => {
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(
      database.findActiveMember(memberIdentity),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.listActiveMembers({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.addAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        email: memberIdentity.email,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.revokeAllowlistMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        expectedLockVersion: 0n,
        targetMemberId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.createDraftRole(roleDraftCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.preflightDraftRole(roleDraftCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadCompanyIdentity({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        slug: "stored-company",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadCompanyIdentityById({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        companyId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadActingMember({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadAgentSourcingPacks({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        limit: 5,
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        runId: null,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadAgentSourcingResults({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        resultIds: ["dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        runId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadAgentRoleBrief({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.addRoleSendingMailbox({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        firstName: "Ana",
        idempotencyKey: "add-mailbox-1",
        lastName: "Diaz",
        localPart: "ana",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        title: "Recruiting Lead",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.updateSendingInboxIdentity({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        expectedFirstName: "Ana",
        expectedLastName: "Diaz",
        expectedTitle: "Recruiting Lead",
        firstName: "Ana",
        lastName: "Diaz",
        sendingInboxId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        title: "Recruiting Lead",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.retireRoleSending({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadCampaignSequence(
        {
          actorAuthUserId: memberIdentity.authUserId,
          actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        },
        "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.saveCampaignSequence({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        expectedCurrentVersionId: null,
        expectedLockVersion: null,
        idempotencyKey: "save-sequence-1",
        origin: "cpl_edited",
        provenance: null,
        restoredFromVersionId: null,
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        steps: [
          {
            body: "<p>Opening.</p>",
            dayOffset: 0,
            subject: "quick one",
            variables: [],
          },
          {
            body: "<p>Following up.</p>",
            dayOffset: 3,
            subject: null,
            variables: [],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadSendingConnectionSummary(
        {
          actorAuthUserId: memberIdentity.authUserId,
          actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        },
        "instantly",
      ),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  // Each literal below deviates from its command type in exactly one way, so
  // the single directive above it absorbs only that error. If the command type
  // is loosened, the directive becomes unused and `tsc` fails with TS2578.
  it("rejects malformed web-only commands at compile time and refuses them on a worker handle", async () => {
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(
      database.addRoleSendingMailbox({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        firstName: "Ana",
        idempotencyKey: "add-mailbox-1",
        lastName: "Diaz",
        localPart: "ana",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        title: "Recruiting Lead",
        // @ts-expect-error The command has no field named inventedField.
        inventedField: "not part of the command",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      // @ts-expect-error The command requires title.
      database.addRoleSendingMailbox({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        firstName: "Ana",
        idempotencyKey: "add-mailbox-1",
        lastName: "Diaz",
        localPart: "ana",
        roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      // @ts-expect-error The command requires expectedTitle.
      database.updateSendingInboxIdentity({
        actorAuthUserId: memberIdentity.authUserId,
        actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        expectedFirstName: "Ana",
        expectedLastName: "Diaz",
        firstName: "Ana",
        lastName: "Diaz",
        sendingInboxId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        title: "Recruiting Lead",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("refuses standalone Company creation on worker and closed web handles before querying", async () => {
    const command = {
      actorAuthUserId: memberIdentity.authUserId,
      actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      idempotencyKey: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      name: "Prepared Company",
      primaryDomain: null,
      trainingUse: "denied" as const,
    };
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(worker.createCompany(command)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await worker.close();
    const web = createDatabase(connectionString, { runtime: "web" });
    await web.close();
    await expect(web.createCompany(command)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
  });

  it("refuses outbox dispatch and operator tasks on a web handle before querying", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(database.claim(outboxClaimInput)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      database.markPublished(outboxPublicationInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordFailure(outboxFailureInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(database.raise(operatorAlert)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("runs outbox dispatch and operator tasks on an open worker handle", async () => {
    prismaClient.queryRaw
      .mockResolvedValueOnce([
        {
          attemptCount: 0,
          claimToken: outboxClaimInput.claimToken,
          eventType: outboxClaimInput.eventTypes[0],
          firstEligibleAt: outboxClaimInput.now,
          id: outboxEventId,
          leaseExpiresAt: new Date(outboxClaimInput.now.getTime() + 300_000),
          payload: { schemaVersion: 1 },
          payloadSchemaVersion: 1,
        },
      ])
      .mockResolvedValueOnce([{ outcome: "finalized" }])
      .mockResolvedValueOnce([{ outcome: "claim_lost" }])
      .mockResolvedValueOnce([
        { taskId: "99999999-9999-4999-8999-999999999999" },
      ]);
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(database.claim(outboxClaimInput)).resolves.toHaveLength(1);
    await expect(database.markPublished(outboxPublicationInput)).resolves.toBe(
      "finalized",
    );
    await expect(database.recordFailure(outboxFailureInput)).resolves.toBe(
      "claim_lost",
    );
    await expect(database.raise(operatorAlert)).resolves.toBeUndefined();
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(4);

    await database.close();
    await expect(database.claim(outboxClaimInput)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(database.raise(operatorAlert)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(4);
  });

  it("refuses the provider-effect store on a web handle before querying", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.claimProviderEffect(providerEffectClaimInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.completeProviderEffect(providerEffectCompletionInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.failProviderEffect(providerEffectFailureInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.markProviderEffectAmbiguous(providerEffectAmbiguityInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.releaseProviderEffect(providerEffectIdentity),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("runs the provider-effect store on an open worker handle", async () => {
    prismaClient.queryRaw
      .mockResolvedValueOnce([
        { errorCode: null, externalId: null, outcome: "claimed" },
      ])
      .mockResolvedValueOnce([{ completed: true }])
      .mockResolvedValueOnce([{ failed: true }])
      .mockResolvedValueOnce([{ marked: true }])
      .mockResolvedValueOnce([{ released: true }]);
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(
      database.claimProviderEffect(providerEffectClaimInput),
    ).resolves.toEqual({ outcome: "claimed" });
    await expect(
      database.completeProviderEffect(providerEffectCompletionInput),
    ).resolves.toBeUndefined();
    await expect(
      database.failProviderEffect(providerEffectFailureInput),
    ).resolves.toBeUndefined();
    await expect(
      database.markProviderEffectAmbiguous(providerEffectAmbiguityInput),
    ).resolves.toBeUndefined();
    await expect(
      database.releaseProviderEffect(providerEffectIdentity),
    ).resolves.toBeUndefined();
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);

    await database.close();
    await expect(
      database.claimProviderEffect(providerEffectClaimInput),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.releaseProviderEffect(providerEffectIdentity),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);
  });

  it("refuses the sending sync store on a web handle before querying", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.listMailboxesForSync({ limit: 10 }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingInboxObservation(sendingSyncObservation),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingInboxProvisioned(sendingSyncProvisioning),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordProviderConnectionProbe(sendingSyncProbe),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadProviderConnectionStatus(sendingSyncConnection),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("runs the sending sync store on an open worker handle", async () => {
    prismaClient.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { domainStatus: "warming", inboxStatus: "warming" },
      ])
      .mockResolvedValueOnce([
        { providerMappingId: "99999999-9999-4999-8999-999999999999" },
      ])
      .mockResolvedValueOnce([{ recorded: true }])
      .mockResolvedValueOnce([
        {
          lastErrorCode: null,
          lastHealthCheckAt: outboxNow,
          status: "connected",
        },
      ]);
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(database.listMailboxesForSync({ limit: 10 })).resolves.toEqual(
      [],
    );
    await expect(
      database.recordSendingInboxObservation(sendingSyncObservation),
    ).resolves.toEqual({ domainStatus: "warming", inboxStatus: "warming" });
    await expect(
      database.recordSendingInboxProvisioned(sendingSyncProvisioning),
    ).resolves.toEqual({
      providerMappingId: "99999999-9999-4999-8999-999999999999",
    });
    await expect(
      database.recordProviderConnectionProbe(sendingSyncProbe),
    ).resolves.toBeUndefined();
    await expect(
      database.loadProviderConnectionStatus(sendingSyncConnection),
    ).resolves.toEqual({
      lastErrorCode: null,
      lastHealthCheckAt: outboxNow,
      status: "connected",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);

    await database.close();
    await expect(
      database.listMailboxesForSync({ limit: 10 }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingInboxObservation(sendingSyncObservation),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);
  });

  it("refuses the provisioning store on a web handle before querying", async () => {
    const database = createDatabase(connectionString, { runtime: "web" });

    await expect(
      database.loadRoleSendingIntent(provisioningIntentQuery),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.loadRoleSendingMailboxIntent(provisioningMailboxQuery),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingDomainOrdered(provisioningOrder),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingDomainFailed(provisioningDomainFailure),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingInboxOrderFailed(provisioningInboxFailure),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("runs the provisioning store on an open worker handle", async () => {
    prismaClient.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { providerMappingId: "99999999-9999-4999-8999-999999999999" },
      ])
      .mockResolvedValueOnce([{ recorded: true }])
      .mockResolvedValueOnce([{ recorded: true }]);
    const database = createDatabase(connectionString, { runtime: "worker" });

    await expect(
      database.loadRoleSendingIntent(provisioningIntentQuery),
    ).resolves.toBeNull();
    await expect(
      database.loadRoleSendingMailboxIntent(provisioningMailboxQuery),
    ).resolves.toBeNull();
    await expect(
      database.recordSendingDomainOrdered(provisioningOrder),
    ).resolves.toEqual({
      providerMappingId: "99999999-9999-4999-8999-999999999999",
    });
    await expect(
      database.recordSendingDomainFailed(provisioningDomainFailure),
    ).resolves.toBeUndefined();
    await expect(
      database.recordSendingInboxOrderFailed(provisioningInboxFailure),
    ).resolves.toBeUndefined();
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);

    await database.close();
    await expect(
      database.loadRoleSendingIntent(provisioningIntentQuery),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.recordSendingDomainOrdered(provisioningOrder),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(5);
  });

  it.each(["web-readiness", "worker-readiness"] as const)(
    "returns the database compatibility head and floor for %s",
    async (runtime) => {
      prismaClient.queryRaw.mockResolvedValue([
        {
          currentRevision: MAX_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
      ]);
      const database = createDatabase(connectionString, { runtime });

      await expect(database.checkSchemaCompatibility()).resolves.toEqual({
        currentRevision: MAX_SCHEMA_REVISION,
        minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        status: "compatible",
      });
      expect(prismaClient.queryRaw).toHaveBeenCalledOnce();
      await database.close();
    },
  );

  it.each(["web-readiness", "worker-readiness"] as const)(
    "refuses a database missing Slack delivery recovery for %s",
    async (runtime) => {
      prismaClient.queryRaw.mockResolvedValue([
        {
          currentRevision: "20260923041845",
          minimumRuntimeRevision: "20260923041845",
        },
      ]);
      const database = createDatabase(connectionString, { runtime });
      await expect(database.checkSchemaCompatibility()).resolves.toEqual({
        status: "incompatible",
      });
      await database.close();
    },
  );
  // Both runtimes stopped referencing the Strategy and Sourcing lanes at the
  // removal revision, so a database older than it is refused for either.
  it.each(["web-readiness", "worker-readiness"] as const)(
    "refuses a database older than the lane removal for %s",
    async (runtime) => {
      prismaClient.queryRaw.mockResolvedValue([
        {
          currentRevision: "20260913160000",
          minimumRuntimeRevision: "20260908022000",
        },
      ]);
      const database = createDatabase(connectionString, { runtime });

      await expect(database.checkSchemaCompatibility()).resolves.toEqual({
        status: "incompatible",
      });

      await database.close();
    },
  );

  it.each(["20260907023923", "20260907085155"])(
    "refuses a database missing M6 web export commands (%s)",
    async (currentRevision) => {
      prismaClient.queryRaw.mockResolvedValue([
        {
          currentRevision,
          // The floor those databases actually recorded. Raising it to M7's
          // would make both cases fail because the floor exceeds the current
          // revision, and stop exercising the web minimum at all.
          minimumRuntimeRevision: "20260907053807",
        },
      ]);
      const database = createDatabase(connectionString, {
        runtime: "web-readiness",
      });

      await expect(database.checkSchemaCompatibility()).resolves.toEqual({
        status: "incompatible",
      });

      await database.close();
    },
  );

  it("refuses a database missing the M7 bounce command for the worker runtime", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260907103253",
        minimumRuntimeRevision: "20260907053807",
      },
    ]);
    const database = createDatabase(connectionString, {
      runtime: "worker-readiness",
    });

    await expect(database.checkSchemaCompatibility()).resolves.toEqual({
      status: "incompatible",
    });

    await database.close();
  });

  it("requires the A2 worker functions for the workflow runtime", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260828115502",
        minimumRuntimeRevision: "20260827114317",
      },
    ]);
    const database = createDatabase(connectionString, {
      runtime: "worker-readiness",
    });

    await expect(database.checkSchemaCompatibility()).resolves.toEqual({
      status: "incompatible",
    });

    await database.close();
  });

  it("rejects a pre-Auth database for the guarded web runtime", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260830020852",
        minimumRuntimeRevision: "20260827114317",
      },
    ]);
    const database = createDatabase(connectionString, {
      runtime: "web-readiness",
    });

    await expect(database.checkSchemaCompatibility()).resolves.toEqual({
      status: "incompatible",
    });

    await database.close();
  });
});

it("restricts retained attribution repair to an open worker handle", async () => {
  const worker = createDatabase(connectionString, { runtime: "worker" });
  const web = createDatabase(connectionString, { runtime: "web" });
  const request = {
    evidenceId: "00000000-0000-4000-8000-000000000001",
    now: new Date("2026-10-23T15:00:00Z"),
  };
  prismaClient.queryRaw.mockResolvedValueOnce([{ outcome: "attributed" }]);
  await expect(web.retryRetainedSendingAttribution(request)).rejects.toThrow(
    RuntimeDatabaseError,
  );
  await expect(
    web.listRetryableSendingAttribution({ limit: 50, now: request.now }),
  ).rejects.toThrow(RuntimeDatabaseError);
  await expect(worker.retryRetainedSendingAttribution(request)).resolves.toBe(
    "attributed",
  );
  await worker.close();
  await expect(worker.retryRetainedSendingAttribution(request)).rejects.toThrow(
    RuntimeDatabaseError,
  );
  await web.close();
});

it("serves the proposed action doors only to an open web handle", async () => {
  prismaClient.queryRaw.mockReset();
  const worker = createDatabase(connectionString, { runtime: "worker" });
  const web = createDatabase(connectionString, { runtime: "web" });
  const actor = {
    actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const proposalId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const correlationId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const calls = (database: typeof web) => [
    () =>
      database.createAgentProposedAction({
        ...actor,
        bindingsJson: [],
        displayJson: {},
        payloadJson: {},
        runnerToken: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        tier: "spend",
        toolCallId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        turnId: "99999999-9999-4999-8999-999999999999",
      }),
    () =>
      database.beginAgentProposedAction({
        ...actor,
        confirmKey: correlationId,
        excludedItemKeys: [],
        expectedPayloadSha256: "a".repeat(64),
        proposalId,
      }),
    () =>
      database.settleAgentProposedAction({
        ...actor,
        confirmKey: correlationId,
        correlationId,
        outcomeCode: "run_requested",
        proposalId,
        result: null,
        status: "executed",
      }),
    () => database.loadAgentProposedAction({ ...actor, proposalId }),
    () => database.loadAgentProposedActionOrigin({ ...actor, proposalId }),
    () =>
      database.findRequestedSourcingRun({
        ...actor,
        idempotencyKey: proposalId,
        roleId: "12121212-1212-4212-8212-121212121212",
        strategyId: "34343434-3434-4434-8434-343434343434",
      }),
    () =>
      database.dismissAgentProposedAction({
        ...actor,
        correlationId,
        expectedLockVersion: "0",
        proposalId,
      }),
  ];

  for (const call of calls(worker))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();

  prismaClient.queryRaw.mockResolvedValueOnce([
    { outcome: "not_found", proposalJson: null },
  ]);
  await expect(
    web.loadAgentProposedAction({ ...actor, proposalId }),
  ).resolves.toEqual({ outcome: "not_found" });
  expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);

  await web.close();
  prismaClient.queryRaw.mockClear();
  for (const call of calls(web))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();
  await worker.close();
});

it("serves the job watch reads only to an open web handle", async () => {
  prismaClient.queryRaw.mockReset();
  const worker = createDatabase(connectionString, { runtime: "worker" });
  const web = createDatabase(connectionString, { runtime: "web" });
  const actor = {
    actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const conversationId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const calls = (database: typeof web) => [
    () => database.loadAgentJobWatches({ ...actor, conversationId }),
    () => database.listAgentWaitingJobs({ ...actor, limit: 5 }),
  ];

  for (const call of calls(worker))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();

  prismaClient.queryRaw.mockResolvedValueOnce([
    { outcome: "not_found", watchesJson: null },
  ]);
  await expect(
    web.loadAgentJobWatches({ ...actor, conversationId }),
  ).resolves.toEqual({ outcome: "not_found" });
  prismaClient.queryRaw.mockResolvedValueOnce([
    { itemsJson: [], outcome: "loaded" },
  ]);
  await expect(
    web.listAgentWaitingJobs({ ...actor, limit: 5 }),
  ).resolves.toEqual({ outcome: "loaded", packs: [] });
  expect(prismaClient.queryRaw).toHaveBeenCalledTimes(2);

  await web.close();
  prismaClient.queryRaw.mockClear();
  for (const call of calls(web))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();
  await worker.close();
});

it("serves the agent conversation doors only to an open web handle", async () => {
  prismaClient.queryRaw.mockReset();
  const worker = createDatabase(connectionString, { runtime: "worker" });
  const web = createDatabase(connectionString, { runtime: "web" });
  const actor = {
    actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const runner = {
    ...actor,
    runnerToken: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  };
  const change = {
    ...actor,
    conversationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    correlationId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    expectedLockVersion: "0",
  };
  const calls = (database: typeof web) => [
    () =>
      database.requestAgentTurn({
        ...actor,
        conversationId: null,
        correlationId: change.correlationId,
        focusCompanyId: null,
        focusRoleId: null,
        idempotencyKey: change.conversationId,
        messageText: "Hello",
        retryOfTurnId: null,
      }),
    () =>
      database.recordAgentTurnStep({
        ...runner,
        assistantText: "a",
        cost: { status: "unknown" as const },
        displayJson: null,
        final: false,
        inputTokens: 0,
        outputTokens: 0,
        providerStateJson: null,
        stepIndex: 0,
      }),
    () =>
      database.beginAgentToolCall({
        ...runner,
        inputJson: {},
        personalData: "none",
        providerCallId: "call",
        tier: "read",
        toolCallId: change.conversationId,
        toolName: "find_people",
        toolVersion: 1,
      }),
    () =>
      database.settleAgentToolCall({
        ...runner,
        modelResultJson: null,
        outcomeReason: null,
        resultJson: null,
        resultKind: null,
        status: "refused",
        subjectPersonIds: [],
        toolCallId: change.conversationId,
      }),
    () => database.completeAgentTurn(runner),
    () => database.failAgentTurn({ ...runner, errorCode: "provider_timeout" }),
    () => database.loadAgentTurnControl(runner),
    () =>
      database.loadAgentTurnContext({ ...runner, fullTurns: 6, maxTurns: 20 }),
    () =>
      database.stopAgentTurn({
        ...actor,
        correlationId: change.correlationId,
        turnId: runner.turnId,
      }),
    () =>
      database.loadAgentConversation({
        ...actor,
        beforeOrdinal: null,
        conversationId: change.conversationId,
        limit: 10,
      }),
    () =>
      database.loadAgentConversationHead({
        ...actor,
        conversationId: change.conversationId,
      }),
    () =>
      database.findAgentConversationForRole({
        ...actor,
        roleId: change.conversationId,
      }),
    () => database.loadChatPilotEnrollment(actor),
    () =>
      database.listAgentConversations({
        ...actor,
        before: null,
        limit: 10,
        query: null,
        view: "recent",
      }),
    () =>
      database.renameAgentConversation({
        ...change,
        source: "member",
        title: "Title",
      }),
    () => database.archiveAgentConversation(change),
    () => database.restoreAgentConversation(change),
    () =>
      database.setAgentConversationFocus({
        ...change,
        companyId: null,
        roleId: null,
        source: null,
      }),
    () =>
      database.markAgentConversationViewed({
        ...actor,
        conversationId: change.conversationId,
      }),
    () =>
      database.setAgentConversationVisibility({
        ...change,
        visibility: "link",
      }),
  ];

  for (const call of calls(worker))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();

  prismaClient.queryRaw.mockResolvedValueOnce([
    { outcome: "not_found", turnStatus: null },
  ]);
  await expect(
    web.stopAgentTurn({
      ...actor,
      correlationId: change.correlationId,
      turnId: runner.turnId,
    }),
  ).resolves.toEqual({ outcome: "not_found" });
  expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);

  await web.close();
  prismaClient.queryRaw.mockClear();
  for (const call of calls(web))
    await expect(call()).rejects.toThrow(RuntimeDatabaseError);
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();
  await worker.close();
});

it("serves the agent transcript redaction door only to an open worker handle", async () => {
  prismaClient.queryRaw.mockReset();
  const web = createDatabase(connectionString, { runtime: "web" });
  const worker = createDatabase(connectionString, { runtime: "worker" });
  const request = {
    batchSize: 250,
    now: new Date("2026-11-13T10:00:00.000Z"),
  };

  await expect(web.redactExpiredAgentTranscripts(request)).rejects.toThrow(
    RuntimeDatabaseError,
  );
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();

  prismaClient.queryRaw.mockResolvedValueOnce([
    { clearedProviderStates: 1, redactedToolCalls: 2 },
  ]);
  await expect(worker.redactExpiredAgentTranscripts(request)).resolves.toEqual({
    providerStatesCleared: 1,
    toolCallsRedacted: 2,
  });
  expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);

  await worker.close();
  prismaClient.queryRaw.mockClear();
  await expect(worker.redactExpiredAgentTranscripts(request)).rejects.toThrow(
    RuntimeDatabaseError,
  );
  expect(prismaClient.queryRaw).not.toHaveBeenCalled();
  await web.close();
});

describe("agent audit context", () => {
  const actor = {
    actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const conversationId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const turnContext = {
    kind: "turn",
    runnerToken: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    toolCallId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    turnId: "99999999-9999-4999-8999-999999999999",
  } as const;
  const proposalContext = {
    confirmKey: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    kind: "proposal",
    proposedActionId: "12121212-1212-4212-8212-121212121212",
  } as const;
  const headRows = [{ outcome: "not_found", conversationJson: null }];
  const head = (database: ReturnType<typeof createDatabase>) =>
    database.loadAgentConversationHead({ ...actor, conversationId });

  beforeEach(async () => {
    await resetSharedDatabaseRuntimes();
    prismaClient.disconnect.mockReset().mockResolvedValue(undefined);
    prismaClient.executeRaw.mockReset().mockResolvedValue(1);
    prismaClient.queryRaw.mockReset().mockResolvedValue(headRows);
    prismaClient.transaction
      .mockReset()
      .mockImplementation((operations: readonly Promise<unknown>[]) =>
        Promise.all(operations),
      );
  });

  it("sends a plain query and no setting when no context is open", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });

    await expect(head(web)).resolves.toEqual({ outcome: "not_found" });

    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);
    expect(prismaClient.transaction).not.toHaveBeenCalled();
    expect(prismaClient.executeRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("sends the setting and the query in one batch transaction under a context", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });

    await expect(
      web.withAgentContext(turnContext, () => head(web)),
    ).resolves.toEqual({ outcome: "not_found" });

    expect(prismaClient.transaction).toHaveBeenCalledTimes(1);
    expect(prismaClient.transaction.mock.calls[0]?.[0]).toHaveLength(2);
    expect(prismaClient.executeRaw).toHaveBeenCalledTimes(1);
    const [strings, serialized] = prismaClient.executeRaw.mock.calls[0] as [
      readonly string[],
      string,
    ];
    expect(strings.join("?")).toBe(
      "select pg_catalog.set_config('provena.agent_context', ?, true)",
    );
    expect(JSON.parse(serialized)).toEqual({
      kind: "turn",
      runnerToken: turnContext.runnerToken,
      toolCallId: turnContext.toolCallId,
      turnId: turnContext.turnId,
      v: 1,
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(1);
    await web.close();
  });

  it("serializes a proposal context with exactly its own keys", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });

    await web.withAgentContext(proposalContext, () => head(web));

    const serialized = prismaClient.executeRaw.mock.calls[0]?.[1] as string;
    expect(JSON.parse(serialized)).toEqual({
      confirmKey: proposalContext.confirmKey,
      kind: "proposal",
      proposedActionId: proposalContext.proposedActionId,
      v: 1,
    });
    await web.close();
  });

  it("carries the context to every repository's query and to nothing after the run", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });
    prismaClient.queryRaw.mockResolvedValue([
      { outcome: "not_found", proposalJson: null },
    ]);

    await web.withAgentContext(turnContext, async () => {
      await Promise.all([
        web.loadAgentProposedAction({
          ...actor,
          proposalId: proposalContext.proposedActionId,
        }),
        web
          .loadAgentTurnAudit({ ...actor, turnId: turnContext.turnId })
          .catch(() => undefined),
        web.loadChatPilotEnrollment(actor).catch(() => undefined),
      ]);
      await head(web).catch(() => undefined);
    });

    expect(prismaClient.queryRaw).toHaveBeenCalledTimes(4);
    expect(prismaClient.transaction).toHaveBeenCalledTimes(4);

    prismaClient.transaction.mockClear();
    prismaClient.queryRaw.mockResolvedValue(headRows);
    await head(web);
    expect(prismaClient.transaction).not.toHaveBeenCalled();
    await web.close();
  });

  it("keeps a context out of calls that started outside it", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inside = web.withAgentContext(turnContext, async () => {
      await gate;
      return head(web);
    });

    await head(web);
    expect(prismaClient.transaction).not.toHaveBeenCalled();

    release();
    await inside;
    expect(prismaClient.transaction).toHaveBeenCalledTimes(1);
    await web.close();
  });

  it("keeps a context out of another handle that shares the pool", async () => {
    const first = createDatabase(connectionString, { runtime: "web" });
    const second = createDatabase(connectionString, { runtime: "web" });

    await first.withAgentContext(turnContext, async () => {
      await head(second);
    });

    expect(prismaClient.transaction).not.toHaveBeenCalled();
    await Promise.all([first.close(), second.close()]);
  });

  it("refuses a nested context before it runs", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });
    const inner = vi.fn(() => Promise.resolve("ran"));

    await expect(
      web.withAgentContext(turnContext, () =>
        web.withAgentContext(proposalContext, inner),
      ),
    ).rejects.toThrow(RuntimeDatabaseError);

    expect(inner).not.toHaveBeenCalled();
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it.each([
    [
      "an uppercase id",
      { ...turnContext, runnerToken: turnContext.runnerToken.toUpperCase() },
    ],
    ["an id that is not a uuid", { ...turnContext, toolCallId: "not-a-uuid" }],
    ["an extra key", { ...turnContext, extra: "x" }],
    [
      "a missing key",
      {
        kind: "turn",
        toolCallId: turnContext.toolCallId,
        turnId: turnContext.turnId,
      },
    ],
    ["proposal keys on a turn", { ...proposalContext, kind: "turn" }],
    ["turn keys on a proposal", { ...turnContext, kind: "proposal" }],
    ["an unknown kind", { ...turnContext, kind: "stop" }],
    ["nothing", null],
  ])("refuses %s without running", async (_name, context) => {
    const web = createDatabase(connectionString, { runtime: "web" });
    const run = vi.fn(() => Promise.resolve("ran"));

    await expect(web.withAgentContext(context as never, run)).rejects.toThrow(
      RuntimeDatabaseError,
    );

    expect(run).not.toHaveBeenCalled();
    await web.close();
  });

  it("refuses a worker handle and a closed handle", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    const web = createDatabase(connectionString, { runtime: "web" });
    const run = vi.fn(() => Promise.resolve("ran"));

    await expect(worker.withAgentContext(turnContext, run)).rejects.toThrow(
      RuntimeDatabaseError,
    );
    await web.close();
    await expect(web.withAgentContext(turnContext, run)).rejects.toThrow(
      RuntimeDatabaseError,
    );

    expect(run).not.toHaveBeenCalled();
    await worker.close();
  });

  it("surfaces a door the database rejected as a runtime error that leaks nothing", async () => {
    const web = createDatabase(connectionString, { runtime: "web" });
    prismaClient.transaction.mockRejectedValue(
      new Error(
        `agent_context_rejected ${turnContext.runnerToken} ${turnContext.turnId}`,
      ),
    );

    const failure = await web
      .withAgentContext(turnContext, () => head(web))
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RuntimeDatabaseError);
    expect((failure as Error).message).toBe(
      "The runtime database is unavailable.",
    );
    await web.close();
  });

  it("opens a context in one place only", async () => {
    // A query that did not go through the executor would write unattributed
    // audit rows, so the client may reach the pool directly only for the
    // schema probe and the read-only campaign members transaction.
    const source = await readFile(
      new URL("../src/client.ts", import.meta.url),
      "utf8",
    );
    expect(source.match(/\bclient\s*\.\$queryRaw\b/gu)).toHaveLength(3);
    expect(source.match(/\bclient\s*\.\$transaction\b/gu)).toHaveLength(2);
    expect(source.match(/\bclient\s*\.\$executeRaw\b/gu)).toHaveLength(1);
  });
});
