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

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createRoleTargetRepository,
  type RoleTargetQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  actor: "11111111-1111-4111-8111-111111111111",
  afterRole: "22222222-2222-4222-8222-222222222221",
  nextRole: "22222222-2222-4222-8222-222222222229",
  auth: "11111111-1111-4111-8111-111111111112",
  company1: "44444444-4444-4444-8444-444444444441",
  company2: "44444444-4444-4444-8444-444444444442",
  correlation: "77777777-7777-4777-8777-777777777771",
  policy: "88888888-8888-4888-8888-888888888881",
  request1: "99999999-9999-4999-8999-999999999991",
  request2: "99999999-9999-4999-8999-999999999992",
  role: "33333333-3333-4333-8333-333333333333",
  set1: "55555555-5555-4555-8555-555555555551",
  set2: "55555555-5555-4555-8555-555555555552",
  study: "66666666-6666-4666-8666-666666666661",
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };
const error = () => new Error("database unavailable");
const fingerprint = "a".repeat(64);

function repository(rows: unknown) {
  const execute = vi.fn<RoleTargetQueryExecutor>().mockResolvedValue(rows);
  return { execute, port: createRoleTargetRepository(execute, error) };
}
type Executor = ReturnType<typeof repository>["execute"];

function door(execute: Executor): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}
function sent(execute: Executor): readonly unknown[] {
  return execute.mock.calls[0]!.slice(1);
}
function casts(execute: Executor): readonly string[] {
  return [
    ...execute.mock.calls[0]![0].join("?").matchAll(
      /\?::pg_catalog\.([a-z0-9]+(?:\[\])?)/gu,
    ),
  ].map((match) => match[1]!);
}

const requestRow = (overrides: Record<string, unknown> = {}) => ({
  outcome: "requested",
  requestId: ids.request1,
  ...overrides,
});

const settings = (overrides: Record<string, unknown> = {}) => ({
  company_as_of_headcount_tolerance_months: 3,
  company_early_joiner_before_stage_rank: 5,
  company_early_joiner_headcount_under: 50,
  policyVersion: 1,
  policyVersionId: ids.policy,
  role_target_early_joiner_weight: 500,
  role_target_hint_feeder_count: 10,
  role_target_industry_candidate_limit: 100,
  role_target_list_limit: 50,
  role_target_move_places: 5,
  role_target_named_weight: 3000,
  role_target_openness_change_points: 10,
  role_target_openness_full_points: 60,
  role_target_openness_weight: 2000,
  role_target_outcomes_weight: 1500,
  role_target_study_share_weight: 3000,
  ...overrides,
});

const entry = (overrides: Record<string, unknown> = {}) => ({
  companyName: "Alpha Co",
  marketCompanyId: ids.company1,
  opennessScore: 30,
  opennessState: "current",
  parts: {
    named: { ordinal: 1, points: 3000, value: 10000 },
    openness: { full: 60, points: 1000, score: 30, value: 5000 },
  },
  rank: 1,
  reasons: [
    { part: "named", template: "named_in_brief", values: {} },
    {
      part: "openness",
      template: "openness_signal",
      values: {
        functionKey: "sales",
        kind: "layoffs",
        scope: "company",
        sentence: { template: "team_fell", values: { from: 84, to: 69 } },
        strength: "low",
      },
    },
  ],
  score: 4000,
  sources: ["named", "industry"],
  stageVerdict: "below",
  unavailableParts: ["study_share", "outcomes", "early_joiners"],
  ...overrides,
});

const hints = {
  earlyJoinRule: { beforeStage: "series_c", headcountUnder: 50 },
  feeders: [],
  schemaVersion: 1,
  studyId: null,
  studyQuality: null,
  titleVariants: [],
  usualTimeInRole: null,
};

const setJson = (overrides: Record<string, unknown> = {}) => ({
  briefFingerprint: fingerprint,
  builtAt: "2026-11-30T14:00:00.000Z",
  entries: [
    entry(),
    entry({
      companyName: "Bravo Co",
      marketCompanyId: ids.company2,
      opennessScore: null,
      opennessState: null,
      parts: { named: { ordinal: 2, points: 3000, value: 10000 } },
      rank: 2,
      reasons: [{ part: "named", template: "named_in_brief", values: {} }],
      score: 3000,
      sources: ["named"],
      unavailableParts: [
        "study_share",
        "openness",
        "outcomes",
        "early_joiners",
      ],
    }),
  ],
  exclusions: {
    aboveClient: 0,
    client: 1,
    industryTruncated: 0,
    nameOnlyFeeders: 0,
    namedOverflow: 0,
    overLimit: 0,
    roleExclusion: 0,
    unresolvedNamed: 0,
    untrackedFeeders: 0,
    withoutReason: 0,
  },
  functionKey: "sales",
  hints,
  outcomeKindBasis: null,
  outcomeScope: null,
  policyVersion: 1,
  setId: ids.set1,
  setNumber: 1,
  stageChecked: true,
  studyId: null,
  studyUsed: false,
  thinInputs: true,
  thinReason: "no_study",
  unavailableParts: ["study_share", "outcomes", "early_joiners"],
  ...overrides,
});

const stateJson = {
  lastSettled: { outcome: "stored", settledAt: "2026-11-30T14:01:00.000Z" },
  pending: null,
};

