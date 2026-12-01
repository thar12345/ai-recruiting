import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type {
  RecordMarketTrackingLookupCommand,
  RequestMarketCompanyPeerTrackingPortCommand,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createMarketCompanyTrackingRepository,
  type MarketCompanyTrackingQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  claim: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  company: "22222222-2222-4222-8222-222222222222",
  conflict: "44444444-4444-4444-8444-444444444444",
  correlation: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  holder: "55555555-5555-4555-8555-555555555555",
  job: "66666666-6666-4666-8666-666666666666",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  request: "11111111-1111-4111-8111-111111111111",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const lease = new Date("2026-11-29T12:11:00.000Z");

function repository(rows: unknown) {
  const execute = vi
    .fn<MarketCompanyTrackingQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketCompanyTrackingRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

/** The door a call names, from the template the executor received. */
function door(execute: ReturnType<typeof repository>["execute"]): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}

const requested = (overrides: Record<string, unknown> = {}) => ({
  marketCompanyId: null,
  outcome: "queued",
  requestId: ids.request,
  requestStatus: "pending",
  wasReplayed: false,
  ...overrides,
});
const requestedNothing = (outcome: string) => ({
  marketCompanyId: null,
  outcome,
  requestId: null,
  requestStatus: null,
  wasReplayed: false,
});

describe("requesting a company as a Member", () => {
  const command = {
    correlationId: ids.correlation,
    domain: "acme.com",
    idempotencyKey: ids.key,
    name: "Acme Labs",
  };

  it("calls the door with the actor, the text and the keys, and reads each outcome", async () => {
    const { execute, port } = repository([requested()]);
    expect(await port.requestMarketCompanyTracking(actor, command)).toEqual({
      marketCompanyId: null,
      outcome: "queued",
      requestId: ids.request,
      requestStatus: "pending",
      wasReplayed: false,
    });
    expect(door(execute)).toBe("private.request_market_company_tracking");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      "Acme Labs",
      "acme.com",
      ids.key,
      ids.correlation,
    ]);
    for (const outcome of ["tracked", "already_tracked"]) {
      const answered = repository([
        requested({
          marketCompanyId: ids.company,
          outcome,
          requestStatus: "tracked",
        }),
      ]);
      expect(
        await answered.port.requestMarketCompanyTracking(actor, command),
      ).toMatchObject({ marketCompanyId: ids.company, outcome });
    }
    for (const outcome of [
      "idempotency_conflict",
      "invalid_request",
      "actor_forbidden",
    ]) {
      const refused = repository([requestedNothing(outcome)]);
      expect(
        await refused.port.requestMarketCompanyTracking(actor, command),
      ).toEqual({ outcome });
    }
  });

  it("reads a replay of a queued request that has moved on", async () => {
    const { port } = repository([
      requested({
        marketCompanyId: ids.company,
        requestStatus: "tracked",
        wasReplayed: true,
      }),
    ]);
    expect(
      await port.requestMarketCompanyTracking(actor, command),
    ).toMatchObject({ outcome: "queued", wasReplayed: true });
  });

  it("refuses a row the door could not have written", async () => {
    for (const row of [
      requested({ outcome: "merged" }),
      requested({ requestStatus: "tracked" }),
      requested({ marketCompanyId: ids.company }),
      requested({ outcome: "tracked", requestStatus: "pending" }),
      requested({ outcome: "tracked", requestStatus: "tracked" }),
      requested({ requestId: "not-a-uuid" }),
      { ...requested(), memberId: ids.member },
      { ...requestedNothing("invalid_request"), wasReplayed: true },
      { ...requestedNothing("invalid_request"), requestId: ids.request },
    ]) {
      await expect(
        repository([row]).port.requestMarketCompanyTracking(actor, command),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([]).port.requestMarketCompanyTracking(actor, command),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([requested(), requested()]).port.requestMarketCompanyTracking(
        actor,
        command,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for an input the door would refuse", async () => {
    const { execute, port } = repository([requested()]);
    for (const bad of [
      { ...command, idempotencyKey: "nope" },
      { ...command, correlationId: "" },
      { ...command, name: "" },
      { ...command, name: "x".repeat(301) },
      { ...command, domain: "d".repeat(254) },
    ]) {
      await expect(
        port.requestMarketCompanyTracking(actor, bad),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      port.requestMarketCompanyTracking(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        command,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failed query into the runtime error", async () => {
    const execute = vi
      .fn<MarketCompanyTrackingQueryExecutor>()
      .mockRejectedValue(new Error("password=secret at host"));
    const port = createMarketCompanyTrackingRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(
      port.requestMarketCompanyTracking(actor, command),
    ).rejects.toThrow("database unavailable");
  });
});

describe("stopping a tracking", () => {
  const command = {
    correlationId: ids.correlation,
    expectedLockVersion: 3,
    idempotencyKey: ids.key,
    marketCompanyId: ids.company,
  };
  const row = (overrides: Record<string, unknown> = {}) => ({
    lockVersion: 4,
    outcome: "untracked",
    wasReplayed: false,
    ...overrides,
  });

  it("reads every outcome", async () => {
    const { execute, port } = repository([row()]);
    expect(await port.untrackMarketCompany(actor, command)).toEqual({
      lockVersion: 4,
      outcome: "untracked",
      wasReplayed: false,
    });
    expect(door(execute)).toBe("private.untrack_market_company_by_member");
    for (const outcome of [
      "untracked",
      "unchanged",
      "conflict",
      "idempotency_conflict",
    ]) {
      expect(
        await repository([row({ outcome })]).port.untrackMarketCompany(
          actor,
          command,
        ),
      ).toMatchObject({ lockVersion: 4, outcome });
    }
    expect(
      await repository([
        row({ outcome: "untracked", wasReplayed: true }),
      ]).port.untrackMarketCompany(actor, command),
    ).toMatchObject({ wasReplayed: true });
    for (const outcome of ["not_found", "invalid_request", "actor_forbidden"]) {
      expect(
        await repository([
          row({ lockVersion: null, outcome }),
        ]).port.untrackMarketCompany(actor, command),
      ).toEqual({ outcome });
    }
  });

  it("refuses a row the door could not have written", async () => {
    for (const bad of [
      row({ lockVersion: null }),
      row({ lockVersion: -1 }),
      row({ outcome: "conflict", wasReplayed: true }),
      row({ lockVersion: 4, outcome: "not_found" }),
      row({ outcome: "stopped" }),
    ]) {
      await expect(
        repository([bad]).port.untrackMarketCompany(actor, command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for a lock version the door would refuse", async () => {
    const { execute, port } = repository([row()]);
    await expect(
      port.untrackMarketCompany(actor, { ...command, expectedLockVersion: -1 }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.untrackMarketCompany(actor, {
        ...command,
        expectedLockVersion: 1.5,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("reading a request", () => {
  const view = (overrides: Record<string, unknown> = {}) => ({
    createdAt: "2026-11-29T07:13:57.123456+00:00",
    domain: "acme.com",
    entryReason: "member",
    marketCompanyId: null,
    name: "Acme Labs",
    requestId: ids.request,
    resultCode: null,
    settledAt: null,
    status: "pending",
    ...overrides,
  });
  const loaded = (requestJson: unknown) => ({
    outcome: "loaded",
    requestJson,
  });

  it("reads a request and its dates", async () => {
    const { execute, port } = repository([loaded(view())]);
    const result = await port.loadMarketTrackingRequest(actor, ids.request);
    expect(door(execute)).toBe("private.load_market_tracking_request");
    expect(result).toMatchObject({
      outcome: "loaded",
      request: {
        domain: "acme.com",
        entryReason: "member",
        requestId: ids.request,
        resultCode: null,
        settledAt: null,
        status: "pending",
      },
    });
    expect(
      result.outcome === "loaded" && result.request.createdAt.toISOString(),
    ).toBe("2026-11-29T07:13:57.123Z");
  });

  it("reads a tracked request with its company and a request that never matched", async () => {
    const tracked = repository([
      loaded(
        view({
          marketCompanyId: ids.company,
          resultCode: "identifier_match",
          settledAt: "2026-11-29T07:13:58+00:00",
          status: "tracked",
        }),
      ),
    ]);
    expect(
      await tracked.port.loadMarketTrackingRequest(actor, ids.request),
    ).toMatchObject({
      request: { marketCompanyId: ids.company, status: "tracked" },
    });
    const unsent = repository([
      loaded(
        view({
          domain: null,
          resultCode: "cap_reached",
          settledAt: "2026-11-29T07:13:58+00:00",
          status: "not_sent",
        }),
      ),
    ]);
    expect(
      await unsent.port.loadMarketTrackingRequest(actor, ids.request),
    ).toMatchObject({ request: { domain: null, status: "not_sent" } });
  });

  it("answers the two refusals with no document", async () => {
    for (const outcome of ["not_found", "actor_forbidden"]) {
      expect(
        await repository([
          { outcome, requestJson: null },
        ]).port.loadMarketTrackingRequest(actor, ids.request),
      ).toEqual({ outcome });
    }
  });

  it("refuses a document with a Member or a Crustdata id, or one the table would refuse", async () => {
    for (const bad of [
      loaded(view({ requestedByMemberId: ids.member })),
      loaded(view({ crustCompanyId: "3630001" })),
      loaded(view({ status: "tracked", resultCode: "confirmed" })),
      loaded(view({ resultCode: "confirmed" })),
      loaded(
        view({
          resultCode: "not_matched",
          settledAt: "2026-11-29T07:13:58+00:00",
          status: "tracked",
        }),
      ),
      loaded(
        view({
          resultCode: null,
          settledAt: "2026-11-29T07:13:58+00:00",
          status: "not_sent",
        }),
      ),
      loaded(view({ entryReason: "role_target" })),
      loaded(view({ name: "" })),
      loaded(view({ createdAt: "yesterday" })),
      loaded(null),
      { outcome: "not_found", requestJson: view() },
    ]) {
      await expect(
        repository([bad]).port.loadMarketTrackingRequest(actor, ids.request),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an id that is not a uuid", async () => {
    const { execute, port } = repository([loaded(view())]);
    await expect(port.loadMarketTrackingRequest(actor, "x")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("listing and resolving conflicts", () => {
  const company = (n: number) => ({
    domain: `c${n}.example.test`,
    exaCompanyId: `exa-${n}`,
    marketCompanyId: n === 1 ? ids.holder : ids.company,
    name: `Company ${n}`,
  });
  const conflict = (overrides: Record<string, unknown> = {}) => ({
    claimant: company(2),
    conflictId: ids.conflict,
    createdAt: "2026-11-29T07:13:57+00:00",
    holder: company(1),
    kind: "domain",
    lockVersion: 0,
    source: "market_row",
    value: "c1.example.test",
    ...overrides,
  });
  const listed = (conflicts: readonly unknown[], truncated = false) => ({
    conflictsJson: { conflicts, truncated },
    outcome: "loaded",
  });

  it("reads the open conflicts with both companies", async () => {
    const { execute, port } = repository([listed([conflict()])]);
    const result = await port.loadMarketCompanyIdentifierConflicts(actor);
    expect(door(execute)).toBe(
      "private.load_market_company_identifier_conflicts",
    );
    expect(result).toMatchObject({
      conflicts: [
        {
          claimant: { exaCompanyId: "exa-2" },
          holder: { exaCompanyId: "exa-1" },
          kind: "domain",
          lockVersion: 0,
          source: "market_row",
        },
      ],
      outcome: "loaded",
      truncated: false,
    });
    expect(
      await repository([listed([])]).port.loadMarketCompanyIdentifierConflicts(
        actor,
      ),
    ).toEqual({ conflicts: [], outcome: "loaded", truncated: false });
    expect(
      await repository([
        { conflictsJson: null, outcome: "actor_forbidden" },
      ]).port.loadMarketCompanyIdentifierConflicts(actor),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it("reads a full page that says more are open", async () => {
    const page = Array.from({ length: 200 }, () => conflict());
    expect(
      await repository([
        listed(page, true),
      ]).port.loadMarketCompanyIdentifierConflicts(actor),
    ).toMatchObject({ truncated: true });
  });

  it("refuses what the list door could not have written", async () => {
    const page = Array.from({ length: 201 }, () => conflict());
    for (const bad of [
      listed(page),
      listed([conflict()], true),
      listed([conflict({ kind: "name" })]),
      listed([conflict({ source: "member" })]),
      listed([conflict({ claimant: company(1) })]),
      listed([conflict({ value: "" })]),
      listed([conflict({ lockVersion: -1 })]),
      listed([conflict({ resolvedByMemberId: ids.member })]),
      listed([conflict({ holder: { ...company(1), memberId: ids.member } })]),
      { conflictsJson: null, outcome: "loaded" },
      { conflictsJson: { conflicts: [] }, outcome: "loaded" },
      {
        conflictsJson: { conflicts: [], truncated: false },
        outcome: "actor_forbidden",
      },
    ]) {
      await expect(
        repository([bad]).port.loadMarketCompanyIdentifierConflicts(actor),
      ).rejects.toThrow("database unavailable");
    }
  });

  const command = {
    conflictId: ids.conflict,
    correlationId: ids.correlation,
    expectedLockVersion: 0,
    resolution: "moved_to_claimant" as const,
  };

  it("reads every resolve outcome", async () => {
    const { execute, port } = repository([
      { lockVersion: 1, outcome: "resolved" },
    ]);
    expect(
      await port.resolveMarketCompanyIdentifierConflict(actor, command),
    ).toEqual({ lockVersion: 1, outcome: "resolved" });
    expect(door(execute)).toBe(
      "private.resolve_market_company_identifier_conflict",
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.conflict,
      "moved_to_claimant",
      0,
      ids.correlation,
    ]);
    for (const outcome of ["unchanged", "stale", "conflict"]) {
      expect(
        await repository([
          { lockVersion: 2, outcome },
        ]).port.resolveMarketCompanyIdentifierConflict(actor, command),
      ).toEqual({ lockVersion: 2, outcome });
    }
    for (const outcome of ["not_found", "invalid_request", "actor_forbidden"]) {
      expect(
        await repository([
          { lockVersion: null, outcome },
        ]).port.resolveMarketCompanyIdentifierConflict(actor, command),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown row and sends nothing for a resolution the door does not know", async () => {
    await expect(
      repository([
        { lockVersion: 1, outcome: "merged" },
      ]).port.resolveMarketCompanyIdentifierConflict(actor, command),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { lockVersion: null, outcome: "resolved" },
      ]).port.resolveMarketCompanyIdentifierConflict(actor, command),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([
      { lockVersion: 1, outcome: "resolved" },
    ]);
    await expect(
      port.resolveMarketCompanyIdentifierConflict(actor, {
        ...command,
        resolution: "merged" as never,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("asking for a peer and finding a company", () => {
  const command: RequestMarketCompanyPeerTrackingPortCommand = {
    correlationId: ids.correlation,
    crustCompanyId: "3630001",
    domain: "acme.com",
    idempotencyKey: "role-study:1:3630001",
    name: "Acme Labs",
  };
  const peer = (overrides: Record<string, unknown> = {}) => ({
    marketCompanyId: null,
    outcome: "queued",
    requestId: ids.request,
    wasReplayed: false,
    ...overrides,
  });

  it("calls the door and reads each outcome", async () => {
    const { execute, port } = repository([peer()]);
    expect(await port.requestMarketCompanyPeerTracking(command)).toEqual({
      marketCompanyId: null,
      outcome: "queued",
      requestId: ids.request,
      wasReplayed: false,
    });
    expect(door(execute)).toBe("private.request_market_company_peer_tracking");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      "role-study:1:3630001",
      "Acme Labs",
      "acme.com",
      "3630001",
      ids.correlation,
    ]);
    expect(
      await repository([
        peer({ marketCompanyId: ids.company, outcome: "tracked" }),
      ]).port.requestMarketCompanyPeerTracking(command),
    ).toMatchObject({ marketCompanyId: ids.company, outcome: "tracked" });
    expect(
      await repository([
        peer({ outcome: "conflict" }),
      ]).port.requestMarketCompanyPeerTracking(command),
    ).toMatchObject({ marketCompanyId: null, outcome: "conflict" });
    for (const outcome of [
      "limit_reached",
      "idempotency_conflict",
      "invalid_request",
    ]) {
      expect(
        await repository([
          peer({ outcome, requestId: null }),
        ]).port.requestMarketCompanyPeerTracking(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses a row the door could not have written", async () => {
    for (const bad of [
      peer({ outcome: "tracked" }),
      peer({ marketCompanyId: ids.company, outcome: "conflict" }),
      peer({ marketCompanyId: ids.company }),
      peer({ outcome: "limit_reached" }),
      peer({ outcome: "limit_reached", requestId: null, wasReplayed: true }),
      peer({ outcome: "waiting" }),
    ]) {
      await expect(
        repository([bad]).port.requestMarketCompanyPeerTracking(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an input the door would refuse", async () => {
    const { execute, port } = repository([peer()]);
    for (const bad of [
      { ...command, idempotencyKey: "" },
      { ...command, idempotencyKey: "k".repeat(196) },
      { ...command, name: "" },
      { ...command, crustCompanyId: "0123" },
      { ...command, correlationId: "x" },
    ]) {
      await expect(port.requestMarketCompanyPeerTracking(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("finds a company by an identifier and never by a name", async () => {
    const { execute, port } = repository([
      {
        exaCompanyId: "exa-1",
        marketCompanyId: ids.company,
        outcome: "found",
        trackingStatus: "dormant",
      },
    ]);
    expect(
      await port.findMarketCompanyByIdentifier("domain", "acme.com"),
    ).toEqual({
      exaCompanyId: "exa-1",
      marketCompanyId: ids.company,
      outcome: "found",
      trackingStatus: "dormant",
    });
    expect(door(execute)).toBe("private.find_market_company_by_identifier");
    for (const outcome of ["not_found", "invalid_request"]) {
      expect(
        await repository([
          {
            exaCompanyId: null,
            marketCompanyId: null,
            outcome,
            trackingStatus: null,
          },
        ]).port.findMarketCompanyByIdentifier("exa_id", "exa-1"),
      ).toEqual({ outcome });
    }
    await expect(
      port.findMarketCompanyByIdentifier("name" as never, "Acme"),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        {
          exaCompanyId: "exa-1",
          marketCompanyId: ids.company,
          outcome: "found",
          trackingStatus: "paused",
        },
      ]).port.findMarketCompanyByIdentifier("exa_id", "exa-1"),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        {
          exaCompanyId: "exa-1",
          marketCompanyId: ids.company,
          outcome: "not_found",
          trackingStatus: null,
        },
      ]).port.findMarketCompanyByIdentifier("exa_id", "exa-1"),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the job doors", () => {
  const claimRow = (overrides: Record<string, unknown> = {}) => ({
    claimToken: ids.claim,
    domain: "acme.com",
    entryReason: "peer",
    finalAttempt: false,
    leaseExpiresAt: lease,
    name: "Acme Labs",
    outcome: "claimed",
    queryText: "Acme Labs acme.com",
    requestId: ids.request,
    ...overrides,
  });
  const claimNothing = (outcome: string, leaseExpiresAt: unknown = null) => ({
    claimToken: null,
    domain: null,
    entryReason: null,
    finalAttempt: null,
    leaseExpiresAt,
    name: null,
    outcome,
    queryText: null,
    requestId: null,
  });

  it("reads a claim, a busy lease and the answers that carry nothing", async () => {
    const { execute, port } = repository([claimRow()]);
    expect(await port.claimMarketTrackingRequest(ids.job)).toEqual({
      claimToken: ids.claim,
      domain: "acme.com",
      entryReason: "peer",
      finalAttempt: false,
      leaseExpiresAt: "2026-11-29T12:11:00.000Z",
      name: "Acme Labs",
      outcome: "claimed",
      queryText: "Acme Labs acme.com",
      requestId: ids.request,
    });
    expect(door(execute)).toBe("private.claim_market_tracking_request");
    expect(
      await repository([
        claimRow({ domain: null }),
      ]).port.claimMarketTrackingRequest(ids.job),
    ).toMatchObject({ domain: null });
    expect(
      await repository([
        claimNothing("busy", lease),
      ]).port.claimMarketTrackingRequest(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found", "interrupted"]) {
      expect(
        await repository([
          claimNothing(outcome),
        ]).port.claimMarketTrackingRequest(ids.job),
      ).toEqual({ outcome });
    }
  });

  it("refuses a claim the door could not have written", async () => {
    for (const bad of [
      claimRow({ queryText: "" }),
      claimRow({ queryText: "q".repeat(201) }),
      claimRow({ name: "" }),
      claimRow({ domain: "" }),
      claimRow({ entryReason: "news_event" }),
      claimRow({ leaseExpiresAt: "tomorrow" }),
      claimRow({ crustCompanyId: "3630001" }),
      { ...claimNothing("stale"), claimToken: ids.claim },
      claimNothing("busy"),
      claimNothing("stale", lease),
      claimNothing("paused"),
    ]) {
      await expect(
        repository([bad]).port.claimMarketTrackingRequest(ids.job),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([claimRow()]).port.claimMarketTrackingRequest("x"),
    ).rejects.toThrow("database unavailable");
  });

  it("begins a lookup, and reads every outcome", async () => {
    const { execute, port } = repository([
      { outcome: "admitted", requestId: ids.request },
    ]);
    expect(
      await port.beginMarketTrackingLookup({
        claimToken: ids.claim,
        jobRunId: ids.job,
        skipReason: null,
      }),
    ).toEqual({ outcome: "admitted", requestId: ids.request });
    expect(door(execute)).toBe("private.begin_market_tracking_lookup");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.job, ids.claim, null]);
    for (const outcome of ["query_refused", "cap_reached"]) {
      expect(
        await repository([
          { outcome, requestId: ids.request },
        ]).port.beginMarketTrackingLookup({
          claimToken: ids.claim,
          jobRunId: ids.job,
          skipReason: outcome === "query_refused" ? "query_refused" : null,
        }),
      ).toEqual({ outcome });
    }
    for (const outcome of ["stale", "invalid_request"]) {
      expect(
        await repository([
          { outcome, requestId: null },
        ]).port.beginMarketTrackingLookup({
          claimToken: ids.claim,
          jobRunId: ids.job,
          skipReason: null,
        }),
      ).toEqual({ outcome });
    }
    for (const bad of [
      { outcome: "admitted", requestId: null },
      { outcome: "stale", requestId: ids.request },
      { outcome: "retry", requestId: null },
    ]) {
      await expect(
        repository([bad]).port.beginMarketTrackingLookup({
          claimToken: ids.claim,
          jobRunId: ids.job,
          skipReason: null,
        }),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      port.beginMarketTrackingLookup({
        claimToken: ids.claim,
        jobRunId: ids.job,
        skipReason: "something" as never,
      }),
    ).rejects.toThrow("database unavailable");
  });

  const record = (
    overrides: Partial<RecordMarketTrackingLookupCommand["record"]> = {},
  ): RecordMarketTrackingLookupCommand["record"] => ({
    costMicroUsd: 6_500,
    costReported: true,
    domain: "acme.com",
    errorCode: null,
    name: "Acme Labs Inc",
    outcome: "resolved",
    providerCompanyId: "exa-1",
    ...overrides,
  });
  const recordCommand = (
    overrides: Partial<RecordMarketTrackingLookupCommand["record"]> = {},
    finalRound = false,
  ): RecordMarketTrackingLookupCommand => ({
    claimToken: ids.claim,
    finalRound,
    jobRunId: ids.job,
    record: record(overrides),
  });

  it("records a lookup with the operands in order, and reads every outcome", async () => {
    const { execute, port } = repository([
      {
        marketCompanyId: ids.company,
        outcome: "recorded",
        requestStatus: "tracked",
      },
    ]);
    expect(await port.recordMarketTrackingLookup(recordCommand())).toEqual({
      marketCompanyId: ids.company,
      outcome: "recorded",
      requestStatus: "tracked",
    });
    expect(door(execute)).toBe("private.record_market_tracking_lookup");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.claim,
      "resolved",
      "exa-1",
      "Acme Labs Inc",
      "acme.com",
      6_500,
      true,
      null,
      false,
    ]);
    for (const [status, code] of [
      ["not_confirmed", "unresolved"],
      ["failed", "failed"],
      ["not_sent", "not_sent"],
    ] as const) {
      expect(
        await repository([
          { marketCompanyId: null, outcome: "recorded", requestStatus: status },
        ]).port.recordMarketTrackingLookup(
          recordCommand({
            costMicroUsd: 0,
            costReported: false,
            domain: null,
            errorCode: code === "unresolved" ? null : "provider_unavailable",
            name: null,
            outcome: code,
            providerCompanyId: null,
          }),
        ),
      ).toMatchObject({ outcome: "recorded", requestStatus: status });
    }
    expect(
      await repository([
        {
          marketCompanyId: null,
          outcome: "released",
          requestStatus: "pending",
        },
      ]).port.recordMarketTrackingLookup(
        recordCommand(
          {
            costMicroUsd: 0,
            costReported: false,
            domain: null,
            errorCode: "provider_rate_limited",
            name: null,
            outcome: "not_sent",
            providerCompanyId: null,
          },
          false,
        ),
      ),
    ).toEqual({
      marketCompanyId: null,
      outcome: "released",
      requestStatus: "pending",
    });
    expect(
      await repository([
        {
          marketCompanyId: ids.company,
          outcome: "unchanged",
          requestStatus: "tracked",
        },
      ]).port.recordMarketTrackingLookup(recordCommand()),
    ).toMatchObject({ outcome: "unchanged" });
    for (const outcome of ["not_found", "invalid_request"]) {
      expect(
        await repository([
          { marketCompanyId: null, outcome, requestStatus: null },
        ]).port.recordMarketTrackingLookup(recordCommand()),
      ).toEqual({ marketCompanyId: null, outcome, requestStatus: null });
    }
  });

  it("refuses a record answer the door could not have written", async () => {
    for (const bad of [
      { marketCompanyId: null, outcome: "recorded", requestStatus: "tracked" },
      {
        marketCompanyId: ids.company,
        outcome: "recorded",
        requestStatus: "failed",
      },
      {
        marketCompanyId: null,
        outcome: "recorded",
        requestStatus: "dispatching",
      },
      {
        marketCompanyId: ids.company,
        outcome: "released",
        requestStatus: "pending",
      },
      { marketCompanyId: null, outcome: "released", requestStatus: "tracked" },
      {
        marketCompanyId: ids.company,
        outcome: "not_found",
        requestStatus: null,
      },
      { marketCompanyId: null, outcome: "merged", requestStatus: "tracked" },
    ]) {
      await expect(
        repository([bad]).port.recordMarketTrackingLookup(recordCommand()),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for a record the door would refuse", async () => {
    const { execute, port } = repository([
      {
        marketCompanyId: ids.company,
        outcome: "recorded",
        requestStatus: "tracked",
      },
    ]);
    for (const bad of [
      recordCommand({ providerCompanyId: null }),
      recordCommand({ name: null }),
      recordCommand({ errorCode: "provider_unavailable" }),
      recordCommand({ errorCode: "lookup_interrupted" as never }),
      recordCommand({ costMicroUsd: -1 }),
      recordCommand({ costMicroUsd: 1_000_000_001 }),
      recordCommand({ costMicroUsd: 1.5 }),
      recordCommand({ outcome: "unresolved" }),
      recordCommand({ outcome: "merged" as never }),
      recordCommand({ providerCompanyId: "e".repeat(65) }),
      { ...recordCommand(), finalRound: "yes" as never },
      { ...recordCommand(), claimToken: "x" },
    ]) {
      await expect(port.recordMarketTrackingLookup(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails a job with a code, or releases it with none", async () => {
    const { execute, port } = repository([{ outcome: "ended" }]);
    expect(
      await port.failMarketTrackingRequest({
        claimToken: ids.claim,
        jobRunId: ids.job,
        release: false,
        resultCode: "gate_busy",
      }),
    ).toEqual({ outcome: "ended" });
    expect(door(execute)).toBe("private.fail_market_tracking_request");
    for (const outcome of [
      "released",
      "stale",
      "not_found",
      "invalid_request",
    ]) {
      expect(
        await repository([{ outcome }]).port.failMarketTrackingRequest({
          claimToken: ids.claim,
          jobRunId: ids.job,
          release: outcome === "released",
          resultCode: outcome === "released" ? null : "gate_unavailable",
        }),
      ).toEqual({ outcome });
    }
    for (const bad of [
      { release: true, resultCode: "gate_busy" as const },
      { release: false, resultCode: null },
      { release: false, resultCode: "cap_reached" as never },
    ]) {
      await expect(
        port.failMarketTrackingRequest({
          claimToken: ids.claim,
          jobRunId: ids.job,
          ...bad,
        }),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([{ outcome: "paused" }]).port.failMarketTrackingRequest({
        claimToken: ids.claim,
        jobRunId: ids.job,
        release: true,
        resultCode: null,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("dead-letters a job and reads a lease that is still live", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(await port.deadLetterMarketTrackingRequest(ids.job)).toEqual({
      outcome: "dead_lettered",
    });
    expect(door(execute)).toBe("private.dead_letter_market_tracking_request");
    for (const outcome of ["replayed", "not_found"]) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterMarketTrackingRequest(ids.job),
      ).toEqual({ outcome });
    }
    expect(
      await repository([
        { outcome: "busy", retryAt: lease },
      ]).port.deadLetterMarketTrackingRequest(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-29T12:11:00.000Z" });
    for (const bad of [
      { outcome: "busy", retryAt: null },
      { outcome: "replayed", retryAt: lease },
      { outcome: "retry", retryAt: null },
    ]) {
      await expect(
        repository([bad]).port.deadLetterMarketTrackingRequest(ids.job),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the company tracking runtime guards", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  const peerCommand = {
    correlationId: ids.correlation,
    crustCompanyId: null,
    domain: null,
    idempotencyKey: "role-study:1:1",
    name: "Acme Labs",
  };
  const trackCommand = {
    correlationId: ids.correlation,
    domain: null,
    idempotencyKey: ids.key,
    name: "Acme Labs",
  };

  it("serves the five Member doors to the web runtime only", async () => {
    prisma.query.mockResolvedValueOnce([requested()]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.requestMarketCompanyTracking(actor, trackCommand),
    ).resolves.toMatchObject({ outcome: "queued" });
    await expect(
      web.requestMarketCompanyPeerTracking(peerCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.findMarketCompanyByIdentifier("domain", "acme.com"),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.claimMarketTrackingRequest(ids.job),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    await expect(
      web.requestMarketCompanyTracking(actor, trackCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.untrackMarketCompany(actor, {
        correlationId: ids.correlation,
        expectedLockVersion: 0,
        idempotencyKey: ids.key,
        marketCompanyId: ids.company,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadMarketTrackingRequest(actor, ids.request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadMarketCompanyIdentifierConflicts(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.resolveMarketCompanyIdentifierConflict(actor, {
        conflictId: ids.conflict,
        correlationId: ids.correlation,
        expectedLockVersion: 0,
        resolution: "kept_holder",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).toHaveBeenCalledOnce();
  });

  it("serves the seven job doors to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce([
      {
        marketCompanyId: null,
        outcome: "queued",
        requestId: ids.request,
        wasReplayed: false,
      },
    ]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.requestMarketCompanyPeerTracking(peerCommand),
    ).resolves.toMatchObject({ outcome: "queued" });
    await expect(
      worker.requestMarketCompanyTracking(actor, trackCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadMarketTrackingRequest(actor, ids.request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    for (const call of [
      () => worker.requestMarketCompanyPeerTracking(peerCommand),
      () => worker.findMarketCompanyByIdentifier("domain", "acme.com"),
      () => worker.claimMarketTrackingRequest(ids.job),
      () =>
        worker.beginMarketTrackingLookup({
          claimToken: ids.claim,
          jobRunId: ids.job,
          skipReason: null,
        }),
      () =>
        worker.recordMarketTrackingLookup({
          claimToken: ids.claim,
          finalRound: false,
          jobRunId: ids.job,
          record: record(),
        }),
      () =>
        worker.failMarketTrackingRequest({
          claimToken: ids.claim,
          jobRunId: ids.job,
          release: true,
          resultCode: null,
        }),
      () => worker.deadLetterMarketTrackingRequest(ids.job),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).toHaveBeenCalledOnce();
  });

  function record() {
    return {
      costMicroUsd: 0,
      costReported: false,
      domain: null,
      errorCode: null,
      name: null,
      outcome: "unresolved" as const,
      providerCompanyId: null,
    };
  }
});
