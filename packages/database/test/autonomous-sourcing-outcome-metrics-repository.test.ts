import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { AutonomousSourcingOutcomeMetricsQuery } from "@provena/application";
import {
  createAutonomousSourcingOutcomeMetricsRepository,
  type AutonomousSourcingOutcomeMetricsQueryExecutor,
} from "../src/autonomous-sourcing-outcome-metrics-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  roleThree: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  roleTwo: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");
const asOf = new Date("2026-11-20T12:00:00.000Z");
const ask = (
  overrides: Partial<AutonomousSourcingOutcomeMetricsQuery> = {},
): AutonomousSourcingOutcomeMetricsQuery => ({
  asOf,
  roleId: ids.role,
  windowDays: 90,
  ...overrides,
});

const part = (
  chargedMicroUsd: number,
  knownMicroUsd: number,
  unknownCount: number,
) => ({
  chargedMicroUsd,
  knownMicroUsd,
  unknownCount,
});
const known = (knownMicroUsd: number, unknownCount: number) => ({
  knownMicroUsd,
  unknownCount,
});
const stored = (storedMicroUsd: number) => ({ storedMicroUsd });
const noOutcomes = {
  approved: 0,
  contacted: 0,
  interested: 0,
  interestedByAi: 0,
  interestedByMember: 0,
  labelledByAi: 0,
  labelledByMember: 0,
  replied: 0,
  unlabelled: 0,
};
const zeroEngine = (cycles = 0, approved = 0) => ({
  cycles: {
    ai: part(0, 0, 0),
    approved,
    callsInFlight: 0,
    count: cycles,
    exa: part(0, 0, 0),
  },
  outsideCycles: {
    companyChecks: { count: 0, exa: part(0, 0, 0) },
    learningRuns: { ai: part(0, 0, 0), count: 0 },
    targetListBuilds: { ai: part(0, 0, 0), count: 0, exa: part(0, 0, 0) },
  },
  replay: { ai: part(0, 0, 0), count: 0 },
});
const noConversation = {
  agentTurns: 0,
  ai: known(0, 0),
  approved: 0,
  includedRoles: 0,
  judge: known(0, 0),
  legacyTurns: 0,
  providerLookups: known(0, 0),
  search: stored(0),
  unattributedAgentTurns: 0,
};
const roleCountsOf = (comparability: string) => ({
  crustdata_only: comparability === "crustdata_only" ? 1 : 0,
  exa_only: comparability === "exa_only" ? 1 : 0,
  no_chat_runs: comparability === "no_chat_runs" ? 1 : 0,
  partly_crustdata: comparability === "partly_crustdata" ? 1 : 0,
});