const candidatesJson = (overrides: Record<string, unknown> = {}) => ({
  client: { marketCompanyId: ids.company1 },
  companies: [
    {
      exclusion: "client",
      marketCompanyId: ids.company1,
      name: "Client Holdings",
      trackingStatus: "tracked",
    },
    {
      exclusion: null,
      marketCompanyId: ids.company2,
      name: "Alpha Co",
      trackingStatus: "dormant",
    },
  ],
  feeders: [
    { marketCompanyId: ids.company2, rank: 1, unresolved: null },
    { marketCompanyId: null, rank: 2, unresolved: "untracked" },
    { marketCompanyId: null, rank: 3, unresolved: "name_only" },
  ],
  industry: [ids.company2],
  industryKeys: ["software"],
  industrySource: "client",
  industryTruncated: false,
  named: [
    { marketCompanyId: ids.company1, ordinal: 1, resolution: "domain" },
    { marketCompanyId: null, ordinal: 2, resolution: "ambiguous" },
  ],
  ...overrides,
});

const changesJson = (overrides: Record<string, unknown> = {}) => ({
  currentSetId: ids.set2,
  currentSetNumber: 2,
  entered: [{ companyName: "New Co", marketCompanyId: ids.company1, rank: 8 }],
  firstSet: false,
  left: [
    { companyName: "Old Co", marketCompanyId: ids.company2, previousRank: 8 },
  ],
  movePlaces: 5,
  moved: [
    {
      companyName: "Mover Co",
      from: 7,
      marketCompanyId: ids.company1,
      to: 1,
    },
  ],
  previousSetId: ids.set1,
  ...overrides,
});

const watchRole = (overrides: Record<string, unknown> = {}) => ({
  currentSet: {
    briefFingerprint: fingerprint,
    functionKey: "sales",
    listed: [
      {
        marketCompanyId: ids.company1,
        opennessScore: 30,
        opennessState: "current",
      },
      {
        marketCompanyId: ids.company2,
        opennessScore: null,
        opennessState: "stale",
      },
    ],
    setId: ids.set1,
    studyId: ids.study,
  },
  feedersTracked: false,
  lastRankRequestedAt: "2026-11-30T13:00:00.000Z",
  latestOutcomeProjectedAt: null,
  latestStudyId: ids.study,
  pendingRequest: false,
  roleId: ids.role,
  ...overrides,
});

