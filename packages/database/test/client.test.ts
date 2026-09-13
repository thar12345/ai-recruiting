import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeMemberEmail } from "@provena/domain";

const prismaClient = vi.hoisted(() => ({
  disconnect: vi.fn<() => Promise<void>>(),
  queryRaw: vi.fn(),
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
    readonly $queryRaw = prismaClient.queryRaw;
  },
}));

import {
  createDatabase,
  createDatabasePoolConfig,
  RuntimeDatabaseError,
} from "../src/client.js";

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
const strategyReviewBase = Object.freeze({
  actorAuthUserId: memberIdentity.authUserId,
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  expectedContentChecksum: "a".repeat(64),
  expectedCurrentVersionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  expectedRootLockVersion: 1,
  idempotencyKey: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
});
const strategyEditCommand = Object.freeze({
  ...strategyReviewBase,
  changeKind: "filters" as const,
  reason: "Refine the title filter.",
  replacementCriteria: null,
  replacementFilters: Object.freeze({
    hardConstraints: Object.freeze([]),
    root: Object.freeze({
      children: Object.freeze([
        Object.freeze({
          field: "current_title" as const,
          id: "title",
          kind: "text" as const,
          match: "phrase" as const,
          polarity: "include" as const,
          value: "Engineer",
        }),
      ]),
      id: "root",
      kind: "all" as const,
    }),
    schemaVersion: 1 as const,
  }),
});
const strategyAgentBase = Object.freeze({
  actorAuthUserId: memberIdentity.authUserId,
  actorMemberId: strategyReviewBase.actorMemberId,
  correlationId: strategyReviewBase.correlationId,
  expectedCompanyBrainVersionId: "11111111-1111-4111-8111-111111111111",
  expectedContentChecksum: strategyReviewBase.expectedContentChecksum,
  expectedCurrentVersionId: strategyReviewBase.expectedCurrentVersionId,
  expectedRoleBrainVersionId: "22222222-2222-4222-8222-222222222222",
  expectedRootLockVersion: 1,
  idempotencyKey: strategyReviewBase.idempotencyKey,
  roleId: strategyReviewBase.roleId,
});
const strategyAgentWorkflow = Object.freeze({
  correlationId: strategyAgentBase.correlationId,
  jobId: "33333333-3333-4333-8333-333333333333",
  outboxEventId: "44444444-4444-4444-8444-444444444444",
  workflowRunId: "strategy-agent-synthetic-run",
});
const strategyAgentInvocation = Object.freeze({
  aiRunId: "55555555-5555-4555-8555-555555555555",
  claimToken: "66666666-6666-4666-8666-666666666666",
  inputTokenCount: 0,
  jobId: strategyAgentWorkflow.jobId,
  outputTokenCount: 0,
  providerResponseId: null,
  usageMeasurementStatus: "unknown" as const,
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
  beforeEach(() => {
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
      max: 3,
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

  it("keeps Strategy review commands web-only and readiness worker-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(worker.approve(strategyReviewBase)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(worker.edit(strategyEditCommand)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await worker.close();

    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(
      web.loadApprovedForSourcing({ roleId: strategyReviewBase.roleId }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("keeps Role activation and Sourcing Run commands and reads web-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      worker.activateRoleForSourcing({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunPreparation({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(worker.startSourcingRun({} as never)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      worker.loadSourcingRunSummary({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunRoutes({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await worker.close();
  });

  it("keeps Search execution worker-only and replacement authorization web-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      worker.authorizeSourcingSearchReplacement({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await worker.close();

    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(
      web.registerSourcingRunWorkflow({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.reserveSourcingSearchAttempt({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.markSourcingSearchAttemptCalling({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.settleSourcingSearchAttempt({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadSourcingSearchReceipt({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.ingestSourcingSearchReceiptChunk({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("keeps Sourcing surface reads and overrides web-only and surface work worker-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      worker.loadSourcingSurfaceSnapshot({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunHistory({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunResultsPage({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunHardExclusions({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.confirmRecentContactOverride({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.requestCandidateEnrichment({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await worker.close();

    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(
      web.surfaceSourcingRunResults({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("keeps Sourcing batch controls web-only and delivery and recovery worker-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      worker.loadSourcingRunProgress({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadSourcingRunRetryQuote({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.retrySourcingRunMissing({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.closeSourcingRunWithFailures({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(worker.cancelSourcingRun({} as never)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await worker.close();

    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(
      web.loadSourcingEvaluationDeliveryPage({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.reserveSourcingEvaluationDelivery({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.acknowledgeSourcingEvaluationDelivery({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.markSourcingEvaluationDeliveryFailed({} as never),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(web.recoverSourcingWork({} as never)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(web.reconcileSourcingRun({} as never)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
  });

  it("keeps Strategy agent member commands web-only and worker commands worker-only", async () => {
    const worker = createDatabase(connectionString, { runtime: "worker" });
    await expect(
      worker.submitMessage({
        ...strategyAgentBase,
        conversationId: null,
        message: "Explain the current Strategy.",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.retryTurn({
        ...strategyAgentBase,
        terminalJobId: strategyAgentWorkflow.jobId,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.reject({
        actorAuthUserId: strategyAgentBase.actorAuthUserId,
        actorMemberId: strategyAgentBase.actorMemberId,
        correlationId: strategyAgentBase.correlationId,
        idempotencyKey: strategyAgentBase.idempotencyKey,
        proposalChecksum: "b".repeat(64),
        proposalId: "77777777-7777-4777-8777-777777777777",
        roleId: strategyAgentBase.roleId,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.confirm({
        actorAuthUserId: strategyAgentBase.actorAuthUserId,
        actorMemberId: strategyAgentBase.actorMemberId,
        correlationId: strategyAgentBase.correlationId,
        expectedContentChecksum: strategyAgentBase.expectedContentChecksum,
        expectedCurrentVersionId: strategyAgentBase.expectedCurrentVersionId,
        expectedRootLockVersion: strategyAgentBase.expectedRootLockVersion,
        idempotencyKey: strategyAgentBase.idempotencyKey,
        proposalChecksum: "b".repeat(64),
        proposalId: "77777777-7777-4777-8777-777777777777",
        roleId: strategyAgentBase.roleId,
        warningAcknowledged: false,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadConversation({
        actorAuthUserId: strategyAgentBase.actorAuthUserId,
        actorMemberId: strategyAgentBase.actorMemberId,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: strategyAgentBase.roleId,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();

    const web = createDatabase(connectionString, { runtime: "web" });
    await expect(
      web.claimStrategyAgentTurn({
        ...strategyAgentWorkflow,
        claimToken: strategyAgentInvocation.claimToken,
        leaseSeconds: 120,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadStrategyAgentInput({
        claimToken: strategyAgentInvocation.claimToken,
        jobId: strategyAgentWorkflow.jobId,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.heartbeatStrategyAgentTurn({
        claimToken: strategyAgentInvocation.claimToken,
        jobId: strategyAgentWorkflow.jobId,
        leaseSeconds: 120,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.completeStrategyAgentTurn({
        ...strategyAgentInvocation,
        diffChecksum: null,
        output: {
          kind: "grounded_explanation",
          message: "The current Strategy is grounded in the approved Brains.",
          schemaVersion: 1,
          sources: [
            {
              claimKey: "explanation",
              sourceKey: "role_source_001",
              sourceKind: "role_brain_item",
            },
          ],
        },
        proposalChecksum: null,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.failStrategyAgentTurn({
        ...strategyAgentInvocation,
        errorCode: "provider_timeout",
        retryable: true,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.deadLetterStrategyAgentTurn(strategyAgentWorkflow),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();
    await web.close();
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

  it("returns the database compatibility head and floor", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260913190100",
        minimumRuntimeRevision: "20260908022000",
      },
    ]);
    const database = createDatabase(connectionString, {
      runtime: "web-readiness",
    });

    await expect(database.checkSchemaCompatibility()).resolves.toEqual({
      currentRevision: "20260913190100",
      minimumRuntimeRevision: "20260908022000",
      status: "compatible",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledOnce();

    await database.close();
  });

  // The web reads per-stage coverage and released routes; the worker claims
  // Stage-2 work under its own lease and records a retried lost connection.
  it.each(["web-readiness", "worker-readiness"] as const)(
    "refuses a database without the PRO-211 scoring revisions for %s",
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
