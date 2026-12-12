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

import type { AutonomousSourcingReviewMetricsQuery } from "@provena/application";
import {
  createAutonomousSourcingReviewMetricsRepository,
  type AutonomousSourcingReviewMetricsQueryExecutor,
} from "../src/autonomous-sourcing-review-metrics-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  cycleOne: "11111111-1111-4111-8111-111111111111",
  cycleThree: "33333333-3333-4333-8333-333333333333",
  cycleTwo: "22222222-2222-4222-8222-222222222222",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  policyOne: "a5000000-0000-4000-8000-000000000001",
  policyTwo: "a5000000-0000-4000-8000-000000000002",
  promptOne: "a7000000-0000-4000-8000-000000000001",
  promptTwo: "a7000000-0000-4000-8000-000000000002",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  roleTwo: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  roleThree: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");
const asOf = new Date("2026-11-20T12:00:00.000Z");
const ask = (
  overrides: Partial<AutonomousSourcingReviewMetricsQuery> = {},
): AutonomousSourcingReviewMetricsQuery => ({
  asOf,
  roleId: ids.role,
  split: "none",
  windowDays: 90,
  ...overrides,
});

const counts = (shown: number, decided: number, approved: number) => ({
  approved,
  decided,
  shown,
});
const withCounts = (
  base: Record<string, unknown>,
  shown: number,
  decided: number,
  approved: number,
) => ({ ...base, ...counts(shown, decided, approved) });

const groupRows = (
  rows: Readonly<Record<string, readonly [number, number, number]>>,
) =>
  ["mentioned", "member", "recommended", "market"].map((group) => {
    const [shown, decided, approved] = rows[group] ?? [0, 0, 0];
    return withCounts({ group }, shown, decided, approved);
  });
const signalBuckets = [
  "layoffs",
  "stalled_funding",
  "headcount_shrinking",
  "hiring_freeze",
  "down_round",
  "leadership_exits",
  "acquired",
  "rto_mandate",
  "vesting_cohort",
  "strategy_change",
  "leadership_arrival",
  "tender_offer",
  "recent_raise",
  "hiring_slowdown",
  "none",
  "untracked",
];
const signalRows = (
  rows: Readonly<Record<string, readonly [number, number, number]>>,
) =>
  signalBuckets.map((bucket) => {
    const [shown, decided, approved] = rows[bucket] ?? [0, 0, 0];
    return withCounts({ bucket }, shown, decided, approved);
  });

const noKey = {
  judgePromptVersionId: null,
  judgePromptVersionNumber: null,
  policyVersionId: null,
  policyVersionNumber: null,
};
const cycleRow = (
  cycleId: string | null,
  cycleNumber: number,
  status: string | null,
  roleCount: number,
  shown: number,
  decided: number,
  approved: number,
) =>
  withCounts(
    { cycleId, cycleNumber, roleCount, status },
    shown,
    decided,
    approved,
  );
const time = {
  clampedCount: 1,
  count: 7,
  medianMs: 4_000,
  missingCount: 1,
  p90Ms: 3_600_000,
};

/** One Role's group: 10 queued of which 8 decided and 4 approved, in two cycles. */
const roleGroup = (overrides: Record<string, unknown> = {}) => ({
  byCycle: [
    cycleRow(ids.cycleThree, 3, "completed", 1, 3, 3, 2),
    cycleRow(ids.cycleTwo, 2, "completed", 1, 7, 5, 2),
  ],
  byCycleTruncated: false,
  byGroup: groupRows({
    market: [1, 1, 1],
    member: [2, 1, 0],
    mentioned: [5, 5, 3],
    recommended: [2, 1, 0],
  }),
  bySignal: signalRows({
    acquired: [2, 2, 1],
    layoffs: [6, 6, 4],
    none: [2, 1, 0],
    untracked: [2, 1, 0],
  }),
  byVerdict: { maybe: counts(6, 4, 1), strong: counts(4, 4, 3) },
  decisionTime: time,
  key: noKey,
  queue: counts(10, 8, 4),
  rejectSample: counts(5, 3, 2),
  ...overrides,
});
const roleScope = (overrides: Record<string, unknown> = {}) => ({
  asOf: "2026-11-20T12:00:00+00:00",
  cyclesIncluded: 2,
  roleId: ids.role,
  rolesIncluded: 1,
  split: "none",
  windowStartsAt: "2026-08-22T12:00:00+00:00",
  ...overrides,
});
const roleMetrics = (overrides: Record<string, unknown> = {}) => ({
  groups: [roleGroup()],
  perRole: null,
  perRoleTruncated: null,
  scope: roleScope(),
  ...overrides,
});

