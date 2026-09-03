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
    expect(prismaClient.queryRaw).not.toHaveBeenCalled();

    await database.close();
  });

  it("returns the database compatibility head and floor", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260902230000",
        minimumRuntimeRevision: "20260827114317",
      },
    ]);
    const database = createDatabase(connectionString, {
      runtime: "web-readiness",
    });

    await expect(database.checkSchemaCompatibility()).resolves.toEqual({
      currentRevision: "20260902230000",
      minimumRuntimeRevision: "20260827114317",
      status: "compatible",
    });
    expect(prismaClient.queryRaw).toHaveBeenCalledOnce();

    await database.close();
  });

  // The Outreach tab reads each mailbox's person and the stored per-mailbox
  // send cap, so the web runtime must refuse a database that predates them
  // even if dashboard reads are present.
  it("refuses a database below the web runtime floor", async () => {
    prismaClient.queryRaw.mockResolvedValue([
      {
        currentRevision: "20260901090000",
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
