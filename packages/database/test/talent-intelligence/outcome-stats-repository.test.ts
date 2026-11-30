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

import { outcomeFunnelSteps } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createOutcomeStatsRepository,
  type OutcomeStatsQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  actor: "11111111-1111-4111-8111-111111111111",
  auth: "11111111-1111-4111-8111-111111111112",
  market1: "77777777-7777-4777-8777-777777777771",
  market2: "77777777-7777-4777-8777-777777777772",
  role: "33333333-3333-4333-8333-333333333333",
  role2: "33333333-3333-4333-8333-333333333334",
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi.fn<OutcomeStatsQueryExecutor>().mockResolvedValue(rows);
  return { execute, ...createOutcomeStatsRepository(execute, error) };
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

const header = (overrides: Record<string, unknown> = {}) => ({
  asOf: "2026-11-30T12:00:00.123456+00:00",
  functionKey: "sales",
  kindBasis: "role_kind",
  minimumSample: 10,
  policyVersion: 1,
  roleId: ids.role,
  scope: "this_client",
  seniorityMax: "lead",
  seniorityMin: "senior",
  windowMonths: 18,
  windowStart: "2025-05-30T12:00:00.123456+00:00",
  ...overrides,
});

/** Nine steps whose rates are the domain's: reached for each, continued the same, minimum sample 10. */
function steps(reached: readonly number[], minimum = 10) {
  return outcomeFunnelSteps.map((step, index) => {
    const previous = reached[index - 1] ?? 0;
    const continued = index === 0 ? null : Math.min(reached[index]!, previous);
    return {
      continued,
      rateBasisPoints:
        index === 0 || previous === 0 || previous < minimum
          ? null
          : Math.floor((continued! * 10_000) / previous),
      reached: reached[index],
      step,
    };
  });
}
const funnelReach = [12, 10, 9, 8, 6, 5, 4, 2, 1];

const funnelJson = (overrides: Record<string, unknown> = {}) => ({
  groups: [],
  grouping: "none",
  header: header(),
  hiddenGroupCount: 0,
  totals: steps(funnelReach),
  unitCount: 12,
  ...overrides,
});

const funnelQuery = (overrides: Record<string, unknown> = {}) => ({
  grouping: "none" as const,
  roleId: ids.role,
  scope: "this_client" as const,
  ...overrides,
});