/** Role One of the database suite: it chats on Exa only, with every kind of cost and outcome. */
const roleOne = () => ({
  chat: {
    approved: 2,
    approvedOnCrustdataRuns: 0,
    comparability: "exa_only",
    conversation: {
      agentTurns: 2,
      ai: known(13_000, 2),
      approved: 2,
      includedRoles: 1,
      judge: known(30_000, 4),
      legacyTurns: 2,
      providerLookups: known(5_000, 1),
      search: stored(100_000),
      unattributedAgentTurns: 1,
    },
    crustRuns: 0,
    exaRuns: 2,
    judge: known(30_000, 4),
    roleCounts: roleCountsOf("exa_only"),
    search: stored(100_000),
  },
  engine: {
    cycles: {
      ai: part(165_000, 115_000, 2),
      approved: 4,
      callsInFlight: 2,
      count: 2,
      exa: part(70_000, 55_000, 2),
    },
    outsideCycles: {
      companyChecks: { count: 1, exa: part(9_000, 9_000, 0) },
      learningRuns: { ai: part(90_000, 40_000, 1), count: 1 },
      targetListBuilds: {
        ai: part(25_000, 25_000, 0),
        count: 1,
        exa: part(7_000, 0, 1),
      },
    },
    replay: { ai: part(0, 0, 0), count: 0 },
  },
  outcomes: {
    autonomous_sourcing: {
      approved: 2,
      contacted: 1,
      interested: 1,
      interestedByAi: 1,
      interestedByMember: 0,
      labelledByAi: 1,
      labelledByMember: 0,
      replied: 1,
      unlabelled: 0,
    },
    sourcing: {
      approved: 7,
      contacted: 5,
      interested: 2,
      interestedByAi: 1,
      interestedByMember: 1,
      labelledByAi: 1,
      labelledByMember: 2,
      replied: 4,
      unlabelled: 1,
    },
  },
});
/** Role Two ran Crustdata only. */
const roleTwo = () => ({
  chat: {
    approved: 0,
    approvedOnCrustdataRuns: 1,
    comparability: "crustdata_only",
    conversation: noConversation,
    crustRuns: 1,
    exaRuns: 0,
    judge: known(0, 0),
    roleCounts: roleCountsOf("crustdata_only"),
    search: stored(0),
  },
  engine: zeroEngine(1, 2),
  outcomes: {
    autonomous_sourcing: noOutcomes,
    sourcing: {
      ...noOutcomes,
      approved: 1,
      contacted: 1,
      interested: 1,
      interestedByMember: 1,
      labelledByMember: 1,
      replied: 1,
    },
  },
});
/** Role Three ran both kinds. */
const roleThree = () => ({
  chat: {
    approved: 1,
    approvedOnCrustdataRuns: 1,
    comparability: "partly_crustdata",
    conversation: noConversation,
    crustRuns: 1,
    exaRuns: 1,
    judge: known(0, 0),
    roleCounts: roleCountsOf("partly_crustdata"),
    search: stored(50_000),
  },
  engine: zeroEngine(1, 1),
  outcomes: {
    autonomous_sourcing: noOutcomes,
    sourcing: { ...noOutcomes, approved: 1 },
  },
});

type Json = Record<string, unknown>;
/** Adds every number of the documents, leaf by leaf; the comparability of a total is null. */
function sumOf(documents: readonly Json[]): Json {
  const first = documents[0]!;
  const out: Json = {};
  for (const key of Object.keys(first)) {
    const value = first[key];
    if (key === "comparability") out[key] = null;
    else if (typeof value === "number") {
      out[key] = documents.reduce(
        (total, row) => total + (row[key] as number),
        0,
      );
    } else out[key] = sumOf(documents.map((row) => row[key] as Json));
  }
  return out;
}

const roleScope = (overrides: Record<string, unknown> = {}) => ({
  asOf: "2026-11-20T12:00:00+00:00",
  roleId: ids.role,
  rolesIncluded: 1,
  windowStartsAt: "2026-08-22T12:00:00+00:00",
  ...overrides,
});
const roleMetrics = (overrides: Record<string, unknown> = {}) => ({
  ...roleOne(),
  perRole: null,
  perRoleTruncated: null,
  scope: roleScope(),
  ...overrides,
});
const acrossRows = () => [
  { roleId: ids.role, ...roleOne() },
  { roleId: ids.roleTwo, ...roleTwo() },
  { roleId: ids.roleThree, ...roleThree() },
];
const acrossMetrics = (overrides: Record<string, unknown> = {}) => ({
  ...sumOf([roleOne(), roleTwo(), roleThree()]),
  perRole: acrossRows(),
  perRoleTruncated: false,
  scope: roleScope({ roleId: null, rolesIncluded: 3 }),
  ...overrides,
});

const loaded = (metricsJson: unknown) => [{ metricsJson, outcome: "loaded" }];

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingOutcomeMetricsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingOutcomeMetricsRepository(execute, error),
  };
}

async function refuses(
  metricsJson: unknown,
  query: AutonomousSourcingOutcomeMetricsQuery = ask(),
) {
  const { port } = repository(loaded(metricsJson));
  await expect(
    port.loadAutonomousSourcingOutcomeMetrics(actor, query),
  ).rejects.toThrow("database unavailable");
}
const refusesAcross = (metricsJson: unknown) =>
  refuses(metricsJson, ask({ roleId: null }));