/** Every Role: three Roles, the first with 11 decided, one cycle number each. */
const acrossGroup = (overrides: Record<string, unknown> = {}) => ({
  byCycle: [
    cycleRow(null, 1, null, 2, 13, 13, 6),
    cycleRow(null, 2, null, 2, 9, 6, 3),
    cycleRow(null, 3, null, 2, 3, 3, 2),
  ],
  byCycleTruncated: false,
  byGroup: groupRows({
    market: [1, 1, 1],
    member: [2, 1, 0],
    mentioned: [20, 19, 10],
    recommended: [2, 1, 0],
  }),
  bySignal: signalRows({ layoffs: [6, 6, 4], untracked: [17, 15, 7] }),
  byVerdict: { maybe: counts(20, 17, 8), strong: counts(5, 5, 3) },
  decisionTime: { ...time, count: 21, medianMs: 6_000, p90Ms: 10_000 },
  key: noKey,
  queue: counts(25, 22, 11),
  rejectSample: counts(6, 4, 2),
  ...overrides,
});
const acrossMetrics = (overrides: Record<string, unknown> = {}) => ({
  groups: [acrossGroup()],
  perRole: [
    {
      queue: counts(11, 11, 5),
      rejectSample: counts(0, 0, 0),
      roleId: ids.roleThree,
    },
    {
      queue: counts(10, 8, 4),
      rejectSample: counts(5, 3, 2),
      roleId: ids.role,
    },
    {
      queue: counts(4, 3, 2),
      rejectSample: counts(1, 1, 0),
      roleId: ids.roleTwo,
    },
  ],
  perRoleTruncated: false,
  scope: roleScope({ cyclesIncluded: 6, roleId: null, rolesIncluded: 3 }),
  ...overrides,
});

/** Every Role, split by judge prompt version: two groups of one Role whose counts are the Role's. */
const promptSplitMetrics = (
  roleQueue = counts(25, 22, 11),
  scopeSplit = "judge_prompt",
) => {
  const promptGroups = [
    acrossGroup({
      byCycle: [cycleRow(null, 2, null, 1, 13, 11, 6)],
      decisionTime: {
        clampedCount: 0,
        count: 9,
        medianMs: 5_000,
        missingCount: 2,
        p90Ms: 9_000,
      },
      key: {
        ...noKey,
        judgePromptVersionId: ids.promptTwo,
        judgePromptVersionNumber: 2,
      },
      queue: counts(13, 11, 6),
      byGroup: groupRows({
        market: [0, 0, 0],
        mentioned: [13, 11, 6],
      }),
      byVerdict: { maybe: counts(10, 8, 4), strong: counts(3, 3, 2) },
      bySignal: signalRows({ untracked: [13, 11, 6] }),
      rejectSample: counts(2, 1, 1),
    }),
    acrossGroup({
      byCycle: [cycleRow(null, 1, null, 1, 12, 11, 5)],
      decisionTime: {
        clampedCount: 1,
        count: 8,
        medianMs: 6_000,
        missingCount: 3,
        p90Ms: 3_600_000,
      },
      key: {
        ...noKey,
        judgePromptVersionId: ids.promptOne,
        judgePromptVersionNumber: 1,
      },
      queue: counts(12, 11, 5),
      byGroup: groupRows({ mentioned: [12, 11, 5] }),
      byVerdict: { maybe: counts(10, 9, 4), strong: counts(2, 2, 1) },
      bySignal: signalRows({ untracked: [12, 11, 5] }),
      rejectSample: counts(4, 3, 1),
    }),
  ];
  return acrossMetrics({
    groups: promptGroups,
    perRole: [
      { queue: roleQueue, rejectSample: counts(6, 4, 2), roleId: ids.role },
    ],
    scope: roleScope({
      cyclesIncluded: 3,
      roleId: null,
      rolesIncluded: 1,
      split: scopeSplit,
    }),
  });
};