describe("the request doors", () => {
  it("sends a job's request with its casts and answers with the id", async () => {
    const { execute, port } = repository([requestRow()]);
    await expect(
      port.requestRoleTargetRanking({
        correlationId: ids.correlation,
        idempotencyKey: "role:first:hour",
        reason: "first",
        roleId: ids.role.toUpperCase(),
      }),
    ).resolves.toEqual({ outcome: "requested", requestId: ids.request1 });
    expect(door(execute)).toBe("private.request_role_target_ranking");
    expect(sent(execute)).toEqual([
      ids.role,
      "first",
      "role:first:hour",
      ids.correlation,
    ]);
    expect(casts(execute)).toEqual(["uuid", "text", "text", "uuid"]);
  });

  it("answers each closed outcome and refuses an id with a refusal or no id with a success", async () => {
    for (const outcome of ["already_pending"]) {
      const { port } = repository([requestRow({ outcome })]);
      await expect(
        port.requestRoleTargetRanking({
          correlationId: ids.correlation,
          idempotencyKey: "k",
          reason: "brief_changed",
          roleId: ids.role,
        }),
      ).resolves.toEqual({ outcome, requestId: ids.request1 });
    }
    for (const outcome of [
      "role_not_found",
      "idempotency_conflict",
      "invalid_request",
    ]) {
      const { port } = repository([requestRow({ outcome, requestId: null })]);
      await expect(
        port.requestRoleTargetRanking({
          correlationId: ids.correlation,
          idempotencyKey: "k",
          reason: "first",
          roleId: ids.role,
        }),
      ).resolves.toEqual({ outcome });
    }
    for (const rows of [
      [requestRow({ outcome: "role_not_found" })],
      [requestRow({ requestId: null })],
      [requestRow({ outcome: "actor_forbidden", requestId: null })],
      [requestRow({ outcome: "maybe" })],
      [requestRow({ extra: 1 })],
      [requestRow(), requestRow()],
      [],
    ]) {
      const { port } = repository(rows);
      await expect(
        port.requestRoleTargetRanking({
          correlationId: ids.correlation,
          idempotencyKey: "k",
          reason: "first",
          roleId: ids.role,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a malformed call before any query", async () => {
    const { execute, port } = repository([requestRow()]);
    for (const command of [
      {
        correlationId: ids.correlation,
        idempotencyKey: "k",
        reason: "member",
        roleId: ids.role,
      },
      {
        correlationId: ids.correlation,
        idempotencyKey: "",
        reason: "first",
        roleId: ids.role,
      },
      {
        correlationId: ids.correlation,
        idempotencyKey: "x".repeat(129),
        reason: "first",
        roleId: ids.role,
      },
      {
        correlationId: "nope",
        idempotencyKey: "k",
        reason: "first",
        roleId: ids.role,
      },
      {
        correlationId: ids.correlation,
        idempotencyKey: "k",
        reason: "first",
        roleId: "nope",
      },
    ]) {
      await expect(
        port.requestRoleTargetRanking(command as never),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends a Member's request with the actor first and may answer actor_forbidden", async () => {
    const { execute, port } = repository([requestRow()]);
    await expect(
      port.requestRoleTargetRankingForMember({
        ...actor,
        correlationId: ids.correlation,
        idempotencyKey: "k",
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "requested", requestId: ids.request1 });
    expect(door(execute)).toBe(
      "private.request_role_target_ranking_for_member",
    );
    expect(sent(execute)).toEqual([
      ids.actor,
      ids.auth,
      ids.role,
      "k",
      ids.correlation,
    ]);
    const forbidden = repository([
      requestRow({ outcome: "actor_forbidden", requestId: null }),
    ]);
    await expect(
      forbidden.port.requestRoleTargetRankingForMember({
        ...actor,
        correlationId: ids.correlation,
        idempotencyKey: "k",
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });
});

describe("the walk", () => {
  const walkRow = (overrides: Record<string, unknown> = {}) => ({
    afterRoleId: ids.afterRole,
    finished: false,
    nextAfterRoleId: ids.nextRole,
    outcome: "listed",
    rolesJson: [watchRole()],
    scannedCount: 3,
    ...overrides,
  });

  it("reads a window of Roles with exactly what the sweep needs", async () => {
    const { execute, port } = repository([walkRow()]);
    const answer = await port.walkRoleTargetRankingRoles({ limit: 100 });
    expect(door(execute)).toBe("private.walk_role_target_ranking_roles");
    expect(casts(execute)).toEqual(["int4"]);
    expect(answer).toMatchObject({
      afterRoleId: ids.afterRole,
      finished: false,
      nextAfterRoleId: ids.nextRole,
      outcome: "listed",
      scannedCount: 3,
    });
    expect(
      answer.outcome === "listed" && answer.roles[0]?.currentSet?.listed[1],
    ).toEqual({
      marketCompanyId: ids.company2,
      opennessScore: null,
      opennessState: "stale",
    });
  });

  it("reads the start of a lap and the end of one", async () => {
    const start = repository([walkRow({ afterRoleId: null })]);
    await expect(
      start.port.walkRoleTargetRankingRoles({ limit: 100 }),
    ).resolves.toMatchObject({
      afterRoleId: null,
      nextAfterRoleId: ids.nextRole,
    });
    const end = repository([
      walkRow({ finished: true, nextAfterRoleId: null, scannedCount: 1 }),
    ]);
    await expect(
      end.port.walkRoleTargetRankingRoles({ limit: 100 }),
    ).resolves.toMatchObject({ finished: true, nextAfterRoleId: null });
    const empty = repository([
      walkRow({
        afterRoleId: ids.nextRole,
        finished: true,
        nextAfterRoleId: null,
        rolesJson: [],
        scannedCount: 0,
      }),
    ]);
    await expect(
      empty.port.walkRoleTargetRankingRoles({ limit: 100 }),
    ).resolves.toMatchObject({ roles: [], scannedCount: 0 });
  });

  it("answers busy and invalid_request bare and refuses anything else", async () => {
    for (const outcome of ["busy", "invalid_request"]) {
      const { port } = repository([
        {
          afterRoleId: null,
          finished: null,
          nextAfterRoleId: null,
          outcome,
          rolesJson: null,
          scannedCount: null,
        },
      ]);
      await expect(
        port.walkRoleTargetRankingRoles({ limit: 10 }),
      ).resolves.toEqual({ outcome });
    }
    for (const rows of [
      [
        {
          afterRoleId: null,
          finished: false,
          nextAfterRoleId: null,
          outcome: "busy",
          rolesJson: null,
          scannedCount: null,
        },
      ],
      [
        {
          afterRoleId: ids.afterRole,
          finished: null,
          nextAfterRoleId: null,
          outcome: "busy",
          rolesJson: null,
          scannedCount: null,
        },
      ],
      [walkRow({ finished: true })],
      [walkRow({ finished: false, nextAfterRoleId: null })],
      [walkRow({ nextAfterRoleId: ids.afterRole })],
      [walkRow({ afterRoleId: ids.nextRole, nextAfterRoleId: ids.afterRole })],
      [walkRow({ nextAfterRoleId: "nope" })],
      [walkRow({ afterRoleId: undefined })],
      [walkRow({ rolesJson: [watchRole({ extra: 1 })] })],
      [walkRow({ rolesJson: [watchRole(), watchRole()] })],
      [walkRow({ scannedCount: 0, rolesJson: [watchRole()] })],
      [walkRow({ scannedCount: 201 })],
      [
        walkRow({
          rolesJson: [watchRole({ lastRankRequestedAt: "yesterday" })],
        }),
      ],
      [
        walkRow({
          rolesJson: [
            watchRole({
              currentSet: {
                ...watchRole().currentSet,
                listed: [
                  {
                    marketCompanyId: ids.company1,
                    opennessScore: null,
                    opennessState: "current",
                  },
                ],
              },
            }),
          ],
        }),
      ],
      [walkRow({ outcome: "unknown" })],
    ]) {
      const { port } = repository(rows);
      await expect(
        port.walkRoleTargetRankingRoles({ limit: 10 }),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = repository([walkRow()]);
    for (const limit of [0, 201, 1.5]) {
      await expect(port.walkRoleTargetRankingRoles({ limit })).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the advance of the walk", () => {
  const advance = {
    expectedAfterRoleId: ids.afterRole,
    finished: false,
    nextAfterRoleId: ids.nextRole,
    scannedCount: 3,
  };

  it("sends the key the window was read from, the key to move to, the count and whether the lap ended", async () => {
    const { execute, port } = repository([{ outcome: "advanced" }]);
    await expect(port.advanceRoleTargetRankingWalk(advance)).resolves.toEqual({
      outcome: "advanced",
    });
    expect(door(execute)).toBe("private.advance_role_target_ranking_walk");
    expect(casts(execute)).toEqual(["uuid", "uuid", "int4", "bool"]);
    expect(sent(execute)).toEqual([ids.afterRole, ids.nextRole, 3, false]);
    const end = repository([{ outcome: "advanced" }]);
    await end.port.advanceRoleTargetRankingWalk({
      expectedAfterRoleId: null,
      finished: true,
      nextAfterRoleId: null,
      scannedCount: 0,
    });
    expect(sent(end.execute)).toEqual([null, null, 0, true]);
  });

  it("answers each outcome of the door and refuses any other", async () => {
    for (const outcome of ["advanced", "stale", "busy", "invalid_request"]) {
      const { port } = repository([{ outcome }]);
      await expect(port.advanceRoleTargetRankingWalk(advance)).resolves.toEqual(
        { outcome },
      );
    }
    for (const rows of [
      [{ outcome: "moved" }],
      [{ outcome: "advanced", extra: 1 }],
      [],
    ]) {
      const { port } = repository(rows);
      await expect(port.advanceRoleTargetRankingWalk(advance)).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuses an operand the door would refuse, before it is sent", async () => {
    const { execute, port } = repository([{ outcome: "advanced" }]);
    for (const bad of [
      { ...advance, expectedAfterRoleId: "nope" },
      { ...advance, nextAfterRoleId: "nope" },
      { ...advance, nextAfterRoleId: null },
      { ...advance, finished: true },
      { ...advance, scannedCount: 0 },
      { ...advance, scannedCount: 201 },
      { ...advance, scannedCount: 1.5 },
      { ...advance, nextAfterRoleId: ids.afterRole },
      { ...advance, finished: "no" as never },
    ]) {
      await expect(port.advanceRoleTargetRankingWalk(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the state", () => {
  const stateRow = (overrides: Record<string, unknown> = {}) => ({
    currentJson: {
      inputsFingerprint: fingerprint,
      setId: ids.set1,
      setNumber: 2,
    },
    outcome: "loaded",
    pendingRequestIds: [ids.request1, ids.request2],
    retriggersSeen: 3,
    settingsJson: settings(),
    ...overrides,
  });

  it("reads the pending requests, the current set and the fourteen settings", async () => {
    const { execute, port } = repository([stateRow()]);
    const answer = await port.loadRoleTargetRankingState({ roleId: ids.role });
    expect(door(execute)).toBe("private.load_role_target_ranking_state");
    expect(casts(execute)).toEqual(["uuid"]);
    expect(answer).toMatchObject({
      current: {
        inputsFingerprint: fingerprint,
        setId: ids.set1,
        setNumber: 2,
      },
      outcome: "loaded",
      pendingRequestIds: [ids.request1, ids.request2],
      retriggersSeen: 3,
      settings: { policyVersion: 1, policyVersionId: ids.policy },
    });
    expect(
      answer.outcome === "loaded" && Object.keys(answer.settings.values).length,
    ).toBe(14);
  });

  it("reads each setting over its own column's range, so a headcount above a smallint is read", async () => {
    for (const overrides of [
      { company_early_joiner_headcount_under: 40_000 },
      { company_early_joiner_headcount_under: 100_000 },
      { company_early_joiner_headcount_under: 2 },
      { role_target_list_limit: 500 },
      { role_target_move_places: 500 },
      { role_target_openness_full_points: 10_000 },
      { role_target_named_weight: 10_000 },
    ]) {
      const { port } = repository([
        stateRow({ settingsJson: settings(overrides) }),
      ]);
      const answer = await port.loadRoleTargetRankingState({
        roleId: ids.role,
      });
      expect(
        answer.outcome === "loaded" && answer.settings.values,
      ).toMatchObject(overrides);
    }
    for (const overrides of [
      { company_early_joiner_headcount_under: 100_001 },
      { company_early_joiner_headcount_under: 1 },
      { company_as_of_headcount_tolerance_months: 13 },
      { company_early_joiner_before_stage_rank: 12 },
      { role_target_list_limit: 0 },
      { role_target_list_limit: 501 },
      { role_target_move_places: 0 },
      { role_target_industry_candidate_limit: 101 },
      { role_target_hint_feeder_count: 101 },
      { role_target_openness_full_points: 0 },
      { role_target_openness_weight: 10_001 },
    ]) {
      const { port } = repository([
        stateRow({ settingsJson: settings(overrides) }),
      ]);
      await expect(
        port.loadRoleTargetRankingState({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("answers role_not_found bare and refuses a setting it does not know", async () => {
    const gone = repository([
      {
        currentJson: null,
        outcome: "role_not_found",
        pendingRequestIds: null,
        retriggersSeen: null,
        settingsJson: null,
      },
    ]);
    await expect(
      gone.port.loadRoleTargetRankingState({ roleId: ids.role }),
    ).resolves.toEqual({
      outcome: "role_not_found",
    });
    for (const rows of [
      [stateRow({ settingsJson: settings({ extra: 1 }) })],
      [stateRow({ settingsJson: settings({ role_target_list_limit: "50" }) })],
      [stateRow({ settingsJson: settings({ role_target_list_limit: -1 }) })],
      [stateRow({ pendingRequestIds: [ids.request1, ids.request1] })],
      [stateRow({ retriggersSeen: -1 })],
      [stateRow({ retriggersSeen: null })],
      [stateRow({ retriggersSeen: "3" })],
      [stateRow({ pendingRequestIds: [], retriggersSeen: 1 })],
      [stateRow({ currentJson: { setId: ids.set1 } })],
      [
        stateRow({
          currentJson: {
            inputsFingerprint: "abc",
            setId: ids.set1,
            setNumber: 1,
          },
        }),
      ],
      [
        {
          currentJson: null,
          outcome: "role_not_found",
          pendingRequestIds: [],
          retriggersSeen: null,
          settingsJson: null,
        },
      ],
      [
        {
          currentJson: null,
          outcome: "role_not_found",
          pendingRequestIds: null,
          retriggersSeen: 0,
          settingsJson: null,
        },
      ],
    ]) {
      const { port } = repository(rows);
      await expect(
        port.loadRoleTargetRankingState({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the candidates", () => {
  const row = (json: unknown = candidatesJson()) => ({
    candidatesJson: json,
    outcome: "read",
  });
  const command = {
    feeders: [
      { marketCompanyId: ids.company2, providerCompanyId: "7011", rank: 1 },
      { marketCompanyId: null, providerCompanyId: null, rank: 2 },
    ],
    functionKey: "sales" as const,
    namedTexts: ["Named One", "named-two.example"],
    roleId: ids.role,
  };

  it("sends the texts, the feeders as one document and the function, and reads the answer", async () => {
    const { execute, port } = repository([row()]);
    const answer = await port.readRoleTargetCandidates(command);
    expect(door(execute)).toBe("private.read_role_target_candidates");
    expect(casts(execute)).toEqual(["uuid", "text[]", "jsonb", "text"]);
    expect(sent(execute)[1]).toEqual(["Named One", "named-two.example"]);
    expect(JSON.parse(sent(execute)[2] as string)).toEqual([
      { marketCompanyId: ids.company2, providerCompanyId: "7011", rank: 1 },
      { marketCompanyId: null, providerCompanyId: null, rank: 2 },
    ]);
    expect(answer).toMatchObject({ outcome: "read" });
    expect(answer.outcome === "read" && answer.candidates.named[1]).toEqual({
      marketCompanyId: null,
      ordinal: 2,
      resolution: "ambiguous",
    });
    expect(
      answer.outcome === "read" &&
        answer.candidates.companies[1]?.trackingStatus,
    ).toBe("dormant");
  });

  it("sends a text the door's btrim keeps, a tab or a no-break space alone", async () => {
    const { execute, port } = repository([row()]);
    await port.readRoleTargetCandidates({
      ...command,
      namedTexts: ["\t", "\u00a0", " Named One "],
    });
    expect(sent(execute)[1]).toEqual(["\t", "\u00a0", " Named One "]);
  });

  it("answers the refusals bare", async () => {
    for (const outcome of ["role_not_found", "invalid_request"]) {
      const { port } = repository([{ candidatesJson: null, outcome }]);
      await expect(port.readRoleTargetCandidates(command)).resolves.toEqual({
        outcome,
      });
    }
  });

  it("refuses an answer that carries a domain, an unknown company or a shape it does not know", async () => {
    const withDomain = candidatesJson({
      companies: [
        {
          domain: "acme.example",
          exclusion: null,
          marketCompanyId: ids.company1,
          name: "A",
          trackingStatus: "tracked",
        },
      ],
    });
    for (const json of [
      withDomain,
      candidatesJson({ extra: 1 }),
      candidatesJson({ industry: [ids.set1] }),
      candidatesJson({ industrySource: "everywhere" }),
      candidatesJson({
        named: [
          { marketCompanyId: ids.company1, ordinal: 2, resolution: "domain" },
        ],
      }),
      candidatesJson({
        named: [{ marketCompanyId: null, ordinal: 1, resolution: "domain" }],
      }),
      candidatesJson({
        feeders: [
          { marketCompanyId: ids.company2, rank: 1, unresolved: "untracked" },
        ],
      }),
      candidatesJson({
        feeders: [{ marketCompanyId: null, rank: 1, unresolved: null }],
      }),
      candidatesJson({
        feeders: [
          { marketCompanyId: null, rank: 1, unresolved: "untracked" },
          { marketCompanyId: null, rank: 1, unresolved: "name_only" },
        ],
      }),
      candidatesJson({
        companies: [
          {
            exclusion: "above_client",
            marketCompanyId: ids.company1,
            name: "A",
            trackingStatus: "tracked",
          },
        ],
      }),
      candidatesJson({
        companies: [
          {
            exclusion: null,
            marketCompanyId: ids.company1,
            name: " padded ",
            trackingStatus: "tracked",
          },
        ],
      }),
      candidatesJson({
        industry: Array.from({ length: 101 }, () => ids.company2),
      }),
    ]) {
      const { port } = repository([row(json)]);
      await expect(port.readRoleTargetCandidates(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    const { execute, port } = repository([row()]);
    for (const bad of [
      {
        ...command,
        namedTexts: Array.from({ length: 51 }, (_, index) => `n${index}`),
      },
      { ...command, namedTexts: [" "] },
      { ...command, namedTexts: ["x".repeat(301)] },
      {
        ...command,
        feeders: [{ marketCompanyId: null, providerCompanyId: "012", rank: 1 }],
      },
      {
        ...command,
        feeders: [
          { marketCompanyId: "nope", providerCompanyId: null, rank: 1 },
        ],
      },
      {
        ...command,
        feeders: [{ marketCompanyId: null, providerCompanyId: null, rank: 0 }],
      },
      { ...command, functionKey: "wizardry" as never },
    ]) {
      await expect(port.readRoleTargetCandidates(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the publish door", () => {
  const set = {
    briefFingerprint: fingerprint,
    entries: [
      {
        companyName: "Alpha Co",
        companyNameKey: "alpha co",
        marketCompanyId: ids.company1,
        opennessScore: null,
        opennessState: null,
        parts: { named: { ordinal: 1, points: 3000, value: 10000 } },
        rank: 1,
        reasons: [{ part: "named", template: "named_in_brief", values: {} }],
        score: 3000,
        sources: ["named"],
        stageVerdict: "below",
        unavailableParts: [
          "study_share",
          "openness",
          "outcomes",
          "early_joiners",
        ],
      },
    ],
    exclusions: {
      aboveClient: 0,
      client: 0,
      industryTruncated: 0,
      nameOnlyFeeders: 0,
      namedOverflow: 0,
      overLimit: 0,
      roleExclusion: 0,
      unresolvedNamed: 0,
      untrackedFeeders: 0,
      withoutReason: 0,
    },
    functionKey: "sales",
    hints,
    inputsFingerprint: "b".repeat(64),
    outcomeKindBasis: null,
    outcomeScope: null,
    stageChecked: true,
    studyId: null,
    studyUsed: false,
    thinInputs: true,
    thinReason: "no_study",
    unavailableParts: ["study_share", "openness", "outcomes", "early_joiners"],
    untrackedFeederProviderIds: [],
  } as const;
  const ranked = {
    correlationId: ids.correlation,
    kind: "ranked" as const,
    policyVersionId: ids.policy,
    requestIds: [ids.request1, ids.request2],
    retriggersSeen: 3,
    roleId: ids.role,
    set: set as never,
  };

  it("sends the set as one document with the requests and answers stored with its number", async () => {
    const { execute, port } = repository([
      {
        followUpRequested: false,
        outcome: "stored",
        setId: ids.set2,
        setNumber: 2,
        settledCount: 2,
      },
    ]);
    await expect(
      port.publishRoleTargetRecommendations(ranked),
    ).resolves.toEqual({
      followUpRequested: false,
      outcome: "stored",
      setId: ids.set2,
      setNumber: 2,
      settledCount: 2,
    });
    expect(door(execute)).toBe("private.publish_role_target_recommendations");
    expect(casts(execute)).toEqual([
      "uuid",
      "uuid[]",
      "text",
      "uuid",
      "jsonb",
      "uuid",
      "int4",
    ]);
    expect(sent(execute)[1]).toEqual([ids.request1, ids.request2]);
    expect(sent(execute)[6]).toBe(3);
    const document = JSON.parse(sent(execute)[4] as string) as Record<
      string,
      unknown
    >;
    expect(Object.keys(document).sort()).toEqual(
      [
        "briefFingerprint",
        "entries",
        "exclusions",
        "functionKey",
        "hints",
        "inputsFingerprint",
        "outcomeKindBasis",
        "outcomeScope",
        "stageChecked",
        "studyId",
        "studyUsed",
        "thinInputs",
        "thinReason",
        "unavailableParts",
        "untrackedFeederProviderIds",
      ].sort(),
    );
  });

  it("settles without a set and refuses a set that does not belong to its kind", async () => {
    const { execute, port } = repository([
      {
        followUpRequested: true,
        outcome: "settled",
        setId: null,
        setNumber: null,
        settledCount: 1,
      },
    ]);
    await expect(
      port.publishRoleTargetRecommendations({
        correlationId: ids.correlation,
        kind: "brief_not_ready",
        policyVersionId: null,
        requestIds: [ids.request1],
        retriggersSeen: 0,
        roleId: ids.role,
        set: null,
      }),
    ).resolves.toEqual({
      followUpRequested: true,
      outcome: "settled",
      settledCount: 1,
    });
    expect(sent(execute)[4]).toBeNull();
    for (const bad of [
      { ...ranked, set: null },
      { ...ranked, policyVersionId: null },
      { ...ranked, kind: "brief_not_ready" as const },
      { ...ranked, kind: "bogus" as never },
      {
        ...ranked,
        requestIds: Array.from({ length: 1001 }, () => ids.request1),
      },
      { ...ranked, requestIds: ["nope"] },
      { ...ranked, retriggersSeen: -1 },
      { ...ranked, retriggersSeen: 1.5 },
      { ...ranked, retriggersSeen: undefined as never },
    ]) {
      await expect(port.publishRoleTargetRecommendations(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("answers the refusals bare and reads unchanged with the current set", async () => {
    for (const outcome of ["role_not_found", "invalid_request"]) {
      const { port } = repository([
        {
          followUpRequested: null,
          outcome,
          setId: null,
          setNumber: null,
          settledCount: null,
        },
      ]);
      await expect(
        port.publishRoleTargetRecommendations(ranked),
      ).resolves.toEqual({ outcome });
    }
    const { port } = repository([
      {
        followUpRequested: true,
        outcome: "unchanged",
        setId: ids.set1,
        setNumber: 1,
        settledCount: 0,
      },
    ]);
    await expect(
      port.publishRoleTargetRecommendations(ranked),
    ).resolves.toMatchObject({
      followUpRequested: true,
      outcome: "unchanged",
      setNumber: 1,
    });
    for (const row of [
      {
        followUpRequested: false,
        outcome: "stored",
        setId: null,
        setNumber: null,
        settledCount: 1,
      },
      {
        followUpRequested: false,
        outcome: "settled",
        setId: ids.set1,
        setNumber: null,
        settledCount: 1,
      },
      {
        followUpRequested: null,
        outcome: "role_not_found",
        setId: null,
        setNumber: null,
        settledCount: 0,
      },
      {
        followUpRequested: false,
        outcome: "role_not_found",
        setId: null,
        setNumber: null,
        settledCount: null,
      },
      {
        followUpRequested: false,
        outcome: "stored",
        setId: ids.set1,
        setNumber: 0,
        settledCount: 1,
      },
      {
        followUpRequested: null,
        outcome: "stored",
        setId: ids.set1,
        setNumber: 1,
        settledCount: 1,
      },
      {
        followUpRequested: "yes",
        outcome: "settled",
        setId: null,
        setNumber: null,
        settledCount: 1,
      },
    ]) {
      const bad = repository([row]);
      await expect(
        bad.port.publishRoleTargetRecommendations(ranked),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the reads", () => {
  const loadRow = (overrides: Record<string, unknown> = {}) => ({
    outcome: "loaded",
    setJson: setJson(),
    stateJson,
    ...overrides,
  });

  it("reads the current set with its entries, reasons, hints and state", async () => {
    const { execute, port } = repository([loadRow()]);
    const answer = await port.loadRoleTargetRecommendations({
      roleId: ids.role,
    });
    expect(door(execute)).toBe("private.load_role_target_recommendations");
    expect(casts(execute)).toEqual(["uuid"]);
    expect(answer).toMatchObject({
      outcome: "loaded",
      set: { setNumber: 1, thinReason: "no_study" },
      state: { lastSettled: { outcome: "stored" }, pending: null },
    });
    expect(
      answer.outcome === "loaded" &&
        answer.set?.entries[0]?.reasons[1]?.values.sentence,
    ).toEqual({
      template: "team_fell",
      values: { from: 84, to: 69 },
    });
    expect(answer.outcome === "loaded" && answer.set?.hints).toEqual(hints);
  });

  it("reads a name the doors accept: only spaces at its ends are refused, not a tab or a no-break space", async () => {
    const names = ["Alpha Co\t", "\u00a0Alpha Co\u00a0", "\nAlpha Co"];
    for (const name of names) {
      const { port } = repository([
        loadRow({
          setJson: setJson({ entries: [entry({ companyName: name })] }),
        }),
      ]);
      const answer = await port.loadRoleTargetRecommendations({
        roleId: ids.role,
      });
      expect(
        answer.outcome === "loaded" && answer.set?.entries[0]?.companyName,
      ).toBe(name);
    }
    for (const name of [" Alpha Co", "Alpha Co ", "", " "]) {
      const { port } = repository([
        loadRow({
          setJson: setJson({ entries: [entry({ companyName: name })] }),
        }),
      ]);
      await expect(
        port.loadRoleTargetRecommendations({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads a Role with no set, and the Member variant answers actor_forbidden bare", async () => {
    const empty = repository([loadRow({ setJson: null })]);
    await expect(
      empty.port.loadRoleTargetRecommendations({ roleId: ids.role }),
    ).resolves.toMatchObject({
      outcome: "loaded",
      set: null,
    });
    const member = repository([loadRow()]);
    await member.port.loadRoleTargetRecommendationsForMember({
      ...actor,
      roleId: ids.role,
    });
    expect(door(member.execute)).toBe(
      "private.load_role_target_recommendations_for_member",
    );
    expect(sent(member.execute)).toEqual([ids.actor, ids.auth, ids.role]);
    const forbidden = repository([
      { outcome: "actor_forbidden", setJson: null, stateJson: null },
    ]);
    await expect(
      forbidden.port.loadRoleTargetRecommendationsForMember({
        ...actor,
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    const worker = repository([
      { outcome: "actor_forbidden", setJson: null, stateJson: null },
    ]);
    await expect(
      worker.port.loadRoleTargetRecommendations({ roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a set that is not what the rules produce", async () => {
    const partsWith = (overrides: Record<string, unknown>) =>
      entry({
        parts: {
          named: { ordinal: 1, points: 3000, value: 10000 },
          ...overrides,
        },
      });
    for (const json of [
      setJson({ extra: 1 }),
      setJson({ entries: [entry({ score: 3999 })] }),
      setJson({ entries: [entry({ rank: 2 })] }),
      setJson({ entries: [entry(), entry()] }),
      setJson({
        entries: [entry({ unavailableParts: ["study_share", "outcomes"] })],
      }),
      setJson({
        entries: [
          entry({
            unavailableParts: [
              "named",
              "study_share",
              "outcomes",
              "early_joiners",
            ],
          }),
        ],
      }),
      setJson({ entries: [entry({ reasons: [] })] }),
      setJson({
        entries: [
          entry({
            reasons: [
              { part: "outcomes", template: "outcomes_approved", values: {} },
            ],
          }),
        ],
      }),
      setJson({
        entries: [
          entry({
            reasons: [{ part: "named", template: "study_share", values: {} }],
          }),
        ],
      }),
      setJson({ entries: [partsWith({ telepathy: { points: 0, value: 0 } })] }),
      setJson({ entries: [entry({ opennessState: null })] }),
      setJson({ entries: [entry({ stageVerdict: null })] }),
      setJson({ entries: [entry({ stageVerdict: "above_client" })] }),
      setJson({ thinInputs: false }),
      setJson({ thinReason: null }),
      setJson({ outcomeScope: "pooled" }),
      setJson({ hints: { schemaVersion: 1 } }),
      setJson({ exclusions: { client: 1 } }),
      setJson({ studyUsed: true, thinInputs: false, thinReason: null }),
      setJson({ functionKey: "wizardry" }),
      setJson({ entries: [entry({ companyName: " Alpha Co" })] }),
      setJson({ builtAt: "when" }),
    ]) {
      const { port } = repository([loadRow({ setJson: json })]);
      await expect(
        port.loadRoleTargetRecommendations({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
    for (const state of [
      { ...stateJson, extra: 1 },
      {
        lastSettled: {
          outcome: "shrugged",
          settledAt: "2026-11-30T14:01:00.000Z",
        },
        pending: null,
      },
      {
        lastSettled: null,
        pending: { reason: "boredom", requestedAt: "2026-11-30T14:01:00.000Z" },
      },
    ]) {
      const { port } = repository([loadRow({ stateJson: state })]);
      await expect(
        port.loadRoleTargetRecommendations({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads how a set changed and refuses a move the setting does not call a move", async () => {
    const { execute, port } = repository([
      { changesJson: changesJson(), outcome: "loaded" },
    ]);
    const answer = await port.loadRoleTargetRecommendationChanges({
      roleId: ids.role,
    });
    expect(door(execute)).toBe(
      "private.load_role_target_recommendation_changes",
    );
    expect(answer).toMatchObject({
      changes: { firstSet: false, movePlaces: 5, moved: [{ from: 7, to: 1 }] },
      outcome: "loaded",
    });
    const first = repository([
      {
        changesJson: changesJson({
          entered: [],
          firstSet: true,
          left: [],
          moved: [],
          previousSetId: null,
        }),
        outcome: "loaded",
      },
    ]);
    await expect(
      first.port.loadRoleTargetRecommendationChanges({ roleId: ids.role }),
    ).resolves.toMatchObject({
      changes: { firstSet: true, previousSetId: null },
    });
    const none = repository([{ changesJson: null, outcome: "loaded" }]);
    await expect(
      none.port.loadRoleTargetRecommendationChanges({ roleId: ids.role }),
    ).resolves.toEqual({
      changes: null,
      outcome: "loaded",
    });
    for (const json of [
      changesJson({
        moved: [
          { companyName: "M", from: 3, marketCompanyId: ids.company1, to: 5 },
        ],
      }),
      changesJson({ firstSet: true }),
      changesJson({ previousSetId: null }),
      changesJson({ extra: 1 }),
      changesJson({
        entered: [
          { companyName: "New", marketCompanyId: ids.company1, rank: 0 },
        ],
      }),
    ]) {
      const { port: bad } = repository([
        { changesJson: json, outcome: "loaded" },
      ]);
      await expect(
        bad.loadRoleTargetRecommendationChanges({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
    const member = repository([
      { changesJson: changesJson(), outcome: "loaded" },
    ]);
    await member.port.loadRoleTargetRecommendationChangesForMember({
      ...actor,
      roleId: ids.role,
    });
    expect(door(member.execute)).toBe(
      "private.load_role_target_recommendation_changes_for_member",
    );
    const forbidden = repository([
      { changesJson: null, outcome: "actor_forbidden" },
    ]);
    await expect(
      forbidden.port.loadRoleTargetRecommendationChangesForMember({
        ...actor,
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });
});

describe("the client's runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  it("answers the worker doors to the worker runtime only and the Member doors to the web runtime only", async () => {
    prisma.query.mockResolvedValue([{ changesJson: null, outcome: "loaded" }]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      worker.loadRoleTargetRecommendationChanges({ roleId: ids.role }),
    ).resolves.toEqual({ changes: null, outcome: "loaded" });
    await expect(
      web.loadRoleTargetRecommendationChanges({ roleId: ids.role }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.walkRoleTargetRankingRoles({ limit: 1 }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.advanceRoleTargetRankingWalk({
        expectedAfterRoleId: null,
        finished: true,
        nextAfterRoleId: null,
        scannedCount: 0,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.publishRoleTargetRecommendations({
        correlationId: ids.correlation,
        kind: "role_unavailable",
        policyVersionId: null,
        requestIds: [],
        retriggersSeen: 0,
        roleId: ids.role,
        set: null,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadRoleTargetRecommendationChangesForMember({
        ...actor,
        roleId: ids.role,
      }),
    ).resolves.toEqual({ changes: null, outcome: "loaded" });
    await expect(
      worker.loadRoleTargetRecommendationsForMember({
        ...actor,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.requestRoleTargetRankingForMember({
        ...actor,
        correlationId: ids.correlation,
        idempotencyKey: "k",
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await web.close();
  });
});