describe("the funnel doors", () => {
  it("send the Role, the scope and the grouping with their casts, the Role in lowercase", async () => {
    const { execute, loadOutcomeFunnelForRole } = repository([
      { outcome: "loaded", statsJson: funnelJson() },
    ]);
    const answer = await loadOutcomeFunnelForRole(
      funnelQuery({ roleId: ids.role.toUpperCase() }),
    );
    expect(door(execute)).toBe("private.load_outcome_funnel_for_role");
    expect(sent(execute)).toEqual([ids.role, "this_client", "none"]);
    expect(casts(execute)).toEqual(["uuid", "text", "text"]);
    expect(answer).toMatchObject({
      funnel: { grouping: "none", unitCount: 12 },
      outcome: "loaded",
    });
    if (answer.outcome !== "loaded") throw new Error("expected a funnel");
    expect(answer.funnel.header.asOf).toEqual(
      new Date("2026-11-30T12:00:00.123Z"),
    );
    expect(answer.funnel.totals[1]).toEqual({
      continued: 10,
      rateBasisPoints: 8333,
      reached: 10,
      step: "cpl_approved",
    });
    // Nine people reached the step before, below ten: the counts stay and the rate is withheld.
    expect(answer.funnel.totals[3]).toMatchObject({
      rateBasisPoints: null,
      reached: 8,
    });
  });

  it("send the Member pair first for the Member door", async () => {
    const { execute, loadOutcomeFunnelForRoleForMember } = repository([
      { outcome: "loaded", statsJson: funnelJson() },
    ]);
    await loadOutcomeFunnelForRoleForMember(actor, funnelQuery());
    expect(door(execute)).toBe(
      "private.load_outcome_funnel_for_role_for_member",
    );
    expect(sent(execute)).toEqual([
      ids.actor,
      ids.auth,
      ids.role,
      "this_client",
      "none",
    ]);
    expect(casts(execute)).toEqual(["uuid", "uuid", "uuid", "text", "text"]);
  });

  it("read every refusal with no figures and refuse a figure that comes with one", async () => {
    for (const outcome of [
      "pooled_unavailable",
      "invalid_request",
      "role_not_found",
    ] as const) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome, statsJson: null },
      ]);
      await expect(loadOutcomeFunnelForRole(funnelQuery())).resolves.toEqual({
        outcome,
      });
      const withFigures = repository([{ outcome, statsJson: funnelJson() }]);
      await expect(
        withFigures.loadOutcomeFunnelForRole(funnelQuery()),
      ).rejects.toThrow("database unavailable");
    }
    const { loadOutcomeFunnelForRoleForMember } = repository([
      { outcome: "actor_forbidden", statsJson: null },
    ]);
    await expect(
      loadOutcomeFunnelForRoleForMember(actor, funnelQuery()),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    const worker = repository([
      { outcome: "actor_forbidden", statsJson: null },
    ]);
    await expect(
      worker.loadOutcomeFunnelForRole(funnelQuery()),
    ).rejects.toThrow("database unavailable");
  });

  it("read a group for every grouping", async () => {
    const cases: readonly [string, unknown, Record<string, unknown>?][] = [
      ["employer", { employer: "tracked", marketCompanyId: ids.market1 }],
      ["employer", { employer: "untracked", marketCompanyId: null }],
      [
        "employer_background",
        { functionKey: "sales", seniorityMax: "unknown", seniorityMin: "mid" },
      ],
      [
        "employer_background",
        { functionKey: null, seniorityMax: null, seniorityMin: null },
      ],
      ["source_group", { sourceGroup: "autonomous_untargeted" }],
      ["market_signal", { signalKind: "untracked" }],
      ["target_company", { targetName: "Acme Robotics" }],
      ["target_company", { targetName: null }],
      ["role", { roleId: ids.role2 }],
    ];
    for (const [grouping, key] of cases) {
      const { loadOutcomeFunnelForRole } = repository([
        {
          outcome: "loaded",
          statsJson: funnelJson({
            groups: [{ key, steps: steps([5, 4, 3, 2, 1, 1, 0, 0, 0]) }],
            grouping,
          }),
        },
      ]);
      const answer = await loadOutcomeFunnelForRole(funnelQuery({ grouping }));
      expect(answer).toMatchObject({
        funnel: { groups: [{ key }], grouping },
        outcome: "loaded",
      });
    }
  });

  it("refuse a group key of another grouping, an extra key and a name or a person among the keys", async () => {
    const bad: readonly [string, unknown][] = [
      ["employer", { sourceGroup: "member" }],
      ["employer", { employer: "tracked", marketCompanyId: null }],
      ["employer", { employer: "unknown", marketCompanyId: ids.market1 }],
      [
        "employer",
        { employer: "tracked", marketCompanyId: ids.market1, name: "X" },
      ],
      [
        "employer_background",
        { functionKey: "sales", seniorityMax: null, seniorityMin: null },
      ],
      [
        "employer_background",
        { functionKey: "astronomy", seniorityMax: "mid", seniorityMin: "mid" },
      ],
      ["source_group", { sourceGroup: "somewhere" }],
      ["market_signal", { signalKind: "" }],
      ["target_company", { targetName: "" }],
      ["role", { personId: ids.actor, roleId: ids.role }],
      ["role", { roleId: "nope" }],
    ];
    for (const [grouping, key] of bad) {
      const { loadOutcomeFunnelForRole } = repository([
        {
          outcome: "loaded",
          statsJson: funnelJson({
            groups: [{ key, steps: steps([5, 4, 3, 2, 1, 1, 0, 0, 0]) }],
            grouping,
          }),
        },
      ]);
      await expect(
        loadOutcomeFunnelForRole(funnelQuery({ grouping })),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuse a rate that is not the domain's rate of the counts beside it", async () => {
    const wrong = steps(funnelReach);
    wrong[1] = { ...wrong[1]!, rateBasisPoints: 8334 };
    const shown = steps(funnelReach);
    // The step before has nine people, below the minimum, so a number there is a rate that must be withheld.
    shown[3] = { ...shown[3]!, rateBasisPoints: 8888 };
    const zero = steps(funnelReach);
    zero[1] = { ...zero[1]!, rateBasisPoints: null };
    for (const totals of [wrong, shown, zero]) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome: "loaded", statsJson: funnelJson({ totals }) },
      ]);
      await expect(loadOutcomeFunnelForRole(funnelQuery())).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuse counts that cannot be: continued above reached, more people than the unit count, a step missing or out of order", async () => {
    const above = steps(funnelReach);
    above[2] = { ...above[2]!, continued: 11 };
    const tooMany = steps([13, 10, 9, 8, 6, 5, 4, 2, 1]);
    const missing = steps(funnelReach).slice(0, 8);
    const swapped = steps(funnelReach);
    [swapped[1], swapped[2]] = [swapped[2]!, swapped[1]!];
    const firstHasRate = steps(funnelReach);
    firstHasRate[0] = { ...firstHasRate[0]!, rateBasisPoints: 10_000 };
    for (const totals of [above, tooMany, missing, swapped, firstHasRate]) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome: "loaded", statsJson: funnelJson({ totals }) },
      ]);
      await expect(loadOutcomeFunnelForRole(funnelQuery())).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuse an extra key anywhere: a person id or a client name is not a key it knows", async () => {
    const withExtraStep = steps(funnelReach).map((step, index) =>
      index === 4 ? { ...step, personId: ids.actor } : step,
    );
    const documents = [
      { ...funnelJson(), clientName: "Acme" },
      funnelJson({ header: { ...header(), companyId: ids.market1 } }),
      funnelJson({ totals: withExtraStep }),
      funnelJson({ header: { ...header(), roleTitle: "VP Sales" } }),
    ];
    for (const statsJson of documents) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome: "loaded", statsJson },
      ]);
      await expect(loadOutcomeFunnelForRole(funnelQuery())).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuse a header that is not the one asked for or not one a Role can have", async () => {
    const headers = [
      header({ roleId: ids.role2 }),
      header({ scope: "pooled" }),
      header({ kindBasis: "role_only" }),
      header({ functionKey: "other" }),
      header({ functionKey: null }),
      header({ seniorityMin: "lead", seniorityMax: "senior" }),
      header({ minimumSample: 9 }),
      header({ windowMonths: 0 }),
      header({ asOf: "2025-01-01T00:00:00Z" }),
      header({ policyVersion: 0 }),
    ];
    for (const value of headers) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome: "loaded", statsJson: funnelJson({ header: value }) },
      ]);
      await expect(loadOutcomeFunnelForRole(funnelQuery())).rejects.toThrow(
        "database unavailable",
      );
    }
    const roleOnly = header({
      functionKey: null,
      kindBasis: "role_only",
      seniorityMax: null,
      seniorityMin: null,
    });
    const { loadOutcomeFunnelForRole } = repository([
      { outcome: "loaded", statsJson: funnelJson({ header: roleOnly }) },
    ]);
    await expect(
      loadOutcomeFunnelForRole(funnelQuery()),
    ).resolves.toMatchObject({
      funnel: { header: { kindBasis: "role_only" } },
      outcome: "loaded",
    });
    // A pooled answer exists only for a Role with a kind.
    const pooledRoleOnly = repository([
      {
        outcome: "loaded",
        statsJson: funnelJson({
          header: { ...roleOnly, scope: "pooled" },
        }),
      },
    ]);
    await expect(
      pooledRoleOnly.loadOutcomeFunnelForRole(funnelQuery({ scope: "pooled" })),
    ).rejects.toThrow("database unavailable");
  });

  it("refuse more than a hundred groups, a repeated group, groups out of order and a hidden count without a full hundred", async () => {
    const group = (company: string, reached: readonly number[]) => ({
      key: { employer: "tracked", marketCompanyId: company },
      steps: steps(reached),
    });
    const small = [5, 4, 3, 2, 1, 1, 0, 0, 0];
    const big = [9, 4, 3, 2, 1, 1, 0, 0, 0];
    const ok = repository([
      {
        outcome: "loaded",
        statsJson: funnelJson({
          groups: [group(ids.market1, big), group(ids.market2, small)],
          grouping: "employer",
        }),
      },
    ]);
    await expect(
      ok.loadOutcomeFunnelForRole(funnelQuery({ grouping: "employer" })),
    ).resolves.toMatchObject({ outcome: "loaded" });
    const documents = [
      funnelJson({
        groups: [group(ids.market1, small), group(ids.market2, big)],
        grouping: "employer",
      }),
      funnelJson({
        groups: [group(ids.market1, big), group(ids.market1, small)],
        grouping: "employer",
      }),
      funnelJson({
        groups: [group(ids.market1, big)],
        grouping: "employer",
        hiddenGroupCount: 1,
      }),
      funnelJson({
        groups: Array.from({ length: 101 }, (_, index) =>
          group(
            `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`,
            small,
          ),
        ),
        grouping: "employer",
      }),
      funnelJson({
        groups: [group(ids.market1, big)],
        grouping: "none",
      }),
      funnelJson({ grouping: "role" }),
    ];
    for (const statsJson of documents) {
      const { loadOutcomeFunnelForRole } = repository([
        { outcome: "loaded", statsJson },
      ]);
      await expect(
        loadOutcomeFunnelForRole(funnelQuery({ grouping: "employer" })),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuse a request the database would refuse before it is sent", async () => {
    for (const query of [
      funnelQuery({ roleId: "nope" }),
      funnelQuery({ scope: "pooled", grouping: "role" }),
      funnelQuery({ scope: "pooled", grouping: "target_company" }),
      funnelQuery({ scope: "sideways" }),
      funnelQuery({ grouping: "by_colour" }),
    ]) {
      const { execute, loadOutcomeFunnelForRole } = repository([]);
      await expect(loadOutcomeFunnelForRole(query as never)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the company doors", () => {
  const query = (overrides: Record<string, unknown> = {}) => ({
    marketCompanyIds: [ids.market1, ids.market2],
    roleId: ids.role,
    scope: "pooled" as const,
    ...overrides,
  });
  const document = (overrides: Record<string, unknown> = {}) => ({
    companies: [
      { marketCompanyId: ids.market1, steps: steps(funnelReach) },
      {
        marketCompanyId: ids.market2,
        steps: steps([0, 0, 0, 0, 0, 0, 0, 0, 0]),
      },
    ],
    header: header({ scope: "pooled" }),
    ...overrides,
  });

  it("send the ids as one uuid array and read the companies in the order asked", async () => {
    const { execute, loadCompanyOutcomesForRole } = repository([
      { outcome: "loaded", statsJson: document() },
    ]);
    const answer = await loadCompanyOutcomesForRole(
      query({ marketCompanyIds: [ids.market1.toUpperCase(), ids.market2] }),
    );
    expect(door(execute)).toBe("private.load_company_outcomes_for_role");
    expect(sent(execute)).toEqual([
      ids.role,
      "pooled",
      [ids.market1, ids.market2],
    ]);
    expect(casts(execute)).toEqual(["uuid", "text", "uuid[]"]);
    expect(answer).toMatchObject({
      companyOutcomes: {
        companies: [
          { marketCompanyId: ids.market1 },
          { marketCompanyId: ids.market2 },
        ],
      },
      outcome: "loaded",
    });
  });

  it("send the Member pair first", async () => {
    const { execute, loadCompanyOutcomesForRoleForMember } = repository([
      { outcome: "loaded", statsJson: document() },
    ]);
    await loadCompanyOutcomesForRoleForMember(actor, query());
    expect(door(execute)).toBe(
      "private.load_company_outcomes_for_role_for_member",
    );
    expect(casts(execute)).toEqual(["uuid", "uuid", "uuid", "text", "uuid[]"]);
  });

  it("refuse companies out of order, missing or not asked for", async () => {
    const swapped = document({
      companies: [
        { marketCompanyId: ids.market2, steps: steps(funnelReach) },
        { marketCompanyId: ids.market1, steps: steps(funnelReach) },
      ],
    });
    const short = document({
      companies: [{ marketCompanyId: ids.market1, steps: steps(funnelReach) }],
    });
    const named = document({
      companies: [
        {
          companyName: "Acme",
          marketCompanyId: ids.market1,
          steps: steps(funnelReach),
        },
        { marketCompanyId: ids.market2, steps: steps(funnelReach) },
      ],
    });
    for (const statsJson of [swapped, short, named]) {
      const { loadCompanyOutcomesForRole } = repository([
        { outcome: "loaded", statsJson },
      ]);
      await expect(loadCompanyOutcomesForRole(query())).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("read every refusal and refuse a request it would not send", async () => {
    for (const outcome of [
      "pooled_unavailable",
      "invalid_request",
      "role_not_found",
    ] as const) {
      const { loadCompanyOutcomesForRole } = repository([
        { outcome, statsJson: null },
      ]);
      await expect(loadCompanyOutcomesForRole(query())).resolves.toEqual({
        outcome,
      });
    }
    for (const bad of [
      query({ marketCompanyIds: [] }),
      query({ marketCompanyIds: [ids.market1, ids.market1.toUpperCase()] }),
      query({ marketCompanyIds: ["nope"] }),
      query({
        marketCompanyIds: Array.from(
          { length: 501 },
          (_, index) =>
            `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`,
        ),
      }),
    ]) {
      const { execute, loadCompanyOutcomesForRole } = repository([]);
      await expect(loadCompanyOutcomesForRole(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the reason doors", () => {
  const reason = (overrides: Record<string, unknown> = {}) => ({
    code: "too_senior",
    count: 10,
    reasonList: "autonomous_review_quick_picks",
    shareBasisPoints: 8333,
    ...overrides,
  });
  const document = (overrides: Record<string, unknown> = {}) => ({
    clientPasses: {
      hiddenReasonCount: 0,
      passedCount: 3,
      reasons: [
        reason({
          code: "role_brain_item",
          count: 1,
          reasonList: "slack_client_pass_reasons",
          shareBasisPoints: null,
        }),
      ],
    },
    cplRejections: {
      hiddenReasonCount: 0,
      reasons: [
        reason(),
        reason({
          code: "role_brain_anti_pattern",
          count: 1,
          reasonList: "candidate_review_rejection",
          shareBasisPoints: 833,
        }),
      ],
      rejectedCount: 12,
    },
    header: header(),
    ...overrides,
  });

  it("send the Role and the scope and read the two sides", async () => {
    const { execute, loadRejectReasonsForRole } = repository([
      { outcome: "loaded", statsJson: document() },
    ]);
    const answer = await loadRejectReasonsForRole({
      roleId: ids.role,
      scope: "this_client",
    });
    expect(door(execute)).toBe("private.load_reject_reasons_for_role");
    expect(sent(execute)).toEqual([ids.role, "this_client"]);
    expect(answer).toMatchObject({
      outcome: "loaded",
      rejectReasons: {
        clientPasses: { passedCount: 3 },
        cplRejections: { rejectedCount: 12 },
      },
    });
  });

  it("send the Member pair first", async () => {
    const { execute, loadRejectReasonsForRoleForMember } = repository([
      { outcome: "loaded", statsJson: document() },
    ]);
    await loadRejectReasonsForRoleForMember(actor, {
      roleId: ids.role,
      scope: "this_client",
    });
    expect(casts(execute)).toEqual(["uuid", "uuid", "uuid", "text"]);
  });

  it("refuse a share that is not the count over the people, a list of the other side, a count above the people, and an order that is not most common first", async () => {
    const cases = [
      document({
        cplRejections: {
          hiddenReasonCount: 0,
          reasons: [reason({ shareBasisPoints: 8000 })],
          rejectedCount: 12,
        },
      }),
      document({
        cplRejections: {
          hiddenReasonCount: 0,
          reasons: [reason({ reasonList: "slack_client_pass_reasons" })],
          rejectedCount: 12,
        },
      }),
      document({
        cplRejections: {
          hiddenReasonCount: 0,
          reasons: [reason({ count: 13, shareBasisPoints: 10_833 })],
          rejectedCount: 12,
        },
      }),
      document({
        cplRejections: {
          hiddenReasonCount: 0,
          reasons: [
            reason({ code: "a", count: 1, shareBasisPoints: 833 }),
            reason({ code: "b", count: 2, shareBasisPoints: 1666 }),
          ],
          rejectedCount: 12,
        },
      }),
      document({
        cplRejections: {
          hiddenReasonCount: 1,
          reasons: [reason()],
          rejectedCount: 12,
        },
      }),
      document({
        cplRejections: {
          hiddenReasonCount: 0,
          reasons: [reason({ code: "has a space" })],
          rejectedCount: 12,
        },
      }),
      document({
        clientPasses: {
          hiddenReasonCount: 0,
          passedCount: 3,
          reasons: [],
          note: "x",
        },
      }),
    ];
    for (const statsJson of cases) {
      const { loadRejectReasonsForRole } = repository([
        { outcome: "loaded", statsJson },
      ]);
      await expect(
        loadRejectReasonsForRole({ roleId: ids.role, scope: "this_client" }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the said versus did doors", () => {
  /** The four shown steps; each rate counts the people who also reached the step shown before it. */
  const sideSteps = (reached: readonly number[], minimum = 10) =>
    ["reviewed", "cpl_approved", "sent_to_client", "client_approved"].map(
      (step, index) => {
        const previous = reached[index - 1] ?? 0;
        const continued =
          index === 0 ? null : Math.min(reached[index]!, previous);
        return {
          continued,
          rateBasisPoints:
            index === 0 || previous === 0 || previous < minimum
              ? null
              : Math.floor((continued! * 10_000) / previous),
          reached: reached[index],
          step,
        };
      },
    );
  const document = (overrides: Record<string, unknown> = {}) => ({
    groups: [
      { group: "named", steps: sideSteps([12, 10, 8, 4]) },
      { group: "not_named", steps: sideSteps([3, 2, 1, 0]) },
      { group: "unknown", steps: sideSteps([0, 0, 0, 0]) },
    ],
    header: header(),
    namedShareOfClientApproved: {
      named: 4,
      shareBasisPoints: null,
      total: 4,
    },
    namedShareOfCplApproved: { named: 10, shareBasisPoints: 8333, total: 12 },
    ...overrides,
  });

  it("send the Role only and read three groups of four steps", async () => {
    const { execute, loadClientSaidVersusDid } = repository([
      { outcome: "loaded", statsJson: document() },
    ]);
    const answer = await loadClientSaidVersusDid({ roleId: ids.role });
    expect(door(execute)).toBe("private.load_client_said_versus_did");
    expect(sent(execute)).toEqual([ids.role]);
    expect(casts(execute)).toEqual(["uuid"]);
    expect(answer).toMatchObject({
      outcome: "loaded",
      saidVersusDid: {
        groups: [
          { group: "named" },
          { group: "not_named" },
          { group: "unknown" },
        ],
        namedShareOfCplApproved: {
          named: 10,
          shareBasisPoints: 8333,
          total: 12,
        },
      },
    });
  });

  it("hold each rate to the step shown before it, so people sent to the client without a reply label count against the CPL approved", async () => {
    // Twelve people sent to the client, ten of them approved by the CPL: the funnel's previous step (replied
    // with interest) is not shown here, so the rate is over the ten approved, whatever the reply labels say.
    const shown = sideSteps([14, 10, 12, 6]);
    expect(shown[2]).toMatchObject({
      continued: 10,
      rateBasisPoints: 10_000,
      reached: 12,
    });
    const { loadClientSaidVersusDid } = repository([
      {
        outcome: "loaded",
        statsJson: document({
          groups: [
            { group: "named", steps: shown },
            { group: "not_named", steps: sideSteps([3, 2, 1, 0]) },
            { group: "unknown", steps: sideSteps([0, 0, 0, 0]) },
          ],
        }),
      },
    ]);
    const answer = await loadClientSaidVersusDid({ roleId: ids.role });
    if (answer.outcome !== "loaded") throw new Error("expected an answer");
    expect(answer.saidVersusDid.groups[0]!.steps[2]).toEqual(shown[2]);
    // What the funnel's previous step gives when nobody carried a reply label: nobody reached it.
    const againstReplies = shown.map((step) =>
      step.step === "sent_to_client"
        ? { ...step, continued: 0, rateBasisPoints: null }
        : step,
    );
    const wrongRate = shown.map((step) =>
      step.step === "sent_to_client"
        ? { ...step, rateBasisPoints: 8333 }
        : step,
    );
    for (const steps of [againstReplies, wrongRate]) {
      const refused = repository([
        {
          outcome: "loaded",
          statsJson: document({
            groups: [
              { group: "named", steps },
              { group: "not_named", steps: sideSteps([3, 2, 1, 0]) },
              { group: "unknown", steps: sideSteps([0, 0, 0, 0]) },
            ],
          }),
        },
      ]);
      await expect(
        refused.loadClientSaidVersusDid({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("send the Member pair first and read the refusals", async () => {
    const { execute, loadClientSaidVersusDidForMember } = repository([
      { outcome: "actor_forbidden", statsJson: null },
    ]);
    await expect(
      loadClientSaidVersusDidForMember(actor, { roleId: ids.role }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(casts(execute)).toEqual(["uuid", "uuid", "uuid"]);
    for (const outcome of ["invalid_request", "role_not_found"] as const) {
      const refused = repository([{ outcome, statsJson: null }]);
      await expect(
        refused.loadClientSaidVersusDid({ roleId: ids.role }),
      ).resolves.toEqual({ outcome });
    }
    const pooled = repository([
      { outcome: "pooled_unavailable", statsJson: null },
    ]);
    await expect(
      pooled.loadClientSaidVersusDid({ roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuse a share that is not the named people over the total, a group missing, and a step out of order", async () => {
    const cases = [
      document({
        namedShareOfCplApproved: {
          named: 10,
          shareBasisPoints: 8000,
          total: 12,
        },
      }),
      document({
        namedShareOfCplApproved: {
          named: 13,
          shareBasisPoints: null,
          total: 12,
        },
      }),
      document({
        groups: [
          { group: "not_named", steps: sideSteps([3, 2, 1, 0]) },
          { group: "named", steps: sideSteps([12, 10, 8, 4]) },
          { group: "unknown", steps: sideSteps([0, 0, 0, 0]) },
        ],
      }),
      document({
        groups: [{ group: "named", steps: sideSteps([12, 10, 8, 4]) }],
      }),
      document({
        groups: [
          {
            group: "named",
            steps: sideSteps([12, 10, 8, 4]).slice().reverse(),
          },
          { group: "not_named", steps: sideSteps([3, 2, 1, 0]) },
          { group: "unknown", steps: sideSteps([0, 0, 0, 0]) },
        ],
      }),
    ];
    for (const statsJson of cases) {
      const { loadClientSaidVersusDid } = repository([
        { outcome: "loaded", statsJson },
      ]);
      await expect(
        loadClientSaidVersusDid({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the kind doors", () => {
  const band = {
    levelMax: "lead",
    levelMin: "senior",
    yearsMax: 12,
    yearsMin: 5,
  };
  const role = (n: number, overrides: Record<string, unknown> = {}) => ({
    functionCorrection: null,
    roleId: `33333333-3333-4333-8333-33333333330${n}`,
    roleTitle: "Account Executive",
    seniorityBand: band,
    ...overrides,
  });

  it("send the page size only, the cursor being the database's, and read the Roles in key order", async () => {
    const { execute, loadTalentRoleKindInputs } = repository([
      {
        lapFinished: true,
        outcome: "loaded",
        rolesJson: [
          role(1),
          role(2, { functionCorrection: "design", seniorityBand: null }),
        ],
      },
    ]);
    const answer = await loadTalentRoleKindInputs({ limit: 500 });
    expect(door(execute)).toBe("private.load_talent_role_kind_inputs");
    expect(sent(execute)).toEqual([500]);
    expect(casts(execute)).toEqual(["int4"]);
    expect(answer).toEqual({
      lapFinished: true,
      outcome: "loaded",
      roles: [
        {
          functionCorrection: null,
          roleId: "33333333-3333-4333-8333-333333333301",
          roleTitle: "Account Executive",
          seniorityBand: band,
        },
        {
          functionCorrection: "design",
          roleId: "33333333-3333-4333-8333-333333333302",
          roleTitle: "Account Executive",
          seniorityBand: null,
        },
      ],
    });
  });

  it("read a full page as an open lap, and refuse a lap flag that does not match the page", async () => {
    const full = repository([
      {
        lapFinished: false,
        outcome: "loaded",
        rolesJson: [role(1), role(2)],
      },
    ]);
    await expect(
      full.loadTalentRoleKindInputs({ limit: 2 }),
    ).resolves.toMatchObject({ lapFinished: false, outcome: "loaded" });
    const cases: readonly [unknown, number, unknown][] = [
      // A short page that says the lap goes on, and a full one that says it ended.
      [[role(1)], 2, false],
      [[role(1), role(2)], 2, true],
      [[], 2, false],
      [[role(1)], 2, null],
    ];
    for (const [rolesJson, limit, lapFinished] of cases) {
      const { loadTalentRoleKindInputs } = repository([
        { lapFinished, outcome: "loaded", rolesJson },
      ]);
      await expect(loadTalentRoleKindInputs({ limit })).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuse Roles out of key order, more than the page, and anything that is not a Role of this door", async () => {
    const cases: readonly [unknown, number][] = [
      [[role(2), role(1)], 500],
      [[role(2), role(2)], 500],
      [[role(4), role(5)], 1],
      [[role(4, { roleTitle: "   " })], 500],
      [[role(4, { roleTitle: "" })], 500],
      [[role(4, { functionCorrection: "astronomy" })], 500],
      [
        [role(4, { seniorityBand: { levelMax: "lead", levelMin: "senior" } })],
        500,
      ],
      [[role(4, { memberId: ids.actor })], 500],
      [{}, 500],
    ];
    for (const [rolesJson, limit] of cases) {
      const { loadTalentRoleKindInputs } = repository([
        { lapFinished: false, outcome: "loaded", rolesJson },
      ]);
      await expect(loadTalentRoleKindInputs({ limit })).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("read the refusal and a cursor another run holds, and refuse a page size it would not send", async () => {
    for (const outcome of ["invalid_request", "busy"] as const) {
      const { loadTalentRoleKindInputs } = repository([
        { lapFinished: null, outcome, rolesJson: null },
      ]);
      await expect(loadTalentRoleKindInputs({ limit: 5 })).resolves.toEqual({
        outcome,
      });
    }
    // A refusal that carries a page, or a busy answer that reports a lap, is not what the door says.
    for (const row of [
      { lapFinished: null, outcome: "busy", rolesJson: [] },
      { lapFinished: true, outcome: "busy", rolesJson: null },
      { lapFinished: false, outcome: "invalid_request", rolesJson: null },
    ]) {
      const { loadTalentRoleKindInputs } = repository([row]);
      await expect(loadTalentRoleKindInputs({ limit: 5 })).rejects.toThrow(
        "database unavailable",
      );
    }
    for (const bad of [{ limit: 0 }, { limit: 1001 }]) {
      const { execute, loadTalentRoleKindInputs: load } = repository([]);
      await expect(load(bad)).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  const kinds = [
    {
      kind: {
        functionKey: "sales" as const,
        seniorityMax: "lead" as const,
        seniorityMin: "senior" as const,
      },
      roleId: ids.role,
    },
    { kind: null, roleId: ids.role2 },
  ];

  it("write the page as one json document and read the four counts", async () => {
    const { execute, recordTalentRoleKinds } = repository([
      {
        missingCount: 0,
        outcome: "recorded",
        recordedCount: 1,
        removedCount: 0,
        unchangedCount: 1,
      },
    ]);
    const answer = await recordTalentRoleKinds({ kinds });
    expect(door(execute)).toBe("private.record_talent_role_kinds");
    expect(casts(execute)).toEqual(["jsonb"]);
    expect(JSON.parse(sent(execute)[0] as string)).toEqual([
      {
        kind: {
          functionKey: "sales",
          seniorityMax: "lead",
          seniorityMin: "senior",
        },
        roleId: ids.role,
      },
      { kind: null, roleId: ids.role2 },
    ]);
    expect(answer).toEqual({
      missingCount: 0,
      outcome: "recorded",
      recordedCount: 1,
      removedCount: 0,
      unchangedCount: 1,
    });
  });

  it("refuse counts that do not add up to the page and an invalid_request that carries counts", async () => {
    for (const row of [
      {
        missingCount: 0,
        outcome: "recorded",
        recordedCount: 1,
        removedCount: 0,
        unchangedCount: 0,
      },
      {
        missingCount: 1,
        outcome: "recorded",
        recordedCount: 1,
        removedCount: 1,
        unchangedCount: 1,
      },
      {
        missingCount: null,
        outcome: "recorded",
        recordedCount: 1,
        removedCount: 0,
        unchangedCount: 1,
      },
      {
        missingCount: 0,
        outcome: "invalid_request",
        recordedCount: 0,
        removedCount: 0,
        unchangedCount: 0,
      },
      { outcome: "recorded" },
    ]) {
      const { recordTalentRoleKinds } = repository([row]);
      await expect(recordTalentRoleKinds({ kinds })).rejects.toThrow(
        "database unavailable",
      );
    }
    const refused = repository([
      {
        missingCount: null,
        outcome: "invalid_request",
        recordedCount: null,
        removedCount: null,
        unchangedCount: null,
      },
    ]);
    await expect(refused.recordTalentRoleKinds({ kinds })).resolves.toEqual({
      outcome: "invalid_request",
    });
  });

  it("refuse a page it would not send: empty, repeated, too long, or a kind off the ladder", async () => {
    const good = kinds[0]!;
    for (const bad of [
      [],
      [good, good],
      [good, { ...good, roleId: ids.role.toUpperCase() }],
      [{ kind: { ...good.kind, functionKey: "astronomy" }, roleId: ids.role }],
      [{ kind: { ...good.kind, seniorityMin: "staff" }, roleId: ids.role }],
      [
        {
          kind: { ...good.kind, seniorityMin: "lead", seniorityMax: "mid" },
          roleId: ids.role,
        },
      ],
      [{ kind: good.kind, roleId: "nope" }],
      Array.from({ length: 1001 }, (_, index) => ({
        kind: null,
        roleId: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`,
      })),
    ]) {
      const { execute, recordTalentRoleKinds } = repository([]);
      await expect(
        recordTalentRoleKinds({ kinds: bad as never }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe("the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  it("keeps the Member doors to the web runtime and the worker doors to the worker", async () => {
    prisma.query.mockResolvedValue([
      { outcome: "role_not_found", statsJson: null },
    ]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadOutcomeFunnelForRoleForMember(actor, funnelQuery()),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await expect(
      web.loadCompanyOutcomesForRoleForMember(actor, {
        marketCompanyIds: [ids.market1],
        roleId: ids.role,
        scope: "this_client",
      }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await expect(
      web.loadRejectReasonsForRoleForMember(actor, {
        roleId: ids.role,
        scope: "this_client",
      }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await expect(
      web.loadClientSaidVersusDidForMember(actor, { roleId: ids.role }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    const asWorker = web as unknown as ReturnType<typeof createDatabase>;
    for (const call of [
      () => asWorker.loadOutcomeFunnelForRole(funnelQuery()),
      () =>
        asWorker.loadCompanyOutcomesForRole({
          marketCompanyIds: [ids.market1],
          roleId: ids.role,
          scope: "this_client",
        }),
      () =>
        asWorker.loadRejectReasonsForRole({
          roleId: ids.role,
          scope: "this_client",
        }),
      () => asWorker.loadClientSaidVersusDid({ roleId: ids.role }),
      () => asWorker.loadTalentRoleKindInputs({ limit: 1 }),
      () => asWorker.recordTalentRoleKinds({ kinds: [] }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadOutcomeFunnelForRole(funnelQuery()),
    ).resolves.toEqual({ outcome: "role_not_found" });
    const asWeb = worker as unknown as ReturnType<typeof createDatabase>;
    for (const call of [
      () => asWeb.loadOutcomeFunnelForRoleForMember(actor, funnelQuery()),
      () =>
        asWeb.loadCompanyOutcomesForRoleForMember(actor, {
          marketCompanyIds: [ids.market1],
          roleId: ids.role,
          scope: "this_client",
        }),
      () =>
        asWeb.loadRejectReasonsForRoleForMember(actor, {
          roleId: ids.role,
          scope: "this_client",
        }),
      () => asWeb.loadClientSaidVersusDidForMember(actor, { roleId: ids.role }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    await worker.close();
  });
});
