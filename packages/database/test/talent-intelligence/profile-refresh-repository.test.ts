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
  PersonProfileRefreshStoredRow,
  RecordPersonProfileRefreshCommand,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createPersonProfileRefreshRepository,
  type PersonProfileRefreshQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  actor: "11111111-1111-4111-8111-111111111111",
  auth: "11111111-1111-4111-8111-111111111112",
  correlation: "99999999-9999-4999-8999-999999999999",
  other: "44444444-4444-4444-8444-444444444444",
  person: "22222222-2222-4222-8222-222222222222",
  refresh: "55555555-5555-4555-8555-555555555555",
  role: "33333333-3333-4333-8333-333333333333",
  snapshot: "66666666-6666-4666-8666-666666666666",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<PersonProfileRefreshQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    ...createPersonProfileRefreshRepository(execute, error),
  };
}

type Executor = ReturnType<typeof repository>["execute"];

/** The door a call names, from the template the executor received. */
function door(execute: Executor): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}
/** The values a call sent, in order. */
function sent(execute: Executor): readonly unknown[] {
  return execute.mock.calls[0]!.slice(1);
}

const view = (overrides: Record<string, unknown> = {}) => ({
  checkedAt: null,
  outcome: null,
  refreshId: ids.refresh,
  requestedAt: "2026-11-30T10:00:00+00:00",
  requestedFor: "member",
  resultCode: null,
  roleId: null,
  status: "pending",
  ...overrides,
});

const requestRow = (overrides: Record<string, unknown> = {}) => [
  {
    nextEligibleAt: null,
    outcome: "requested",
    reason: null,
    refreshJson: view(),
    ...overrides,
  },
];

const memberCommand = {
  actorAuthUserId: ids.auth,
  actorMemberId: ids.actor,
  correlationId: ids.correlation,
  idempotencyKey: "ask-1",
  personId: ids.person,
  roleId: null,
};
const poolCommand = {
  correlationId: ids.correlation,
  idempotencyKey: "match-1",
  personId: ids.person,
  roleId: ids.role,
};