/** The object that holds the last key of a dotted path, in a copy of a document. */
function locate(copy: unknown, path: string) {
  const keys = path.split(".");
  const last = keys.pop()!;
  let holder = copy as Record<string, unknown>;
  for (const key of keys) holder = holder[key] as Record<string, unknown>;
  return { holder, last };
}
function edits<T>(
  value: T,
  changes: readonly (readonly [string, unknown])[],
): T {
  const copy = structuredClone(value);
  for (const [path, replacement] of changes) {
    const { holder, last } = locate(copy, path);
    holder[last] = replacement;
  }
  return copy;
}
const set = <T>(value: T, path: string, replacement: unknown): T =>
  edits(value, [[path, replacement]]);
function drop<T>(value: T, path: string): T {
  const copy = structuredClone(value);
  const { holder, last } = locate(copy, path);
  delete holder[last];
  return copy;
}

describe("autonomous sourcing outcome metrics read", () => {
  it("reads one Role's figures and asks the door with the normalized question", async () => {
    const { execute, port } = repository(loaded(roleMetrics()));

    const result = await port.loadAutonomousSourcingOutcomeMetrics(
      actor,
      ask({ roleId: ids.role.toUpperCase() }),
    );

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.view.scope).toEqual({
      asOf,
      roleId: ids.role,
      rolesIncluded: 1,
      windowStartsAt: new Date("2026-08-22T12:00:00.000Z"),
    });
    expect(result.view.engine).toEqual(roleOne().engine);
    expect(result.view.chat).toEqual(roleOne().chat);
    expect(result.view.outcomes).toEqual(roleOne().outcomes);
    expect(result.view.perRole).toBeNull();
    expect(result.view.perRoleTruncated).toBeNull();
    expect(Object.isFrozen(result.view)).toBe(true);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      "2026-11-20T12:00:00.000Z",
      90,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.load_autonomous_sourcing_outcome_metrics(\n            ?::pg_catalog.uuid, ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid, ?::pg_catalog.timestamptz,\n            ?::pg_catalog.int4) as loaded",
    );
  });

  it("reads every Role's figures with the Roles most approved first", async () => {
    const { execute, port } = repository(loaded(acrossMetrics()));

    const result = await port.loadAutonomousSourcingOutcomeMetrics(
      actor,
      ask({ roleId: null }),
    );

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.view.scope.roleId).toBeNull();
    expect(result.view.scope.rolesIncluded).toBe(3);
    expect(result.view.chat.comparability).toBeNull();
    expect(result.view.chat.roleCounts).toEqual({
      crustdata_only: 1,
      exa_only: 1,
      no_chat_runs: 0,
      partly_crustdata: 1,
    });
    expect(result.view.engine.cycles).toEqual({
      ai: part(165_000, 115_000, 2),
      approved: 7,
      callsInFlight: 2,
      count: 4,
      exa: part(70_000, 55_000, 2),
    });
    expect(result.view.outcomes.sourcing.approved).toBe(9);
    expect(result.view.perRole?.map((entry) => entry.roleId)).toEqual([
      ids.role,
      ids.roleTwo,
      ids.roleThree,
    ]);
    expect(result.view.perRole?.[0]).toEqual({
      roleId: ids.role,
      ...roleOne(),
    });
    expect(result.view.perRoleTruncated).toBe(false);
    expect(execute.mock.calls[0]?.slice(1, 4)).toEqual([
      ids.member,
      ids.user,
      null,
    ]);
  });

  it("reads no window as all of time", async () => {
    const { execute, port } = repository(
      loaded(roleMetrics({ scope: roleScope({ windowStartsAt: null }) })),
    );

    await expect(
      port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask({ windowDays: null }),
      ),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { scope: { windowStartsAt: null } },
    });
    expect(execute.mock.calls[0]?.[5]).toBeNull();
  });

  it("reads a Role with no chat run, no cycle and nothing approved", async () => {
    const empty = {
      chat: {
        approved: 0,
        approvedOnCrustdataRuns: 0,
        comparability: "no_chat_runs",
        conversation: noConversation,
        crustRuns: 0,
        exaRuns: 0,
        judge: known(0, 0),
        roleCounts: roleCountsOf("no_chat_runs"),
        search: stored(0),
      },
      engine: zeroEngine(),
      outcomes: { autonomous_sourcing: noOutcomes, sourcing: noOutcomes },
    };
    const { port } = repository(loaded(roleMetrics(empty)));

    await expect(
      port.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { chat: { comparability: "no_chat_runs" } },
    });
  });

  it("reads an empty cross-Role scope: no Role and no row", async () => {
    const empty = {
      ...sumOf([
        {
          chat: {
            ...roleOne().chat,
            approved: 0,
            conversation: noConversation,
            crustRuns: 0,
            exaRuns: 0,
            judge: known(0, 0),
            roleCounts: {
              crustdata_only: 0,
              exa_only: 0,
              no_chat_runs: 0,
              partly_crustdata: 0,
            },
            search: stored(0),
          },
          engine: zeroEngine(),
          outcomes: { autonomous_sourcing: noOutcomes, sourcing: noOutcomes },
        },
      ]),
      perRole: [],
      perRoleTruncated: false,
      scope: roleScope({ roleId: null, rolesIncluded: 0 }),
    };
    const { port } = repository(loaded(empty));

    await expect(
      port.loadAutonomousSourcingOutcomeMetrics(actor, ask({ roleId: null })),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { perRole: [], scope: { rolesIncluded: 0 } },
    });
  });

  it("answers the three refusals with no data", async () => {
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ] as const) {
      const { port } = repository([{ metricsJson: null, outcome }]);
      await expect(
        port.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a refusal that carries data, an unknown outcome and a shape it does not know", async () => {
    for (const rows of [
      [{ metricsJson: roleMetrics(), outcome: "actor_forbidden" }],
      [{ metricsJson: roleMetrics(), outcome: "role_not_found" }],
      [{ metricsJson: null, outcome: "unavailable" }],
      [{ metricsJson: null, outcome: "loaded" }],
      [],
      [...loaded(roleMetrics()), ...loaded(roleMetrics())],
      [{ extra: true, metricsJson: roleMetrics(), outcome: "loaded" }],
      [{ outcome: "loaded" }],
      "loaded",
    ]) {
      await expect(
        repository(rows).port.loadAutonomousSourcingOutcomeMetrics(
          actor,
          ask(),
        ),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("autonomous sourcing outcome metrics decoder", () => {
  it("fails closed when a key is added or missing anywhere in the document", async () => {
    const base = roleMetrics();
    await refuses({ ...base, extra: 1 });
    await refuses(drop(base, "perRoleTruncated"));
    await refuses(set(base, "scope.extra", 1));
    await refuses(drop(base, "scope.rolesIncluded"));
    await refuses(set(base, "engine.extra", 1));
    await refuses(drop(base, "engine.replay"));
    await refuses(set(base, "engine.cycles.extra", 1));
    await refuses(drop(base, "engine.cycles.callsInFlight"));
    await refuses(set(base, "engine.cycles.exa.extra", 1));
    await refuses(drop(base, "engine.cycles.ai.knownMicroUsd"));
    await refuses(set(base, "engine.outsideCycles.extra", 1));
    await refuses(drop(base, "engine.outsideCycles.learningRuns"));
    await refuses(set(base, "engine.outsideCycles.targetListBuilds.extra", 1));
    await refuses(drop(base, "engine.outsideCycles.companyChecks.exa"));
    await refuses(set(base, "engine.outsideCycles.learningRuns.extra", 1));
    await refuses(set(base, "engine.replay.extra", 1));
    await refuses(drop(base, "engine.replay.ai"));
    await refuses(set(base, "chat.extra", 1));
    await refuses(drop(base, "chat.judge"));
    await refuses(set(base, "chat.roleCounts.other", 0));
    await refuses(drop(base, "chat.roleCounts.no_chat_runs"));
    await refuses(set(base, "chat.search.extra", 1));
    await refuses(set(base, "chat.judge.extra", 1));
    await refuses(set(base, "chat.conversation.extra", 1));
    await refuses(drop(base, "chat.conversation.providerLookups"));
    await refuses(set(base, "chat.conversation.ai.extra", 1));
    await refuses(set(base, "outcomes.extra", noOutcomes));
    await refuses(drop(base, "outcomes.autonomous_sourcing"));
    await refuses(set(base, "outcomes.sourcing.extra", 1));
    await refuses(drop(base, "outcomes.sourcing.unlabelled"));
    const across = acrossMetrics();
    await refusesAcross(set(across, "perRole.0.extra", 1));
    await refusesAcross(drop(across, "perRole.0.outcomes"));
    await refusesAcross(set(across, "perRole.0.chat.extra", 1));
  });

  it("fails closed on a number that is not a whole number, or a value of the wrong type", async () => {
    const base = roleMetrics();
    await refuses(set(base, "engine.cycles.count", "2"));
    await refuses(set(base, "engine.cycles.count", 2.5));
    await refuses(set(base, "engine.cycles.approved", -1));
    await refuses(set(base, "engine.cycles.exa.chargedMicroUsd", null));
    await refuses(set(base, "engine.cycles.exa.unknownCount", 1.5));
    await refuses(set(base, "chat.search.storedMicroUsd", "100000"));
    await refuses(set(base, "chat.exaRuns", -2));
    await refuses(set(base, "chat.conversation.legacyTurns", "2"));
    await refuses(set(base, "outcomes.sourcing.approved", 7.5));
    await refuses(set(base, "scope.asOf", "yesterday"));
    await refuses(set(base, "scope.roleId", 7));
    await refuses(set(base, "perRoleTruncated", false));
    await refuses("metrics");
    await refuses(null);
    await refuses([]);
  });

  it("fails closed on a value outside its closed set", async () => {
    const base = roleMetrics();
    await refuses(set(base, "chat.comparability", "crustdata_mostly"));
    await refuses(set(base, "chat.comparability", null));
    await refuses(set(base, "scope.roleId", "not-a-role"));
  });

  it("fails closed when a known cost is more than the cost counted for it", async () => {
    const base = roleMetrics();
    for (const path of [
      "engine.cycles.exa",
      "engine.cycles.ai",
      "engine.outsideCycles.targetListBuilds.exa",
      "engine.outsideCycles.targetListBuilds.ai",
      "engine.outsideCycles.companyChecks.exa",
      "engine.outsideCycles.learningRuns.ai",
    ]) {
      await refuses(set(base, path, part(100, 101, 0)));
    }
    await refuses(set(base, "engine.replay.ai", part(0, 1, 0)));
  });

  it("fails closed when nothing in scope has a cost", async () => {
    const empty = roleMetrics({ engine: zeroEngine() });
    await expect(
      repository(loaded(empty)).port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask(),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refuses(set(empty, "engine.cycles.approved", 1));
    await refuses(set(empty, "engine.cycles.callsInFlight", 1));
    await refuses(set(empty, "engine.cycles.exa", part(1, 0, 0)));
    await refuses(set(empty, "engine.cycles.ai", part(0, 0, 1)));
    await refuses(
      set(empty, "engine.outsideCycles.targetListBuilds.ai", part(1, 0, 0)),
    );
    await refuses(
      set(empty, "engine.outsideCycles.targetListBuilds.exa", part(0, 0, 1)),
    );
    await refuses(
      set(empty, "engine.outsideCycles.companyChecks.exa", part(1, 1, 0)),
    );
    await refuses(
      set(empty, "engine.outsideCycles.learningRuns.ai", part(1, 0, 0)),
    );
    await refuses(set(empty, "engine.replay.ai", part(1, 0, 0)));
  });

  it("fails closed on outcome counts that contradict each other", async () => {
    const base = roleMetrics();
    for (const [path, value] of [
      ["outcomes.sourcing.contacted", 8],
      ["outcomes.sourcing.replied", 6],
      ["outcomes.sourcing.interested", 5],
      ["outcomes.sourcing.unlabelled", 2],
      ["outcomes.sourcing.labelledByAi", 2],
      ["outcomes.sourcing.interestedByMember", 2],
      ["outcomes.sourcing.interestedByAi", 0],
      ["outcomes.autonomous_sourcing.approved", 0],
    ] as const) {
      await refuses(set(base, path, value));
    }
  });

  it("fails closed when a Role's comparability does not agree with its runs", async () => {
    const base = roleMetrics();
    await refuses(set(base, "chat.crustRuns", 1));
    await refuses(set(base, "chat.exaRuns", 0));
    await refuses(
      edits(base, [
        ["chat.comparability", "partly_crustdata"],
        ["chat.roleCounts", roleCountsOf("partly_crustdata")],
      ]),
    );
    await refuses(set(base, "chat.roleCounts", roleCountsOf("crustdata_only")));
    await refuses(set(base, "chat.roleCounts.exa_only", 2));
    await refuses(set(base, "chat.roleCounts.no_chat_runs", 1));
    await refuses(set(base, "scope.rolesIncluded", 2));
  });

  it("fails closed on figures where no Exa run exists or no Crustdata approval can", async () => {
    const two = roleMetrics({
      ...roleTwo(),
      scope: roleScope(),
    });
    await expect(
      repository(loaded(two)).port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask(),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refuses(set(two, "chat.approved", 1));
    await refuses(set(two, "chat.search.storedMicroUsd", 1));
    await refuses(set(two, "chat.judge", known(1, 0)));
    await refuses(set(two, "chat.judge", known(0, 1)));
    const base = roleMetrics();
    await refuses(set(base, "chat.approvedOnCrustdataRuns", 1));
  });

  it("fails closed on a conversation that is not the Exa-only Roles' or is larger than their figures", async () => {
    const base = roleMetrics();
    await refuses(set(base, "chat.conversation.includedRoles", 0));
    await refuses(set(base, "chat.conversation.approved", 3));
    await refuses(
      set(base, "chat.conversation.search.storedMicroUsd", 100_001),
    );
    await refuses(set(base, "chat.conversation.judge", known(30_001, 4)));
    await refuses(set(base, "chat.conversation.judge", known(30_000, 5)));
    await refuses(set(base, "chat.conversation.ai", known(13_000, 5)));
    const three = roleMetrics({ ...roleThree(), scope: roleScope() });
    await expect(
      repository(loaded(three)).port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask(),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refuses(set(three, "chat.conversation.legacyTurns", 1));
    await refuses(set(three, "chat.conversation.agentTurns", 1));
    await refuses(set(three, "chat.conversation.unattributedAgentTurns", 1));
    await refuses(set(three, "chat.conversation.providerLookups", known(1, 0)));
    await refuses(set(three, "chat.conversation.includedRoles", 1));
  });

  it("fails closed when the scope is not the question that was asked", async () => {
    const base = roleMetrics();
    await refuses(set(base, "scope.roleId", ids.roleTwo));
    await refuses(set(base, "scope.roleId", null));
    await refuses(set(base, "scope.asOf", "2026-11-20T12:00:01+00:00"));
    await refuses(set(base, "scope.windowStartsAt", null));
    await refuses(
      set(base, "scope.windowStartsAt", "2026-08-22T12:00:01+00:00"),
    );
    await refuses(
      set(base, "scope.windowStartsAt", "2026-08-23T12:00:00+00:00"),
    );
    await refuses(base, ask({ windowDays: 30 }));
    await refuses(base, ask({ windowDays: null }));
    await refuses(set(base, "perRole", []));
    await refusesAcross(base);
  });

  it("fails closed on a Role list that does not suit the scope", async () => {
    const across = acrossMetrics();
    await refusesAcross(set(across, "perRole", null));
    await refusesAcross(set(across, "perRole", {}));
    await refusesAcross(set(across, "perRoleTruncated", null));
    await refusesAcross(set(across, "perRoleTruncated", "false"));
    await refusesAcross(set(across, "scope.rolesIncluded", 2));
    await refusesAcross(set(across, "scope.rolesIncluded", 4));
    const rows = acrossRows();
    await refusesAcross(set(across, "perRole", [rows[0], rows[0], rows[1]]));
    await refusesAcross(set(across, "perRole", [rows[1], rows[0], rows[2]]));
    await refusesAcross(set(across, "perRole", [rows[0], rows[2], rows[1]]));
    await refusesAcross(set(across, "perRole", rows.slice(0, 2)));
    await refusesAcross(set(across, "perRole.0.roleId", "role"));
  });

  it("fails closed when the Roles do not add up to the totals", async () => {
    const across = acrossMetrics();
    await expect(
      repository(loaded(across)).port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask({ roleId: null }),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refusesAcross(set(across, "engine.cycles.count", 5));
    await refusesAcross(set(across, "engine.cycles.exa.knownMicroUsd", 54_999));
    await refusesAcross(
      set(across, "engine.outsideCycles.learningRuns.count", 2),
    );
    await refusesAcross(set(across, "chat.search.storedMicroUsd", 150_001));
    await refusesAcross(set(across, "chat.approved", 4));
    await refusesAcross(set(across, "chat.conversation.agentTurns", 3));
    await refusesAcross(set(across, "outcomes.sourcing.replied", 4));
    await refusesAcross(
      set(across, "outcomes.autonomous_sourcing.interested", 0),
    );
    await refusesAcross(set(across, "perRole.1.engine.cycles.approved", 3));
  });

  it("reads a Role list cut at 500 and refuses a cut list of another length", async () => {
    const rows = Array.from({ length: 500 }, (_unused, index) => ({
      roleId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      ...roleThree(),
    }));
    const totalsOf = (roles: number) =>
      sumOf(Array.from({ length: roles }, () => roleThree()));
    const cut = {
      ...totalsOf(501),
      perRole: rows,
      perRoleTruncated: true,
      scope: roleScope({ roleId: null, rolesIncluded: 501 }),
    };
    await expect(
      repository(loaded(cut)).port.loadAutonomousSourcingOutcomeMetrics(
        actor,
        ask({ roleId: null }),
      ),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { perRole: { length: 500 }, perRoleTruncated: true },
    });
    await refusesAcross(set(cut, "perRole", rows.slice(0, 499)));
    await refusesAcross(set(cut, "perRoleTruncated", false));
    await refusesAcross(set(cut, "scope.rolesIncluded", 499));
    await refusesAcross(
      edits(cut, [["perRole", [...rows, { ...rows[0], roleId: ids.role }]]]),
    );
    await refusesAcross(edits(cut, [["engine.cycles.count", 499]]));
  });
});

describe("autonomous sourcing outcome metrics inputs", () => {
  it("refuses an identifier or a question the door cannot take before any query", async () => {
    for (const [member, auth, query] of [
      ["member", ids.user, ask()],
      [ids.member, "user", ask()],
      [ids.member, ids.user, ask({ roleId: "role" })],
      [ids.member, ids.user, ask({ windowDays: 7 as unknown as 30 })],
      [ids.member, ids.user, ask({ asOf: new Date(Number.NaN) })],
    ] as const) {
      const { execute, port } = repository(loaded(roleMetrics()));
      await expect(
        port.loadAutonomousSourcingOutcomeMetrics(
          { actorAuthUserId: auth, actorMemberId: member },
          query,
        ),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("answers an unavailable database with the runtime's own error, never a partial view", async () => {
    const execute = vi
      .fn<AutonomousSourcingOutcomeMetricsQueryExecutor>()
      .mockRejectedValue(new Error("connection to 10.0.0.1 refused"));
    const port = createAutonomousSourcingOutcomeMetricsRepository(
      execute,
      error,
    );

    await expect(
      port.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing outcome metrics runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue(loaded(roleMetrics()));
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingOutcomeMetrics(actor, ask()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