const loaded = (metricsJson: unknown) => [{ metricsJson, outcome: "loaded" }];

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingReviewMetricsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingReviewMetricsRepository(execute, error),
  };
}

async function refuses(
  metricsJson: unknown,
  query: AutonomousSourcingReviewMetricsQuery = ask(),
) {
  const { port } = repository(loaded(metricsJson));
  await expect(
    port.loadAutonomousSourcingReviewMetrics(actor, query),
  ).rejects.toThrow("database unavailable");
}

/** The object that holds the last key of a dotted path, in a copy of a document. */
function locate(copy: unknown, path: string) {
  const keys = path.split(".");
  const last = keys.pop()!;
  let holder = copy as Record<string, unknown>;
  for (const key of keys) holder = holder[key] as Record<string, unknown>;
  return { holder, last };
}

/** A copy of a document with the given places replaced, by dotted path. */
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
function reverseAt<T>(value: T, path: string): T {
  const copy = structuredClone(value);
  const { holder, last } = locate(copy, path);
  (holder[last] as unknown[]).reverse();
  return copy;
}
function popAt<T>(value: T, path: string): T {
  const copy = structuredClone(value);
  const { holder, last } = locate(copy, path);
  (holder[last] as unknown[]).pop();
  return copy;
}
function pushAt<T>(value: T, path: string, item: unknown): T {
  const copy = structuredClone(value);
  const { holder, last } = locate(copy, path);
  (holder[last] as unknown[]).push(item);
  return copy;
}