describe("the request doors", () => {
  it("send the Member, the person, the Role, the key and the correlation id in that order", async () => {
    const { execute, member } = repository(requestRow());
    const answer = await member.requestPersonProfileRefresh({
      ...memberCommand,
      actorAuthUserId: ids.auth.toUpperCase(),
      roleId: ids.role,
    });
    expect(door(execute)).toBe("private.request_person_profile_refresh");
    expect(sent(execute)).toEqual([
      ids.actor,
      ids.auth,
      ids.person,
      ids.role,
      "ask-1",
      ids.correlation,
    ]);
    expect(answer).toEqual({
      nextEligibleAt: null,
      outcome: "requested",
      reason: null,
      refresh: {
        checkedAt: null,
        outcome: null,
        refreshId: ids.refresh,
        requestedAt: new Date("2026-11-30T10:00:00.000Z"),
        requestedFor: "member",
        resultCode: null,
        roleId: null,
        status: "pending",
      },
    });
    expect(Object.isFrozen(answer)).toBe(true);
  });

  it("send no Member to the pool's door", async () => {
    const { execute, worker } = repository(requestRow());
    await worker.requestPersonProfileRefreshForPoolMatch(poolCommand);
    expect(door(execute)).toBe(
      "private.request_person_profile_refresh_for_pool_match",
    );
    expect(sent(execute)).toEqual([
      ids.person,
      ids.role,
      "match-1",
      ids.correlation,
    ]);
  });

  it("read every outcome with exactly the fields it carries", async () => {
    const waits = new Date("2026-12-30T10:00:00.000Z");
    const cases: readonly [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ][] = [
      [
        "already_requested",
        { refreshJson: view({ status: "dispatching" }) },
        { reason: null },
      ],
      [
        "recently_checked",
        { nextEligibleAt: waits, refreshJson: null },
        { nextEligibleAt: waits, refresh: null },
      ],
      [
        "not_found_recently",
        { nextEligibleAt: waits, refreshJson: null },
        { nextEligibleAt: waits, refresh: null },
      ],
      [
        "not_refreshable",
        { reason: "merged", refreshJson: null },
        { reason: "merged", refresh: null },
      ],
      ["suppressed", { refreshJson: null }, { refresh: null }],
      ["person_not_found", { refreshJson: null }, { refresh: null }],
      ["role_not_found", { refreshJson: null }, { refresh: null }],
      ["idempotency_conflict", { refreshJson: null }, { refresh: null }],
      ["invalid_request", { refreshJson: null }, { refresh: null }],
      ["actor_forbidden", { refreshJson: null }, { refresh: null }],
    ];
    for (const [outcome, row, expected] of cases) {
      const { member } = repository(requestRow({ outcome, ...row }));
      expect(
        await member.requestPersonProfileRefresh(memberCommand),
      ).toMatchObject({ outcome, ...expected });
    }
  });

  it("refuse an actor_forbidden from the pool's door, which has no actor", async () => {
    const { worker } = repository(
      requestRow({ outcome: "actor_forbidden", refreshJson: null }),
    );
    await expect(
      worker.requestPersonProfileRefreshForPoolMatch(poolCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuse a result that does not fit its outcome", async () => {
    const bad: readonly Record<string, unknown>[] = [
      { refreshJson: null },
      { refreshJson: view({ extra: 1 }) },
      { refreshJson: view({ requestedFor: "someone" }) },
      { refreshJson: view({ status: "waiting" }) },
      { refreshJson: view({ outcome: "bogus" }) },
      { refreshJson: view({ resultCode: "bogus" }) },
      { refreshJson: view({ requestedAt: "not a date" }) },
      { refreshJson: view({ refreshId: "nope" }) },
      { outcome: "recently_checked", refreshJson: null, nextEligibleAt: null },
      {
        outcome: "recently_checked",
        refreshJson: view(),
        nextEligibleAt: new Date(),
      },
      { outcome: "suppressed", refreshJson: null, nextEligibleAt: new Date() },
      { outcome: "suppressed", refreshJson: null, reason: "merged" },
      { outcome: "not_refreshable", refreshJson: null, reason: null },
      { outcome: "not_refreshable", refreshJson: null, reason: "bogus" },
      { outcome: "bogus" },
    ];
    for (const overrides of bad) {
      const { member } = repository(requestRow(overrides));
      await expect(
        member.requestPersonProfileRefresh(memberCommand),
      ).rejects.toThrow("database unavailable");
    }
    for (const rows of [
      [],
      [...requestRow(), ...requestRow()],
      [{ ...requestRow()[0], extra: 1 }],
    ]) {
      const { member } = repository(rows);
      await expect(
        member.requestPersonProfileRefresh(memberCommand),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuse a malformed command without a call", async () => {
    const { execute, member, worker } = repository(requestRow());
    for (const bad of [
      { ...memberCommand, personId: "nope" },
      { ...memberCommand, actorMemberId: "nope" },
      { ...memberCommand, roleId: "nope" },
      { ...memberCommand, correlationId: "nope" },
      { ...memberCommand, idempotencyKey: "" },
      { ...memberCommand, idempotencyKey: "k".repeat(129) },
    ]) {
      await expect(member.requestPersonProfileRefresh(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    await expect(
      worker.requestPersonProfileRefreshForPoolMatch({
        ...poolCommand,
        roleId: null as unknown as string,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
    await member.requestPersonProfileRefresh({
      ...memberCommand,
      idempotencyKey: "k".repeat(128),
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

const loaded = (overrides: Record<string, unknown> = {}) => ({
  lastCheckedAt: "2026-11-30T10:00:00+00:00",
  lastOutcome: "moved",
  moves: [
    {
      detectedAt: "2026-11-30T10:00:00+00:00",
      fromMarketCompanyId: ids.other,
      fromName: "Acme",
      movedMonth: "2026-08-01",
      toMarketCompanyId: null,
      toName: "Globex",
    },
  ],
  nextEligibleAt: "2026-12-30T10:00:00+00:00",
  openRefresh: null,
  personId: ids.person,
  profileObservedAt: "2026-11-30T10:00:00+00:00",
  refreshable: true,
  refreshes: [
    view({
      checkedAt: "2026-11-30T10:00:00+00:00",
      outcome: "moved",
      status: "completed",
    }),
  ],
  stale: false,
  ...overrides,
});
const loadRow = (outcome: string, refreshJson: unknown) => [
  { outcome, refreshJson },
];
const loadCommand = {
  actorAuthUserId: ids.auth,
  actorMemberId: ids.actor,
  personId: ids.person,
};

describe("the Member read", () => {
  it("sends the pair and the person and reads the whole document", async () => {
    const { execute, member } = repository(loadRow("loaded", loaded()));
    const answer = await member.loadPersonProfileRefreshes(loadCommand);
    expect(door(execute)).toBe("private.load_person_profile_refreshes");
    expect(sent(execute)).toEqual([ids.actor, ids.auth, ids.person]);
    expect(answer).toMatchObject({ outcome: "loaded" });
    if (answer.outcome !== "loaded") throw new Error("expected loaded");
    expect(answer.refreshes).toMatchObject({
      lastCheckedAt: new Date("2026-11-30T10:00:00.000Z"),
      lastOutcome: "moved",
      nextEligibleAt: new Date("2026-12-30T10:00:00.000Z"),
      openRefresh: null,
      personId: ids.person,
      refreshable: true,
      stale: false,
    });
    expect(answer.refreshes.moves).toEqual([
      {
        detectedAt: new Date("2026-11-30T10:00:00.000Z"),
        fromMarketCompanyId: ids.other,
        fromName: "Acme",
        movedMonth: "2026-08-01",
        toMarketCompanyId: null,
        toName: "Globex",
      },
    ]);
    expect(answer.refreshes.refreshes).toHaveLength(1);
  });

  it("reads a person never checked, with an open request", async () => {
    const { member } = repository(
      loadRow(
        "loaded",
        loaded({
          lastCheckedAt: null,
          lastOutcome: null,
          moves: [],
          nextEligibleAt: null,
          openRefresh: view(),
          profileObservedAt: null,
          refreshes: [view()],
          stale: true,
        }),
      ),
    );
    const answer = await member.loadPersonProfileRefreshes(loadCommand);
    if (answer.outcome !== "loaded") throw new Error("expected loaded");
    expect(answer.refreshes.openRefresh?.status).toBe("pending");
    expect(answer.refreshes.lastCheckedAt).toBeNull();
    expect(answer.refreshes.profileObservedAt).toBeNull();
  });

  it("reads the two refusals and refuses a document that comes with one", async () => {
    for (const outcome of ["actor_forbidden", "person_not_found"] as const) {
      const { member } = repository(loadRow(outcome, null));
      expect(await member.loadPersonProfileRefreshes(loadCommand)).toEqual({
        outcome,
      });
    }
    const { member } = repository(loadRow("person_not_found", loaded()));
    await expect(
      member.loadPersonProfileRefreshes(loadCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a document with an unknown key, too many items, or a malformed value", async () => {
    const tooMany = Array.from({ length: 11 }, () => view());
    const bad: readonly Record<string, unknown>[] = [
      { extra: 1 },
      { refreshes: tooMany },
      {
        moves: Array.from({ length: 6 }, () => loaded().moves[0]),
      },
      { moves: [{ ...loaded().moves[0], movedMonth: "2026-08-15" }] },
      { moves: [{ ...loaded().moves[0], cost: 5 }] },
      { moves: [{ ...loaded().moves[0], fromMarketCompanyId: "nope" }] },
      { lastOutcome: "bogus" },
      { stale: "no" },
      { personId: "nope" },
      { refreshes: [view({ idempotencyKey: "k" })] },
      { openRefresh: view({ status: "bogus" }) },
    ];
    for (const overrides of bad) {
      const { member } = repository(loadRow("loaded", loaded(overrides)));
      await expect(
        member.loadPersonProfileRefreshes(loadCommand),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, member: guarded } = repository(
      loadRow("loaded", loaded()),
    );
    await expect(
      guarded.loadPersonProfileRefreshes({ ...loadCommand, personId: "nope" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the Ready pool queue door", () => {
  it("sends the limit and the correlation id and reads the count", async () => {
    const { execute, worker } = repository([
      { outcome: "queued", queuedCount: 3 },
    ]);
    expect(
      await worker.queueReadyPoolProfileRefreshes({
        correlationId: ids.correlation,
        limit: 25,
      }),
    ).toEqual({ outcome: "queued", queuedCount: 3 });
    expect(door(execute)).toBe("private.queue_ready_pool_profile_refreshes");
    expect(sent(execute)).toEqual([25, ids.correlation]);
  });

  it("reads empty and invalid_request, and refuses a count the outcome cannot have", async () => {
    expect(
      await repository([
        { outcome: "empty", queuedCount: 0 },
      ]).worker.queueReadyPoolProfileRefreshes({
        correlationId: ids.correlation,
        limit: 25,
      }),
    ).toEqual({ outcome: "empty", queuedCount: 0 });
    expect(
      await repository([
        { outcome: "invalid_request", queuedCount: null },
      ]).worker.queueReadyPoolProfileRefreshes({
        correlationId: ids.correlation,
        limit: 25,
      }),
    ).toEqual({ outcome: "invalid_request", queuedCount: null });
    for (const row of [
      { outcome: "queued", queuedCount: 0 },
      { outcome: "queued", queuedCount: 201 },
      { outcome: "empty", queuedCount: 1 },
      { outcome: "invalid_request", queuedCount: 0 },
      { outcome: "bogus", queuedCount: 1 },
      { outcome: "queued", queuedCount: null },
    ]) {
      await expect(
        repository([row]).worker.queueReadyPoolProfileRefreshes({
          correlationId: ids.correlation,
          limit: 25,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a limit outside 1 to 200 without a call", async () => {
    const { execute, worker } = repository([
      { outcome: "queued", queuedCount: 1 },
    ]);
    for (const limit of [0, 201, 1.5, Number.NaN]) {
      await expect(
        worker.queueReadyPoolProfileRefreshes({
          correlationId: ids.correlation,
          limit,
        }),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      worker.queueReadyPoolProfileRefreshes({
        correlationId: "nope",
        limit: 5,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

const claimRow = (
  refreshes: readonly unknown[],
  outcome = "claimed",
  interruptedCount: number | null = 0,
) => [{ interruptedCount, outcome, refreshesJson: refreshes }];
const claimed = (n: number, requestedFor = "member") => ({
  refreshId: `7e1f${String(n).padStart(4, "0")}-b3c4-4d5e-9f60-a7b8c9d0e1f2`,
  requestedFor,
});

describe("the claim door", () => {
  it("sends the limit and the excluded ids and reads the requests in order", async () => {
    const { execute, worker } = repository(
      claimRow([claimed(1), claimed(2, "ready_pool")]),
    );
    const answer = await worker.claimPersonProfileRefreshes({
      excludedRefreshIds: [ids.refresh.toUpperCase()],
      limit: 5,
    });
    expect(door(execute)).toBe("private.claim_person_profile_refreshes");
    expect(sent(execute)).toEqual([5, [ids.refresh]]);
    expect(answer).toEqual({
      interruptedCount: 0,
      outcome: "claimed",
      refreshes: [claimed(1), claimed(2, "ready_pool")],
    });
  });

  it("reads empty with the interrupted count, and invalid_request", async () => {
    expect(
      await repository(
        claimRow([], "empty", 2),
      ).worker.claimPersonProfileRefreshes({
        excludedRefreshIds: [],
        limit: 5,
      }),
    ).toEqual({ interruptedCount: 2, outcome: "empty", refreshes: [] });
    expect(
      await repository([
        {
          interruptedCount: null,
          outcome: "invalid_request",
          refreshesJson: null,
        },
      ]).worker.claimPersonProfileRefreshes({
        excludedRefreshIds: [],
        limit: 5,
      }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a claim that names too many, repeats one, or fits no outcome", async () => {
    const bad: readonly (readonly unknown[])[] = [
      claimRow([claimed(1), claimed(1)]),
      claimRow([
        claimed(1),
        claimed(2),
        claimed(3),
        claimed(4),
        claimed(5),
        claimed(6),
      ]),
      claimRow([]),
      claimRow([claimed(1)], "empty"),
      claimRow([{ ...claimed(1), extra: 1 }]),
      claimRow([claimed(1, "someone")]),
      claimRow([{ refreshId: "nope", requestedFor: "member" }]),
      claimRow([claimed(1)], "claimed", 101),
      claimRow([claimed(1)], "claimed", null),
      claimRow([claimed(1)], "bogus"),
      [
        {
          interruptedCount: 0,
          outcome: "invalid_request",
          refreshesJson: [],
        },
      ],
    ];
    for (const rows of bad) {
      await expect(
        repository(rows).worker.claimPersonProfileRefreshes({
          excludedRefreshIds: [],
          limit: 5,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a limit or excluded list the door would refuse, without a call", async () => {
    const { execute, worker } = repository(claimRow([claimed(1)]));
    const excluded = Array.from({ length: 501 }, () => ids.refresh);
    for (const command of [
      { excludedRefreshIds: [], limit: 0 },
      { excludedRefreshIds: [], limit: 21 },
      { excludedRefreshIds: excluded, limit: 5 },
      { excludedRefreshIds: ["nope"], limit: 5 },
      { excludedRefreshIds: null as unknown as string[], limit: 5 },
    ]) {
      await expect(worker.claimPersonProfileRefreshes(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
    await worker.claimPersonProfileRefreshes({
      excludedRefreshIds: excluded.slice(0, 500),
      limit: 20,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

const entry = (overrides: Record<string, unknown> = {}) => ({
  employerDomain: "acme.example",
  employerName: "Acme",
  endDate: null,
  providerCompanyId: "1001",
  startDate: { precision: "month", value: "2023-01" },
  title: "Engineer",
  ...overrides,
});
const history = (overrides: Record<string, unknown> = {}) => ({
  currentEmployment: [entry()],
  evidence: {
    currentOmittedByLimitCount: null,
    currentReceivedCount: null,
    employmentTruncated: false,
    pastOmittedByLimitCount: null,
    pastReceivedCount: null,
  },
  pastEmployment: [],
  provider: "crust",
  schemaVersion: 4,
  ...overrides,
});

const beginRow = (overrides: Record<string, unknown> = {}) => [
  {
    linkedinUrl: "https://www.linkedin.com/in/synthetic",
    nextEligibleAt: null,
    outcome: "admitted",
    previousHistory: history(),
    previousSnapshotId: ids.snapshot,
    resultCode: null,
    ...overrides,
  },
];
const bare = (outcome: string, overrides: Record<string, unknown> = {}) =>
  beginRow({
    linkedinUrl: null,
    outcome,
    previousHistory: null,
    previousSnapshotId: null,
    ...overrides,
  });

describe("the begin door", () => {
  it("sends the request and reads the URL, the snapshot and the history", async () => {
    const { execute, worker } = repository(beginRow());
    const answer = await worker.beginPersonProfileRefresh({
      refreshId: ids.refresh,
    });
    expect(door(execute)).toBe("private.begin_person_profile_refresh");
    expect(sent(execute)).toEqual([ids.refresh]);
    expect(answer).toMatchObject({
      linkedinUrl: "https://www.linkedin.com/in/synthetic",
      nextEligibleAt: null,
      outcome: "admitted",
      previousSnapshotId: ids.snapshot,
      resultCode: null,
    });
    expect(answer.previousHistory).toMatchObject({
      provider: "crust",
      schemaVersion: 4,
      truncated: false,
    });
    expect(answer.previousHistory?.jobs).toHaveLength(1);
  });

  it("hands on a history that does not read as null, and a redacted one as null", async () => {
    for (const previousHistory of [
      null,
      history({ provider: "import" }),
      { jobs: [] },
    ]) {
      const answer = await repository(
        beginRow({ previousHistory }),
      ).worker.beginPersonProfileRefresh({ refreshId: ids.refresh });
      expect(answer.outcome).toBe("admitted");
      expect(answer.previousHistory).toBeNull();
    }
  });

  it("reads waiting, ended and every bare outcome", async () => {
    const waits = new Date("2026-11-30T10:00:04.000Z");
    expect(
      await repository(
        bare("waiting", { nextEligibleAt: waits }),
      ).worker.beginPersonProfileRefresh({ refreshId: ids.refresh }),
    ).toMatchObject({ nextEligibleAt: waits, outcome: "waiting" });
    expect(
      await repository(
        bare("ended", { resultCode: "suppressed" }),
      ).worker.beginPersonProfileRefresh({ refreshId: ids.refresh }),
    ).toMatchObject({ outcome: "ended", resultCode: "suppressed" });
    for (const outcome of [
      "cap_reached",
      "daily_limit_reached",
      "not_eligible",
      "not_found",
      "invalid_request",
    ]) {
      expect(
        await repository(bare(outcome)).worker.beginPersonProfileRefresh({
          refreshId: ids.refresh,
        }),
      ).toEqual({
        linkedinUrl: null,
        nextEligibleAt: null,
        outcome,
        previousHistory: null,
        previousSnapshotId: null,
        resultCode: null,
      });
    }
  });

  it("refuses an answer with a field its outcome cannot carry or lacks one it must", async () => {
    const bad: readonly (readonly unknown[])[] = [
      beginRow({ linkedinUrl: null }),
      beginRow({ linkedinUrl: "" }),
      beginRow({ resultCode: "suppressed" }),
      beginRow({ nextEligibleAt: new Date() }),
      beginRow({ previousSnapshotId: "nope" }),
      bare("waiting"),
      bare("waiting", { nextEligibleAt: new Date(), resultCode: "merged" }),
      bare("ended"),
      bare("ended", { resultCode: "bogus" }),
      bare("ended", { resultCode: "merged", nextEligibleAt: new Date() }),
      bare("cap_reached", { resultCode: "merged" }),
      bare("cap_reached", { linkedinUrl: "https://www.linkedin.com/in/x" }),
      bare("cap_reached", { previousHistory: history() }),
      bare("not_eligible", { previousSnapshotId: ids.snapshot }),
      bare("bogus"),
      [{ ...beginRow()[0], extra: 1 }],
      [],
    ];
    for (const rows of bad) {
      await expect(
        repository(rows).worker.beginPersonProfileRefresh({
          refreshId: ids.refresh,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a malformed id without a call", async () => {
    const { execute, worker } = repository(beginRow());
    await expect(
      worker.beginPersonProfileRefresh({ refreshId: "nope" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the history door", () => {
  const command = {
    profileJson: { schemaVersion: 4 },
    provider: "crust" as const,
    schemaVersion: 4,
  };

  it("sends the provider, the schema and the profile and reads the history", async () => {
    const { execute, worker } = repository([
      { history: history(), outcome: "read" },
    ]);
    const answer = await worker.readProfileCareerHistory(command);
    expect(door(execute)).toBe("private.read_profile_career_history");
    expect(sent(execute)).toEqual(["crust", 4, '{"schemaVersion":4}']);
    expect(answer.outcome).toBe("read");
    if (answer.outcome !== "read") throw new Error("expected read");
    expect(answer.history?.jobs).toHaveLength(1);
  });

  it("reads an unreadable history as null and invalid_request as bare", async () => {
    expect(
      await repository([
        { history: { jobs: [] }, outcome: "read" },
      ]).worker.readProfileCareerHistory(command),
    ).toEqual({ history: null, outcome: "read" });
    expect(
      await repository([
        { history: null, outcome: "invalid_request" },
      ]).worker.readProfileCareerHistory(command),
    ).toEqual({ outcome: "invalid_request" });
    for (const row of [
      { history: history(), outcome: "invalid_request" },
      { history: history(), outcome: "bogus" },
      { history: history(), outcome: "read", extra: 1 },
    ]) {
      await expect(
        repository([row]).worker.readProfileCareerHistory(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an unknown provider, a profile that is not an object and a bad schema without a call", async () => {
    const { execute, worker } = repository([
      { history: history(), outcome: "read" },
    ]);
    for (const bad of [
      { ...command, provider: "import" as unknown as "crust" },
      { ...command, profileJson: [] },
      { ...command, profileJson: null },
      { ...command, schemaVersion: 0 },
    ]) {
      await expect(worker.readProfileCareerHistory(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

const storedRow = (
  overrides: Record<string, unknown> = {},
): PersonProfileRefreshStoredRow =>
  ({
    contentChecksum: "a".repeat(64),
    currentCompanyName: "Globex",
    currentTitle: "Principal",
    firstName: "Synthetic",
    fullName: "Synthetic Person",
    headline: null,
    lastName: "Person",
    linkedinUrl: "https://www.linkedin.com/in/synthetic",
    photoUrl: null,
    profileJson: { schemaVersion: 4 },
    providerPersonId: "4242",
    ...overrides,
  }) as unknown as PersonProfileRefreshStoredRow;
const moveRecord = (overrides: Record<string, unknown> = {}) => ({
  fromDomain: null,
  fromName: "Acme",
  fromProvider: "crust" as const,
  fromProviderCompanyId: "1",
  movedMonth: "2026-08-01",
  toDomain: "globex.example",
  toName: "Globex",
  toProviderCompanyId: "2",
  ...overrides,
});
const recordRow = (
  outcome: string,
  refreshOutcome: string | null = null,
  resultCode: string | null = null,
) => [{ outcome, refreshOutcome, resultCode }];
const matched = (
  overrides: Record<string, unknown> = {},
): RecordPersonProfileRefreshCommand =>
  ({
    answer: "matched",
    creditsUsedMilli: 1000,
    move: moveRecord(),
    refreshId: ids.refresh,
    row: storedRow(),
    ...overrides,
  }) as RecordPersonProfileRefreshCommand;

describe("the record door", () => {
  it("sends the answer, the credits, the retry-after, the code, the row and the move in that order", async () => {
    const { execute, worker } = repository(recordRow("recorded", "moved"));
    const answer = await worker.recordPersonProfileRefresh(matched());
    expect(door(execute)).toBe("private.record_person_profile_refresh");
    const values = sent(execute);
    expect(values.slice(0, 5)).toEqual([
      ids.refresh,
      "matched",
      1000,
      null,
      null,
    ]);
    expect(Object.keys(JSON.parse(values[5] as string)).sort()).toEqual([
      "contentChecksum",
      "currentCompanyName",
      "currentTitle",
      "firstName",
      "fullName",
      "headline",
      "lastName",
      "linkedinUrl",
      "photoUrl",
      "profileJson",
      "providerPersonId",
    ]);
    expect(JSON.parse(values[6] as string)).toEqual(moveRecord());
    expect(answer).toEqual({
      outcome: "recorded",
      refreshOutcome: "moved",
      resultCode: null,
    });
  });

  it("sends a matched answer without a move as a null move", async () => {
    const { execute, worker } = repository(recordRow("recorded", "changed"));
    await worker.recordPersonProfileRefresh(matched({ move: null }));
    expect(sent(execute)[6]).toBeNull();
  });

  it("sends each other answer with only the values it carries", async () => {
    const cases: readonly [
      RecordPersonProfileRefreshCommand,
      readonly unknown[],
    ][] = [
      [
        { answer: "not_found", creditsUsedMilli: 0, refreshId: ids.refresh },
        [ids.refresh, "not_found", 0, null, null, null, null],
      ],
      [
        { answer: "redacted", creditsUsedMilli: null, refreshId: ids.refresh },
        [ids.refresh, "redacted", null, null, null, null, null],
      ],
      [
        {
          answer: "refused",
          errorCode: "provider_rate_limited",
          refreshId: ids.refresh,
          retryAfterMs: 5000,
        },
        [
          ids.refresh,
          "refused",
          null,
          5000,
          "provider_rate_limited",
          null,
          null,
        ],
      ],
      [
        {
          answer: "failed",
          creditsUsedMilli: 1000,
          errorCode: "payload_refused",
          refreshId: ids.refresh,
        },
        [ids.refresh, "failed", 1000, null, "payload_refused", null, null],
      ],
      [
        {
          answer: "ambiguous",
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          refreshId: ids.refresh,
        },
        [ids.refresh, "ambiguous", null, null, "provider_timeout", null, null],
      ],
    ];
    for (const [command, values] of cases) {
      const { execute, worker } = repository(recordRow("released"));
      await worker.recordPersonProfileRefresh(command);
      expect(sent(execute)).toEqual(values);
    }
  });

  it("reads every outcome", async () => {
    expect(
      await repository(
        recordRow("recorded", null, "retries_exhausted"),
      ).worker.recordPersonProfileRefresh(matched()),
    ).toEqual({
      outcome: "recorded",
      refreshOutcome: null,
      resultCode: "retries_exhausted",
    });
    for (const outcome of [
      "released",
      "unchanged",
      "not_found",
      "invalid_request",
    ]) {
      expect(
        await repository(recordRow(outcome)).worker.recordPersonProfileRefresh(
          matched(),
        ),
      ).toEqual({ outcome, refreshOutcome: null, resultCode: null });
    }
  });

  it("refuses a result that does not fit", async () => {
    for (const rows of [
      recordRow("released", "changed"),
      recordRow("released", null, "merged"),
      recordRow("recorded", "bogus"),
      recordRow("recorded", null, "bogus"),
      recordRow("bogus"),
      [{ ...recordRow("recorded")[0], extra: 1 }],
      [],
    ]) {
      await expect(
        repository(rows).worker.recordPersonProfileRefresh(matched()),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a command the door would refuse, without a call", async () => {
    const { execute, worker } = repository(recordRow("recorded", "moved"));
    const bad: readonly RecordPersonProfileRefreshCommand[] = [
      matched({ refreshId: "nope" }),
      matched({ creditsUsedMilli: 1_000_001 }),
      matched({ creditsUsedMilli: -1 }),
      matched({ creditsUsedMilli: 1.5 }),
      matched({ row: storedRow({ contentChecksum: "ABC" }) }),
      matched({ row: storedRow({ extra: 1 }) }),
      matched({ row: storedRow({ fullName: " padded " }) }),
      matched({ row: storedRow({ fullName: "" }) }),
      matched({ row: storedRow({ profileJson: [] }) }),
      matched({
        row: storedRow({ providerPersonId: null, linkedinUrl: null }),
      }),
      matched({ row: storedRow({ firstName: "x".repeat(151) }) }),
      matched({ move: moveRecord({ movedMonth: "2026-08-15" }) }),
      matched({ move: moveRecord({ fromProvider: "import" }) }),
      matched({ move: { ...moveRecord(), extra: 1 } }),
      matched({ move: moveRecord({ toName: "x".repeat(301) }) }),
      {
        answer: "refused",
        errorCode: "bogus",
        refreshId: ids.refresh,
        retryAfterMs: null,
      } as unknown as RecordPersonProfileRefreshCommand,
      {
        answer: "refused",
        errorCode: "provider_rate_limited",
        refreshId: ids.refresh,
        retryAfterMs: 86_400_001,
      },
      {
        answer: "ambiguous",
        creditsUsedMilli: null,
        errorCode: "provider_rate_limited",
        refreshId: ids.refresh,
      } as unknown as RecordPersonProfileRefreshCommand,
    ];
    for (const command of bad) {
      await expect(worker.recordPersonProfileRefresh(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
    await worker.recordPersonProfileRefresh(
      matched({ row: storedRow({ providerPersonId: null }) }),
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("the repository's failures", () => {
  it("turn a failing query into the runtime error, saying nothing of the cause", async () => {
    const execute = vi
      .fn<PersonProfileRefreshQueryExecutor>()
      .mockRejectedValue(new Error("connection says PRIVATE"));
    const { member, worker } = createPersonProfileRefreshRepository(
      execute,
      error,
    );
    await expect(
      member.requestPersonProfileRefresh(memberCommand),
    ).rejects.toThrow("database unavailable");
    await expect(
      member.loadPersonProfileRefreshes(loadCommand),
    ).rejects.toThrow("database unavailable");
    await expect(
      worker.claimPersonProfileRefreshes({ excludedRefreshIds: [], limit: 5 }),
    ).rejects.toThrow("database unavailable");
    await expect(worker.recordPersonProfileRefresh(matched())).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("the doors' runtime", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the Member doors to the web runtime and the others to the worker", async () => {
    prisma.query
      .mockResolvedValueOnce(requestRow())
      .mockResolvedValueOnce(loadRow("person_not_found", null))
      .mockResolvedValueOnce(requestRow())
      .mockResolvedValueOnce([{ outcome: "empty", queuedCount: 0 }])
      .mockResolvedValueOnce(claimRow([claimed(1)]))
      .mockResolvedValueOnce(beginRow())
      .mockResolvedValueOnce([{ history: history(), outcome: "read" }])
      .mockResolvedValueOnce(recordRow("recorded", "changed"));
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.requestPersonProfileRefresh(memberCommand),
    ).resolves.toMatchObject({ outcome: "requested" });
    await expect(web.loadPersonProfileRefreshes(loadCommand)).resolves.toEqual({
      outcome: "person_not_found",
    });
    const asWorker = web as unknown as ReturnType<typeof createDatabase>;
    await expect(
      asWorker.requestPersonProfileRefreshForPoolMatch(poolCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWorker.claimPersonProfileRefreshes({
        excludedRefreshIds: [],
        limit: 5,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    await expect(
      web.requestPersonProfileRefresh(memberCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.requestPersonProfileRefreshForPoolMatch(poolCommand),
    ).resolves.toMatchObject({ outcome: "requested" });
    await expect(
      worker.queueReadyPoolProfileRefreshes({
        correlationId: ids.correlation,
        limit: 25,
      }),
    ).resolves.toEqual({ outcome: "empty", queuedCount: 0 });
    await expect(
      worker.claimPersonProfileRefreshes({ excludedRefreshIds: [], limit: 5 }),
    ).resolves.toMatchObject({ outcome: "claimed" });
    await expect(
      worker.beginPersonProfileRefresh({ refreshId: ids.refresh }),
    ).resolves.toMatchObject({ outcome: "admitted" });
    await expect(
      worker.readProfileCareerHistory({
        profileJson: { schemaVersion: 4 },
        provider: "crust",
        schemaVersion: 4,
      }),
    ).resolves.toMatchObject({ outcome: "read" });
    await expect(
      worker.recordPersonProfileRefresh(matched()),
    ).resolves.toMatchObject({ outcome: "recorded" });
    const asWeb = worker as unknown as typeof web;
    await expect(
      asWeb.requestPersonProfileRefresh(memberCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWeb.loadPersonProfileRefreshes(loadCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(
      worker.beginPersonProfileRefresh({ refreshId: ids.refresh }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).toHaveBeenCalledTimes(8);
  });
});