describe("autonomous sourcing review metrics read", () => {
  it("reads one Role's figures and asks the door with the normalized question", async () => {
    const { execute, port } = repository(loaded(roleMetrics()));

    const result = await port.loadAutonomousSourcingReviewMetrics(
      actor,
      ask({ roleId: ids.role.toUpperCase() }),
    );

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.view.scope).toEqual({
      asOf,
      cyclesIncluded: 2,
      roleId: ids.role,
      rolesIncluded: 1,
      split: "none",
      windowStartsAt: new Date("2026-08-22T12:00:00.000Z"),
    });
    expect(result.view.groups).toHaveLength(1);
    expect(result.view.groups[0]).toEqual(roleGroup());
    expect(result.view.perRole).toBeNull();
    expect(result.view.perRoleTruncated).toBeNull();
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      "2026-11-20T12:00:00.000Z",
      90,
      "none",
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.load_autonomous_sourcing_review_metrics(\n            ?::pg_catalog.uuid, ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid, ?::pg_catalog.timestamptz,\n            ?::pg_catalog.int4, ?::pg_catalog.text) as loaded",
    );
  });

  it("reads every Role's figures with the cycle numbers and the Roles", async () => {
    const { execute, port } = repository(loaded(acrossMetrics()));

    const result = await port.loadAutonomousSourcingReviewMetrics(
      actor,
      ask({ roleId: null }),
    );

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.view.scope.roleId).toBeNull();
    expect(result.view.scope.rolesIncluded).toBe(3);
    expect(result.view.groups[0]?.byCycle[0]).toEqual(
      cycleRow(null, 1, null, 2, 13, 13, 6),
    );
    expect(result.view.perRole?.map((entry) => entry.roleId)).toEqual([
      ids.roleThree,
      ids.role,
      ids.roleTwo,
    ]);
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
      port.loadAutonomousSourcingReviewMetrics(
        actor,
        ask({ windowDays: null }),
      ),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { scope: { windowStartsAt: null } },
    });
    expect(execute.mock.calls[0]?.[5]).toBeNull();
  });

  it("reads a split with its groups newest version first", async () => {
    const { execute, port } = repository(loaded(promptSplitMetrics()));

    const result = await port.loadAutonomousSourcingReviewMetrics(
      actor,
      ask({ roleId: null, split: "judge_prompt" }),
    );

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(
      result.view.groups.map((group) => group.key.judgePromptVersionNumber),
    ).toEqual([2, 1]);
    expect(result.view.scope.split).toBe("judge_prompt");
    expect(execute.mock.calls[0]?.[6]).toBe("judge_prompt");
  });

  it("holds the groups of a judge prompt split to the Roles' totals exactly, because a cycle judges only after it pins its prompt", async () => {
    // The two groups hold 25 queued, 22 decided and 11 approved, as the Role does.
    for (const queue of [
      counts(28, 22, 11),
      counts(24, 22, 11),
      counts(25, 21, 11),
      counts(25, 23, 11),
      counts(25, 22, 10),
      counts(25, 22, 12),
    ]) {
      await refuses(
        promptSplitMetrics(queue),
        ask({ roleId: null, split: "judge_prompt" }),
      );
    }
    const { port } = repository(loaded(promptSplitMetrics()));
    await expect(
      port.loadAutonomousSourcingReviewMetrics(
        actor,
        ask({ roleId: null, split: "judge_prompt" }),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it("holds the groups of a settings split to the Roles' totals exactly, because every cycle pins a settings version", async () => {
    const policyKeys = (roleQueue: ReturnType<typeof counts>) =>
      edits(promptSplitMetrics(roleQueue), [
        ["scope.split", "policy"],
        [
          "groups.0.key",
          { ...noKey, policyVersionId: ids.policyTwo, policyVersionNumber: 2 },
        ],
        [
          "groups.1.key",
          { ...noKey, policyVersionId: ids.policyOne, policyVersionNumber: 1 },
        ],
      ]);
    const { port } = repository(loaded(policyKeys(counts(25, 22, 11))));
    await expect(
      port.loadAutonomousSourcingReviewMetrics(
        actor,
        ask({ roleId: null, split: "policy" }),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refuses(
      policyKeys(counts(28, 22, 11)),
      ask({ roleId: null, split: "policy" }),
    );
  });

  it("refuses a settings split with cycles in scope and no group, and reads a judge prompt split with none", async () => {
    const base = roleMetrics();
    const noGroups = (split: "judge_prompt" | "policy", cycles: number) =>
      edits(base, [
        ["scope.split", split],
        ["scope.cyclesIncluded", cycles],
        ["scope.rolesIncluded", cycles === 0 ? 0 : 1],
        ["groups", []],
      ]);

    await refuses(noGroups("policy", 2), ask({ split: "policy" }));
    for (const [split, cycles] of [
      ["judge_prompt", 2],
      ["policy", 0],
    ] as const) {
      const { port } = repository(loaded(noGroups(split, cycles)));
      await expect(
        port.loadAutonomousSourcingReviewMetrics(actor, ask({ split })),
      ).resolves.toMatchObject({ outcome: "loaded" });
    }
  });

  it("reads a settings split with the version's number in its key", async () => {
    const { port } = repository(
      loaded(
        roleMetrics({
          groups: [
            roleGroup({
              key: {
                ...noKey,
                policyVersionId: ids.policyTwo,
                policyVersionNumber: 2,
              },
            }),
          ],
          scope: roleScope({ split: "policy" }),
        }),
      ),
    );

    await expect(
      port.loadAutonomousSourcingReviewMetrics(actor, ask({ split: "policy" })),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: {
        groups: [
          { key: { policyVersionId: ids.policyTwo, policyVersionNumber: 2 } },
        ],
      },
    });
  });

  it("reads an empty scope: one group of zeros, no Role, no cycle and no time", async () => {
    const emptyGroup = roleGroup({
      byCycle: [],
      byGroup: groupRows({}),
      bySignal: signalRows({}),
      byVerdict: { maybe: counts(0, 0, 0), strong: counts(0, 0, 0) },
      decisionTime: {
        clampedCount: 0,
        count: 0,
        medianMs: null,
        missingCount: 0,
        p90Ms: null,
      },
      queue: counts(0, 0, 0),
      rejectSample: counts(0, 0, 0),
    });
    const { port } = repository(
      loaded(
        acrossMetrics({
          groups: [emptyGroup],
          perRole: [],
          scope: roleScope({
            cyclesIncluded: 0,
            roleId: null,
            rolesIncluded: 0,
          }),
        }),
      ),
    );

    await expect(
      port.loadAutonomousSourcingReviewMetrics(actor, ask({ roleId: null })),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { groups: [{ byCycle: [], queue: counts(0, 0, 0) }], perRole: [] },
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
        port.loadAutonomousSourcingReviewMetrics(actor, ask()),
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
        repository(rows).port.loadAutonomousSourcingReviewMetrics(actor, ask()),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("autonomous sourcing review metrics decoder", () => {
  it("fails closed when a key is added or missing anywhere in the document", async () => {
    const base = roleMetrics();
    await refuses({ ...base, extra: 1 });
    await refuses(drop(base, "perRoleTruncated"));
    await refuses(set(base, "scope.extra", 1));
    await refuses(drop(base, "scope.cyclesIncluded"));
    await refuses(set(base, "groups.0.extra", 1));
    await refuses(drop(base, "groups.0.byVerdict"));
    await refuses(set(base, "groups.0.key.extra", 1));
    await refuses(drop(base, "groups.0.key.policyVersionId"));
    await refuses(set(base, "groups.0.queue.extra", 1));
    await refuses(drop(base, "groups.0.rejectSample.shown"));
    await refuses(set(base, "groups.0.byVerdict.none", counts(0, 0, 0)));
    await refuses(drop(base, "groups.0.byVerdict.maybe"));
    await refuses(set(base, "groups.0.byCycle.0.extra", 1));
    await refuses(drop(base, "groups.0.byCycle.0.roleCount"));
    await refuses(set(base, "groups.0.byGroup.0.extra", 1));
    await refuses(drop(base, "groups.0.byGroup.0.group"));
    await refuses(set(base, "groups.0.bySignal.0.extra", 1));
    await refuses(drop(base, "groups.0.bySignal.0.bucket"));
    await refuses(set(base, "groups.0.decisionTime.extra", 1));
    await refuses(drop(base, "groups.0.decisionTime.p90Ms"));
    const across = acrossMetrics();
    await refuses(set(across, "perRole.0.extra", 1), ask({ roleId: null }));
    await refuses(
      drop(across, "perRole.0.rejectSample"),
      ask({ roleId: null }),
    );
  });

  it("fails closed on a number that is not a whole number, or a value of the wrong type", async () => {
    const base = roleMetrics();
    await refuses(set(base, "groups.0.queue.shown", "10"));
    await refuses(set(base, "groups.0.queue.shown", 10.5));
    await refuses(set(base, "groups.0.queue.approved", null));
    await refuses(set(base, "groups.0.byCycleTruncated", "false"));
    await refuses(set(base, "groups.0.byCycle.0.cycleNumber", 0));
    await refuses(set(base, "groups.0.byCycle.0.cycleId", "cycle"));
    await refuses(set(base, "groups.0.decisionTime.medianMs", "4000"));
    await refuses(set(base, "groups", {}));
    await refuses(set(base, "groups.0.byGroup", {}));
    await refuses(set(base, "scope.rolesIncluded", -1));
    await refuses(set(base, "scope.asOf", "yesterday"));
    await refuses(set(base, "scope.roleId", 7));
    await refuses("metrics");
    await refuses(null);
    await refuses([]);
  });

  it("fails closed on a value outside its closed set", async () => {
    const base = roleMetrics();
    await refuses(set(base, "groups.0.byCycle.0.status", "paused"));
    await refuses(set(base, "groups.0.byGroup.0.group", "found"));
    await refuses(set(base, "groups.0.bySignal.0.bucket", "fire"));
    await refuses(set(base, "scope.split", "company"), ask({ split: "none" }));
    // The twelve buckets and four groups are in the order of the domain's lists.
    await refuses(reverseAt(base, "groups.0.bySignal"));
    await refuses(reverseAt(base, "groups.0.byGroup"));
    await refuses(popAt(base, "groups.0.bySignal"));
    await refuses(popAt(base, "groups.0.byGroup"));
  });

  it.each([
    ["more approved than decided", "groups.0.rejectSample", counts(5, 3, 4)],
    ["more decided than shown", "groups.0.rejectSample", counts(2, 3, 1)],
    [
      "a verdict row larger than its counts allow",
      "groups.0.byVerdict.strong",
      counts(4, 5, 3),
    ],
    [
      "a signal row that is not a count",
      "groups.0.bySignal.2",
      withCounts({ bucket: "headcount_shrinking" }, 2, 3, 1),
    ],
  ])(
    "fails closed on counts that contradict each other: %s",
    async (_label, path, replacement) => {
      await refuses(set(roleMetrics(), path, replacement));
    },
  );

  it("fails closed when the parts do not add up to the queue", async () => {
    const base = roleMetrics();
    // The verdicts.
    await refuses(set(base, "groups.0.byVerdict.strong", counts(4, 4, 2)));
    await refuses(set(base, "groups.0.byVerdict.maybe", counts(7, 4, 1)));
    // The company groups.
    await refuses(
      set(base, "groups.0.byGroup.3", withCounts({ group: "market" }, 1, 1, 0)),
    );
    await refuses(
      set(
        base,
        "groups.0.byGroup.0",
        withCounts({ group: "mentioned" }, 4, 5, 3),
      ),
    );
    // The cycles of a list that was not cut.
    await refuses(set(base, "groups.0.byCycle.1.approved", 1));
    await refuses(popAt(base, "groups.0.byCycle"));
    // A signal bucket larger than the queue.
    await refuses(
      set(
        base,
        "groups.0.bySignal.0",
        withCounts({ bucket: "layoffs" }, 11, 8, 4),
      ),
    );
    await refuses(
      set(
        base,
        "groups.0.bySignal.0",
        withCounts({ bucket: "layoffs" }, 10, 9, 4),
      ),
    );
    await refuses(
      set(
        base,
        "groups.0.bySignal.0",
        withCounts({ bucket: "layoffs" }, 10, 8, 5),
      ),
    );
  });

  it("fails closed on a decision time that cannot be right", async () => {
    const base = roleMetrics();
    await refuses(set(base, "groups.0.decisionTime.medianMs", 5_000_000));
    await refuses(set(base, "groups.0.decisionTime.p90Ms", 3_600_001));
    await refuses(set(base, "groups.0.decisionTime.p90Ms", 100));
    await refuses(set(base, "groups.0.decisionTime.clampedCount", 8));
    await refuses(set(base, "groups.0.decisionTime.medianMs", null));
    await refuses(set(base, "groups.0.decisionTime.count", 8));
    await refuses(set(base, "groups.0.decisionTime.medianMs", -1));
  });

  it("fails closed on a cycle list that is cut wrongly or out of order", async () => {
    const base = roleMetrics();
    await refuses(set(base, "groups.0.byCycleTruncated", true));
    await refuses(reverseAt(base, "groups.0.byCycle"));
    await refuses(set(base, "groups.0.byCycle.1.cycleNumber", 3));
    const tooMany = Array.from({ length: 101 }, (_, index) =>
      cycleRow(ids.cycleOne, 101 - index, "completed", 1, 0, 0, 0),
    );
    await refuses(
      edits(base, [
        ["groups.0.byCycle", tooMany],
        ["groups.0.queue", counts(0, 0, 0)],
      ]),
    );
  });

  it("reads a cut cycle list that stops at 100 and says there are more", async () => {
    const cut = Array.from({ length: 100 }, (_, index) =>
      cycleRow(ids.cycleOne, 100 - index, "completed", 1, 0, 0, 0),
    );
    const base = roleMetrics();
    const { port } = repository(
      loaded(
        edits(base, [
          ["groups.0.byCycle", cut],
          ["groups.0.byCycleTruncated", true],
        ]),
      ),
    );
    await expect(
      port.loadAutonomousSourcingReviewMetrics(actor, ask()),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { groups: [{ byCycleTruncated: true }] },
    });
  });

  it("fails closed on a cycle row that does not suit its scope", async () => {
    const base = roleMetrics();
    // One Role's rows have a cycle, a status and one Role.
    await refuses(set(base, "groups.0.byCycle.0.cycleId", null));
    await refuses(set(base, "groups.0.byCycle.0.status", null));
    await refuses(set(base, "groups.0.byCycle.0.roleCount", 2));
    // Every Role's rows have neither a cycle nor a status.
    const across = acrossMetrics();
    await refuses(
      set(across, "groups.0.byCycle.0.cycleId", ids.cycleOne),
      ask({ roleId: null }),
    );
    await refuses(
      set(across, "groups.0.byCycle.0.status", "completed"),
      ask({ roleId: null }),
    );
    await refuses(
      set(across, "groups.0.byCycle.0.roleCount", 0),
      ask({ roleId: null }),
    );
    // And their numbers rise.
    await refuses(reverseAt(across, "groups.0.byCycle"), ask({ roleId: null }));
  });

  it("fails closed when the scope is not the question that was asked", async () => {
    const base = roleMetrics();
    await refuses(set(base, "scope.roleId", ids.roleTwo));
    await refuses(set(base, "scope.roleId", null));
    await refuses(set(base, "scope.split", "policy"));
    await refuses(set(base, "scope.asOf", "2026-11-20T12:00:01+00:00"));
    await refuses(set(base, "scope.windowStartsAt", null));
    await refuses(
      set(base, "scope.windowStartsAt", "2026-08-22T12:00:01+00:00"),
    );
    await refuses(base, ask({ windowDays: 30 }));
    await refuses(base, ask({ windowDays: null }));
    await refuses(base, ask({ roleId: null }));
    await refuses(set(base, "scope.rolesIncluded", 2));
    await refuses(set(base, "scope.cyclesIncluded", 0));
  });

  it("fails closed on groups that do not suit the split", async () => {
    const base = roleMetrics();
    // No split is one group, and its key names no version.
    await refuses(pushAt(base, "groups", base.groups[0]));
    await refuses(set(base, "groups", []));
    await refuses(set(base, "groups.0.key.policyVersionId", ids.policyOne));
    // A split's group names its version, id and number together and in its own dimension.
    const keyed = (key: Record<string, unknown>) =>
      edits(base, [
        ["groups.0.key", { ...noKey, ...key }],
        ["scope.split", "policy"],
      ]);
    await refuses(
      keyed({ policyVersionId: ids.policyOne }),
      ask({ split: "policy" }),
    );
    await refuses(keyed({ policyVersionNumber: 1 }), ask({ split: "policy" }));
    await refuses(keyed({}), ask({ split: "policy" }));
    await refuses(
      keyed({
        judgePromptVersionId: ids.promptOne,
        judgePromptVersionNumber: 1,
      }),
      ask({ split: "policy" }),
    );
    await refuses(
      keyed({ policyVersionId: ids.policyOne, policyVersionNumber: 0 }),
      ask({ split: "policy" }),
    );
    // Newest version first, each once.
    const one = base.groups[0]!;
    const two = (first: number, second: number, secondId = ids.policyOne) =>
      edits(base, [
        ["scope.split", "policy"],
        ["scope.cyclesIncluded", 2],
        [
          "groups",
          [
            {
              ...structuredClone(one),
              byCycle: [one.byCycle[0]],
              key: {
                ...noKey,
                policyVersionId: ids.policyTwo,
                policyVersionNumber: first,
              },
              queue: counts(3, 3, 2),
              byGroup: groupRows({ mentioned: [3, 3, 2] }),
              bySignal: signalRows({ layoffs: [3, 3, 2] }),
              byVerdict: { maybe: counts(2, 2, 1), strong: counts(1, 1, 1) },
              decisionTime: {
                ...time,
                count: 3,
                clampedCount: 0,
                missingCount: 0,
                medianMs: 5_000,
                p90Ms: 6_000,
              },
            },
            {
              ...structuredClone(one),
              byCycle: [one.byCycle[1]],
              key: {
                ...noKey,
                policyVersionId: secondId,
                policyVersionNumber: second,
              },
              queue: counts(7, 5, 2),
              byGroup: groupRows({
                market: [1, 1, 1],
                member: [2, 1, 0],
                mentioned: [2, 2, 1],
                recommended: [2, 1, 0],
              }),
              bySignal: signalRows({
                layoffs: [3, 3, 2],
                untracked: [2, 1, 0],
              }),
              byVerdict: { maybe: counts(4, 2, 0), strong: counts(3, 3, 2) },
              decisionTime: {
                clampedCount: 1,
                count: 4,
                medianMs: 3_000,
                missingCount: 1,
                p90Ms: 3_600_000,
              },
            },
          ],
        ],
      ]);
    await expect(
      repository(loaded(two(2, 1))).port.loadAutonomousSourcingReviewMetrics(
        actor,
        ask({ split: "policy" }),
      ),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await refuses(two(1, 2), ask({ split: "policy" }));
    await refuses(two(2, 2), ask({ split: "policy" }));
    await refuses(two(2, 1, ids.policyTwo), ask({ split: "policy" }));
  });

  it("fails closed on a Role list that does not suit the scope", async () => {
    const across = acrossMetrics();
    const everyRole = ask({ roleId: null });
    // One Role has none, and every Role has one.
    await refuses(set(roleMetrics(), "perRole", []));
    await refuses(set(roleMetrics(), "perRoleTruncated", false));
    await refuses(set(across, "perRole", null), everyRole);
    await refuses(set(across, "perRoleTruncated", null), everyRole);
    await refuses(set(across, "perRoleTruncated", true), everyRole);
    // Most decided first, then by identifier, each Role once.
    await refuses(reverseAt(across, "perRole"), everyRole);
    await refuses(set(across, "perRole.1.roleId", ids.roleThree), everyRole);
    await refuses(
      edits(across, [
        ["perRole.1.queue", counts(11, 11, 5)],
        ["perRole.2.roleId", ids.role],
      ]),
      everyRole,
    );
    // Every Role with a cycle in scope is listed, and they add up to the groups.
    await refuses(popAt(across, "perRole"), everyRole);
    await refuses(set(across, "scope.rolesIncluded", 4), everyRole);
    await refuses(set(across, "perRole.2.queue", counts(4, 3, 1)), everyRole);
    await refuses(
      set(across, "perRole.2.rejectSample", counts(1, 1, 1)),
      everyRole,
    );
  });

  it("reads a Role list cut at 500 and refuses a cut list of another length", async () => {
    const roleAt = (index: number) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const rows = Array.from({ length: 500 }, (_, index) => ({
      queue: counts(0, 0, 0),
      rejectSample: counts(0, 0, 0),
      roleId: roleAt(index + 1),
    }));
    const emptyGroup = acrossGroup({
      byCycle: [],
      byGroup: groupRows({}),
      bySignal: signalRows({}),
      byVerdict: { maybe: counts(0, 0, 0), strong: counts(0, 0, 0) },
      decisionTime: {
        clampedCount: 0,
        count: 0,
        medianMs: null,
        missingCount: 0,
        p90Ms: null,
      },
      queue: counts(0, 0, 0),
      rejectSample: counts(0, 0, 0),
    });
    const cut = acrossMetrics({
      groups: [emptyGroup],
      perRole: rows,
      perRoleTruncated: true,
      scope: roleScope({
        cyclesIncluded: 501,
        roleId: null,
        rolesIncluded: 501,
      }),
    });
    await expect(
      repository(loaded(cut)).port.loadAutonomousSourcingReviewMetrics(
        actor,
        ask({ roleId: null }),
      ),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: { perRoleTruncated: true },
    });
    await refuses(popAt(cut, "perRole"), ask({ roleId: null }));
    await refuses(
      pushAt(cut, "perRole", {
        queue: counts(0, 0, 0),
        rejectSample: counts(0, 0, 0),
        roleId: roleAt(501),
      }),
      ask({ roleId: null }),
    );
  });
});

describe("autonomous sourcing review metrics inputs", () => {
  it("refuses an identifier or a question the door cannot take before any query", async () => {
    for (const [member, auth, query] of [
      ["member", ids.user, ask()],
      [ids.member, "user", ask()],
      [ids.member, ids.user, ask({ roleId: "role" })],
      [ids.member, ids.user, ask({ windowDays: 7 as unknown as 30 })],
      [ids.member, ids.user, ask({ split: "company" as unknown as "none" })],
      [ids.member, ids.user, ask({ asOf: new Date(Number.NaN) })],
    ] as const) {
      const { execute, port } = repository(loaded(roleMetrics()));
      await expect(
        port.loadAutonomousSourcingReviewMetrics(
          { actorAuthUserId: auth, actorMemberId: member },
          query,
        ),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("answers an unavailable database with the runtime's own error, never a partial view", async () => {
    const execute = vi
      .fn<AutonomousSourcingReviewMetricsQueryExecutor>()
      .mockRejectedValue(new Error("connection to 10.0.0.1 refused"));
    const port = createAutonomousSourcingReviewMetricsRepository(
      execute,
      error,
    );

    await expect(
      port.loadAutonomousSourcingReviewMetrics(actor, ask()),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing review metrics runtime guard", () => {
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
      web.loadAutonomousSourcingReviewMetrics(actor, ask()),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingReviewMetrics(actor, ask()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingReviewMetrics(actor, ask()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
