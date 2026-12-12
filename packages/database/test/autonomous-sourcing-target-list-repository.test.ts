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

import {
  createAutonomousSourcingTargetListRepository,
  type AutonomousSourcingTargetListQueryExecutor,
} from "../src/autonomous-sourcing-target-list-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  secondTarget: "88888888-8888-4888-8888-888888888888",
  target: "55555555-5555-4555-8555-555555555555",
  thirdTarget: "77777777-7777-4777-8777-777777777777",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const searched = {
  cycleNumber: 2,
  profilesFound: 12,
  settledAt: "2026-11-20T10:05:00.123456+00:00",
  status: "persisted",
};
const clientStage = {
  fundingTotalUsd: 12_000_000,
  growthBasisPoints: 18_000,
  headcount: 20,
  latestRound: "series_a",
  source: "provider",
};
const firstStage = {
  fundingTotalUsd: null,
  growthBasisPoints: 4_000,
  headcount: 12,
  latestRound: "seed",
};
const first = {
  approval: { approvedCount: 3, decidedCount: 8 },
  domain: "aurora.example.test",
  excluded: false,
  identified: true,
  lastSearch: searched,
  lockVersion: 3,
  name: "Aurora Pay",
  pinned: true,
  position: 1,
  sources: [
    {
      group: "mentioned",
      lastSeenAt: "2026-11-20T10:00:00.123456+00:00",
      reason: "Aurora Pay",
    },
    {
      group: "recommended",
      lastSeenAt: "2026-11-20T10:01:00+00:00",
      reason: "Recommended for payments depth",
    },
  ],
  stage: firstStage,
  status: "queued",
  statusReason: null,
  targetCompanyId: ids.target,
};
const second = {
  approval: { approvedCount: 0, decidedCount: 0 },
  domain: null,
  excluded: false,
  identified: false,
  lastSearch: null,
  lockVersion: 0,
  name: "Quill Data",
  pinned: false,
  position: 2,
  sources: [
    {
      group: "mentioned",
      lastSeenAt: "2026-11-20T10:00:00+00:00",
      reason: "Quill Data",
    },
  ],
  stage: null,
  status: "not_found",
  statusReason: "no_match",
  targetCompanyId: ids.secondTarget,
};
const approvalRule = { maxApprovalPercent: 10, minDecisions: 10 };
const listJson = {
  approvalRule,
  clientName: "Warp",
  clientStage,
  cycleNumber: 2,
  enabled: true,
  pauseReason: null,
};
const loaded = {
  companiesJson: [first, second],
  listJson,
  outcome: "loaded",
  truncated: false,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingTargetListQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingTargetListRepository(execute, error),
  };
}
const read = (port: ReturnType<typeof repository>["port"]) =>
  port.loadAutonomousSourcingTargetList(actor, ids.role);

describe("autonomous sourcing target list read", () => {
  it("reads the switch, the cycle and each company with its sources, last search and lock version", async () => {
    const { execute, port } = repository([loaded]);

    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        companies: [
          {
            ...first,
            lastSearch: {
              ...searched,
              settledAt: new Date("2026-11-20T10:05:00.123Z"),
            },
            sources: [
              {
                group: "mentioned",
                lastSeenAt: new Date("2026-11-20T10:00:00.123Z"),
                reason: "Aurora Pay",
              },
              {
                group: "recommended",
                lastSeenAt: new Date("2026-11-20T10:01:00Z"),
                reason: "Recommended for payments depth",
              },
            ],
          },
          {
            ...second,
            sources: [
              {
                group: "mentioned",
                lastSeenAt: new Date("2026-11-20T10:00:00Z"),
                reason: "Quill Data",
              },
            ],
          },
        ],
        approvalRule,
        clientName: "Warp",
        clientStage,
        cycleNumber: 2,
        enabled: true,
        pauseReason: null,
        truncated: false,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(
      (execute.mock.calls[0]?.[0] as readonly string[]).join(""),
    ).toContain("from private.load_autonomous_sourcing_target_list_v3(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("reads a Role with no cycle as an empty list and a paused Role with its reason", async () => {
    const empty = repository([
      {
        ...loaded,
        companiesJson: [],
        listJson: { ...listJson, cycleNumber: null, enabled: false },
      },
    ]);
    expect(await read(empty.port)).toEqual({
      outcome: "loaded",
      view: {
        approvalRule,
        clientName: "Warp",
        clientStage,
        companies: [],
        cycleNumber: null,
        enabled: false,
        pauseReason: null,
        truncated: false,
      },
    });
    const paused = repository([
      {
        ...loaded,
        listJson: { ...listJson, pauseReason: "queue_full" },
      },
    ]);
    const result = await read(paused.port);
    expect(result).toMatchObject({
      outcome: "loaded",
      view: { pauseReason: "queue_full" },
    });
  });

  it("reads a Role with no cycle that lists the companies a Member added", async () => {
    const added = {
      ...second,
      lastSearch: null,
      position: 1,
      sources: [
        {
          group: "member",
          lastSeenAt: "2026-11-21T10:00:00+00:00",
          reason: "Stripe (stripe.com)",
        },
      ],
      status: "pending_lookup",
      statusReason: null,
      identified: false,
    };
    const { port } = repository([
      {
        ...loaded,
        companiesJson: [added],
        listJson: { ...listJson, cycleNumber: null, enabled: false },
      },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: {
        companies: [
          { sources: [{ group: "member" }], status: "pending_lookup" },
        ],
        cycleNumber: null,
      },
    });
  });

  it("reads a company the planner dropped for low approval with its counts", async () => {
    const dropped = {
      ...second,
      approval: { approvedCount: 0, decidedCount: 10 },
      identified: true,
      position: 1,
      status: "dropped",
      statusReason: "low_approval",
    };
    const { port } = repository([{ ...loaded, companiesJson: [dropped] }]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: {
        companies: [
          {
            approval: { approvedCount: 0, decidedCount: 10 },
            status: "dropped",
            statusReason: "low_approval",
          },
        ],
      },
    });
  });

  it.each([
    [
      "a company without an approval",
      {
        ...loaded,
        companiesJson: [{ ...first, approval: undefined }],
      },
    ],
    [
      "an approval with an extra key",
      {
        ...loaded,
        companiesJson: [
          { ...first, approval: { ...first.approval, rate: 0.375 } },
        ],
      },
    ],
    [
      "more approvals than decisions",
      {
        ...loaded,
        companiesJson: [
          { ...first, approval: { approvedCount: 9, decidedCount: 8 } },
        ],
      },
    ],
    [
      "a negative decision count",
      {
        ...loaded,
        companiesJson: [
          { ...first, approval: { approvedCount: 0, decidedCount: -1 } },
        ],
      },
    ],
    [
      "a low approval reason on a company that was not dropped",
      {
        ...loaded,
        companiesJson: [
          { ...second, status: "not_found", statusReason: "low_approval" },
        ],
      },
    ],
    [
      "a list of the first door, without the approval rule",
      {
        ...loaded,
        listJson: { cycleNumber: 2, enabled: true, pauseReason: null },
      },
    ],
    [
      "an approval rule with an extra key",
      {
        ...loaded,
        listJson: { ...listJson, approvalRule: { ...approvalRule, extra: 1 } },
      },
    ],
    [
      "a drop bar over 100 percent",
      {
        ...loaded,
        listJson: {
          ...listJson,
          approvalRule: { ...approvalRule, maxApprovalPercent: 101 },
        },
      },
    ],
    [
      "a minimum of zero decisions",
      {
        ...loaded,
        listJson: {
          ...listJson,
          approvalRule: { ...approvalRule, minDecisions: 0 },
        },
      },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("reads a client whose stage is unknown as a null stage", async () => {
    const { port } = repository([
      { ...loaded, listJson: { ...listJson, clientStage: null } },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { clientName: "Warp", clientStage: null },
    });
  });

  it.each([
    "above_client",
    "above_client_growth_unknown",
    "above_client_by_funding",
    "stage_unknown",
    "too_strong_rejects",
  ])("reads a company dropped for %s", async (statusReason) => {
    const { port } = repository([
      {
        ...loaded,
        companiesJson: [{ ...first, status: "dropped", statusReason }],
      },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { companies: [{ status: "dropped", statusReason }] },
    });
  });

  it.each([
    "above_client",
    "above_client_growth_unknown",
    "above_client_by_funding",
    "stage_unknown",
    "too_strong_rejects",
  ])("refuses a company that is not dropped but says %s", async (reason) => {
    const { port } = repository([
      {
        ...loaded,
        companiesJson: [
          { ...second, status: "not_found", statusReason: reason },
        ],
      },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a client stage with an extra key", { ...clientStage, extra: 1 }],
    [
      "a client stage without its source",
      { ...clientStage, source: undefined },
    ],
    ["a client stage from an unknown source", { ...clientStage, source: "ai" }],
    ["a headcount below zero", { ...clientStage, headcount: -1 }],
    ["a headcount that is a string", { ...clientStage, headcount: "20" }],
    ["a headcount with a fraction", { ...clientStage, headcount: 1.5 }],
    ["growth beyond the range", { ...clientStage, growthBasisPoints: -10_001 }],
    [
      "a round that is not a token",
      { ...clientStage, latestRound: "Series B" },
    ],
    ["funding below zero", { ...clientStage, fundingTotalUsd: -1 }],
  ])("refuses %s", async (_name, stage) => {
    const { port } = repository([
      { ...loaded, listJson: { ...listJson, clientStage: stage } },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a company stage with an extra key", { ...firstStage, source: "member" }],
    [
      "a company stage with a negative headcount",
      { ...firstStage, headcount: -3 },
    ],
    [
      "a company stage with an invalid round",
      { ...firstStage, latestRound: "" },
    ],
  ])("refuses %s", async (_name, stage) => {
    const { port } = repository([
      { ...loaded, companiesJson: [{ ...first, stage }] },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses a list without the client's name", async () => {
    const { port } = repository([
      { ...loaded, listJson: { ...listJson, clientName: "" } },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("reads a lock version as a number and refuses a string or a negative one", async () => {
    const { port } = repository([loaded]);
    const result = await read(port);
    expect(
      result.outcome === "loaded" && result.view.companies[0]?.lockVersion,
    ).toBe(3);
    for (const lockVersion of ["3", -1, 1.5, null, undefined]) {
      const bad = repository([
        { ...loaded, companiesJson: [{ ...first, lockVersion }] },
      ]);
      await expect(read(bad.port)).rejects.toThrow("database unavailable");
    }
  });

  it("counts a source reason in code points, as the database does", async () => {
    const reasonOf = (count: number) => "\u{1F600}".repeat(count);
    const withReason = (reason: string) =>
      repository([
        {
          ...loaded,
          companiesJson: [
            { ...first, sources: [{ ...first.sources[0], reason }] },
          ],
        },
      ]).port;
    const result = await read(withReason(reasonOf(1_000)));
    expect(
      result.outcome === "loaded" &&
        [...(result.view.companies[0]?.sources[0]?.reason ?? "")].length,
    ).toBe(1_000);
    await expect(read(withReason(reasonOf(1_001)))).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([["actor_forbidden" as const], ["role_not_found" as const]])(
    "returns the refusal %s when nothing else is carried",
    async (outcome) => {
      const { port } = repository([
        { companiesJson: null, listJson: null, outcome, truncated: null },
      ]);
      expect(await read(port)).toEqual({ outcome });
    },
  );

  it.each([
    ["a list", { listJson }],
    ["companies", { companiesJson: [] }],
    ["a truncated flag", { truncated: false }],
  ])("refuses a refusal that carries %s", async (_name, extra) => {
    const { port } = repository([
      {
        companiesJson: null,
        listJson: null,
        outcome: "role_not_found",
        truncated: null,
        ...extra,
      },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses an unknown outcome, no row, two rows and a row with another key", async () => {
    for (const rows of [
      [{ ...loaded, outcome: "granted" }],
      [],
      [loaded, loaded],
      [{ ...loaded, extra: 1 }],
      [{ outcome: "loaded", listJson, companiesJson: [] }],
      "not rows",
    ]) {
      const { port } = repository(rows);
      await expect(read(port)).rejects.toThrow("database unavailable");
    }
  });

  it("makes no query for a malformed identifier", async () => {
    const { execute, port } = repository([loaded]);
    await expect(
      port.loadAutonomousSourcingTargetList(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingTargetList(
        { ...actor, actorMemberId: "nope" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingTargetList(
        { ...actor, actorAuthUserId: "" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("normalizes identifiers to lowercase before the query", async () => {
    const { execute, port } = repository([loaded]);
    await port.loadAutonomousSourcingTargetList(
      { actorAuthUserId: ids.user.toUpperCase(), actorMemberId: ids.member },
      ids.role.toUpperCase(),
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("throws the adapter error without the cause when the database fails", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListQueryExecutor>()
      .mockRejectedValue(new Error("secret detail"));
    const port = createAutonomousSourcingTargetListRepository(execute, error);
    await expect(read(port)).rejects.toThrow("database unavailable");
    await expect(read(port)).rejects.not.toThrow("secret detail");
  });

  it.each([
    ["an extra key on a company", { ...first, extra: 1 }],
    ["a missing key on a company", { ...first, pinned: undefined }],
    ["an unknown company status", { ...first, status: "paused" }],
    ["an unknown status reason", { ...second, statusReason: "bored" }],
    [
      "a status reason on a company that is not not_found or dropped",
      { ...first, statusReason: "no_match" },
    ],
    [
      "a queued company the provider did not identify",
      { ...first, identified: false },
    ],
    ["an empty domain", { ...first, domain: "" }],
    ["an empty name", { ...first, name: "" }],
    ["a position of zero", { ...first, position: 0 }],
    ["a company id that is not a uuid", { ...first, targetCompanyId: "x" }],
    ["a pinned flag that is not a boolean", { ...first, pinned: "yes" }],
    [
      "an unknown source group",
      { ...first, sources: [{ ...first.sources[0], group: "other" }] },
    ],
    [
      "a source with an extra key",
      { ...first, sources: [{ ...first.sources[0], extra: 1 }] },
    ],
    [
      "a blank reason",
      { ...first, sources: [{ ...first.sources[0], reason: "   " }] },
    ],
    [
      "a reason over 1,000 characters",
      {
        ...first,
        sources: [{ ...first.sources[0], reason: "r".repeat(1001) }],
      },
    ],
    [
      "a source time that is not a timestamp",
      { ...first, sources: [{ ...first.sources[0], lastSeenAt: "soon" }] },
    ],
    [
      "two sources of one group",
      { ...first, sources: [first.sources[0], first.sources[0]] },
    ],
    [
      "sources out of group order",
      { ...first, sources: [first.sources[1], first.sources[0]] },
    ],
    ["sources that are not a list", { ...first, sources: null }],
    [
      "an unknown search status",
      { ...first, lastSearch: { ...searched, status: "sent" } },
    ],
    [
      "a search with an extra key",
      { ...first, lastSearch: { ...searched, extra: 1 } },
    ],
    [
      "a persisted search that was never settled",
      { ...first, lastSearch: { ...searched, settledAt: null } },
    ],
    [
      "a planned search that was settled",
      { ...first, lastSearch: { ...searched, status: "planned" } },
    ],
    [
      "a negative profile count",
      { ...first, lastSearch: { ...searched, profilesFound: -1 } },
    ],
    [
      "a search cycle number of zero",
      { ...first, lastSearch: { ...searched, cycleNumber: 0 } },
    ],
  ])("refuses %s", async (_name, company) => {
    const { port } = repository([{ ...loaded, companiesJson: [company] }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a company list that is not a list", { companiesJson: {} }],
    ["a list that is missing", { listJson: null }],
    ["a list with an extra key", { listJson: { ...listJson, extra: true } }],
    [
      "a switch that is not a boolean",
      { listJson: { ...listJson, enabled: 1 } },
    ],
    [
      "an unknown pause reason",
      { listJson: { ...listJson, pauseReason: "tired" } },
    ],
    [
      "a pause reason on a switched-off Role",
      { listJson: { ...listJson, enabled: false, pauseReason: "queue_full" } },
    ],
    ["a cycle number of zero", { listJson: { ...listJson, cycleNumber: 0 } }],
    [
      "companies without a cycle",
      { listJson: { ...listJson, cycleNumber: null } },
    ],
    [
      "a Role Brain company without a cycle",
      {
        companiesJson: [
          {
            ...second,
            lastSearch: null,
            sources: [
              {
                group: "mentioned",
                lastSeenAt: "2026-11-21T10:00:00+00:00",
                reason: "Aurora Pay",
              },
            ],
          },
        ],
        listJson: { ...listJson, cycleNumber: null },
      },
    ],
    [
      "a search without a cycle",
      {
        companiesJson: [
          {
            ...second,
            lastSearch: searched,
            sources: [
              {
                group: "member",
                lastSeenAt: "2026-11-21T10:00:00+00:00",
                reason: "Aurora Pay",
              },
            ],
          },
        ],
        listJson: { ...listJson, cycleNumber: null },
      },
    ],
    [
      "positions that skip",
      { companiesJson: [first, { ...second, position: 3 }] },
    ],
    ["positions out of order", { companiesJson: [second, first] }],
    [
      "the same company twice",
      { companiesJson: [first, { ...second, targetCompanyId: ids.target }] },
    ],
    ["a truncated list that is not full", { truncated: true }],
    ["a truncated flag that is not a boolean", { truncated: "no" }],
    [
      "more than 200 companies",
      {
        companiesJson: Array.from({ length: 201 }, (_value, index) => ({
          ...second,
          position: index + 1,
          targetCompanyId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        })),
        truncated: true,
      },
    ],
  ])("refuses %s", async (_name, change) => {
    const { port } = repository([{ ...loaded, ...change }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("accepts a full list of 200 companies cut short", async () => {
    const companies = Array.from({ length: 200 }, (_value, index) => ({
      ...second,
      position: index + 1,
      targetCompanyId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    }));
    const { port } = repository([
      { ...loaded, companiesJson: companies, truncated: true },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { truncated: true },
    });
  });

  it("keeps a third company's position after the second", async () => {
    const { port } = repository([
      {
        ...loaded,
        companiesJson: [
          first,
          second,
          { ...second, position: 3, targetCompanyId: ids.thirdTarget },
        ],
      },
    ]);
    const result = await read(port);
    expect(
      result.outcome === "loaded" &&
        result.view.companies.map((company) => company.position),
    ).toEqual([1, 2, 3]);
  });
});

const editIds = {
  correlation: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  key: "99999999-9999-4999-8999-999999999999",
};
const editCommand = {
  ...actor,
  correlationId: editIds.correlation,
  expectedLockVersion: BigInt(3),
  idempotencyKey: editIds.key,
  roleId: ids.role,
  targetCompanyId: ids.target,
};
const pinCommand = { ...editCommand, pinned: true };
const editRow = (change: Record<string, unknown>) => ({
  cancelledSearchCount: 0,
  lockVersion: BigInt(4),
  outcome: "pinned",
  pinned: true,
  removed: false,
  wasReplayed: false,
  ...change,
});
const refusalRow = (outcome: string) => ({
  cancelledSearchCount: null,
  lockVersion: null,
  outcome,
  pinned: null,
  removed: null,
  wasReplayed: false,
});

type Edit = "pin" | "remove" | "restore";
const doors: Record<
  Edit,
  (port: ReturnType<typeof repository>["port"], command: never) => unknown
> = {
  pin: (port, command) => port.setAutonomousSourcingTargetPin(command),
  remove: (port, command) => port.removeAutonomousSourcingTarget(command),
  restore: (port, command) => port.restoreAutonomousSourcingTarget(command),
};
const commandFor = (edit: Edit) => (edit === "pin" ? pinCommand : editCommand);

describe("autonomous sourcing target edits", () => {
  it("pins a company at the lock version the page showed and reads what the door wrote", async () => {
    const { execute, port } = repository([editRow({})]);

    expect(await port.setAutonomousSourcingTargetPin(pinCommand)).toEqual({
      cancelledSearchCount: 0,
      lockVersion: BigInt(4),
      outcome: "pinned",
      pinned: true,
      removed: false,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.set_autonomous_sourcing_target_pin(",
    );
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.target,
      true,
      BigInt(3),
      editIds.key,
      editIds.correlation,
    ]);
  });

  it("unpins a company", async () => {
    const { port } = repository([
      editRow({ outcome: "unpinned", pinned: false }),
    ]);
    expect(
      await port.setAutonomousSourcingTargetPin({
        ...pinCommand,
        pinned: false,
      }),
    ).toMatchObject({ outcome: "unpinned", pinned: false, removed: false });
  });

  it("removes a company and reports the planned searches it settled", async () => {
    const { execute, port } = repository([
      editRow({
        cancelledSearchCount: 1,
        outcome: "removed",
        pinned: false,
        removed: true,
      }),
    ]);

    expect(await port.removeAutonomousSourcingTarget(editCommand)).toEqual({
      cancelledSearchCount: 1,
      lockVersion: BigInt(4),
      outcome: "removed",
      pinned: false,
      removed: true,
      wasReplayed: false,
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.remove_autonomous_sourcing_target(",
    );
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.target,
      BigInt(3),
      editIds.key,
      editIds.correlation,
    ]);
  });

  it("restores a company, not pinned", async () => {
    const { execute, port } = repository([
      editRow({ outcome: "restored", pinned: false, removed: false }),
    ]);
    expect(
      await port.restoreAutonomousSourcingTarget(editCommand),
    ).toMatchObject({ outcome: "restored", pinned: false, removed: false });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "from private.restore_autonomous_sourcing_target(",
    );
  });

  it("lowercases identifiers before the query", async () => {
    const { execute, port } = repository([editRow({})]);
    await port.setAutonomousSourcingTargetPin({
      ...pinCommand,
      actorMemberId: ids.member.toUpperCase(),
      targetCompanyId: ids.target.toUpperCase(),
    });
    expect(execute.mock.calls[0]!.slice(1, 5)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.target,
    ]);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads %s as a refusal that carries no company state",
    async (outcome) => {
      for (const edit of ["pin", "remove", "restore"] as const) {
        const { port } = repository([refusalRow(outcome)]);
        expect(await doors[edit](port, commandFor(edit) as never)).toEqual({
          ...refusalRow(outcome),
        });
      }
    },
  );

  it.each([
    ["state_conflict", { pinned: false, removed: true }],
    ["idempotency_conflict", { pinned: true, removed: false }],
  ])(
    "reads %s with the company as it now is, so the page can say the list changed",
    async (outcome, state) => {
      for (const edit of ["pin", "remove", "restore"] as const) {
        const { port } = repository([
          editRow({ lockVersion: BigInt(9), outcome, ...state }),
        ]);
        expect(
          await doors[edit](port, commandFor(edit) as never),
        ).toMatchObject({ lockVersion: BigInt(9), outcome, ...state });
      }
    },
  );

  it("reads a company that is already in the state asked for as unchanged", async () => {
    expect(
      await repository([
        editRow({ outcome: "unchanged", pinned: true }),
      ]).port.setAutonomousSourcingTargetPin(pinCommand),
    ).toMatchObject({ outcome: "unchanged" });
    expect(
      await repository([
        editRow({ outcome: "unchanged", pinned: false, removed: true }),
      ]).port.removeAutonomousSourcingTarget(editCommand),
    ).toMatchObject({ outcome: "unchanged", removed: true });
    expect(
      await repository([
        editRow({ outcome: "unchanged", pinned: true, removed: false }),
      ]).port.restoreAutonomousSourcingTarget(editCommand),
    ).toMatchObject({ outcome: "unchanged", pinned: true, removed: false });
  });

  it("reads a replay, including the searches the first removal settled", async () => {
    expect(
      await repository([
        editRow({
          cancelledSearchCount: 2,
          outcome: "replayed",
          pinned: false,
          removed: true,
          wasReplayed: true,
        }),
      ]).port.removeAutonomousSourcingTarget(editCommand),
    ).toMatchObject({
      cancelledSearchCount: 2,
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it("reads a pin of a removed company as target_removed", async () => {
    expect(
      await repository([
        editRow({ outcome: "target_removed", pinned: false, removed: true }),
      ]).port.setAutonomousSourcingTargetPin(pinCommand),
    ).toMatchObject({ outcome: "target_removed", removed: true });
  });

  it.each<[string, Edit, Record<string, unknown>]>([
    ["an outcome of no door", "pin", { outcome: "made_up" }],
    ["remove's outcome from the pin door", "pin", { outcome: "removed" }],
    [
      "target_removed from the remove door",
      "remove",
      { outcome: "target_removed", pinned: false, removed: true },
    ],
    [
      "pinned from the restore door",
      "restore",
      { outcome: "pinned", pinned: true },
    ],
    [
      "a pinned company that is also removed",
      "remove",
      { outcome: "state_conflict", pinned: true, removed: true },
    ],
    ["a pin that did not pin", "pin", { pinned: false }],
    ["a pin that left the company removed", "pin", { removed: true }],
    [
      "an unpin that left it pinned",
      "pin",
      { outcome: "unpinned", pinned: true },
    ],
    [
      "a removal that left the company listed",
      "remove",
      { outcome: "removed", pinned: false, removed: false },
    ],
    [
      "a removal that left the company pinned",
      "remove",
      { outcome: "removed", pinned: true, removed: true },
    ],
    [
      "a restore that left it removed",
      "restore",
      { outcome: "restored", pinned: false, removed: true },
    ],
    [
      "a restore that pinned it",
      "restore",
      { outcome: "restored", pinned: true, removed: false },
    ],
    ["settled searches reported by a pin", "pin", { cancelledSearchCount: 1 }],
    [
      "settled searches reported by a restore",
      "restore",
      { cancelledSearchCount: 1, outcome: "restored", pinned: false },
    ],
    [
      "settled searches reported by an unchanged removal",
      "remove",
      {
        cancelledSearchCount: 1,
        outcome: "unchanged",
        pinned: false,
        removed: true,
      },
    ],
    ["a negative count", "remove", { cancelledSearchCount: -1 }],
    ["a count that is not whole", "remove", { cancelledSearchCount: 1.5 }],
    ["a lock version that is not a number", "pin", { lockVersion: "4" }],
    ["a negative lock version", "pin", { lockVersion: BigInt(-1) }],
    ["a missing lock version", "pin", { lockVersion: null }],
    ["a replay flag on a change", "pin", { wasReplayed: true }],
    [
      "a replay without the flag",
      "pin",
      { outcome: "replayed", wasReplayed: false },
    ],
    ["a replay flag that is not a boolean", "pin", { wasReplayed: "no" }],
  ])("refuses %s", async (_name, edit, change) => {
    const { port } = repository([editRow(change)]);
    await expect(doors[edit](port, commandFor(edit) as never)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["a pinned flag on", { pinned: true }],
    ["a removed flag on", { removed: true }],
    ["a lock version", { lockVersion: BigInt(1) }],
    ["a count", { cancelledSearchCount: 0 }],
  ])("refuses a refusal that carries %s", async (_name, extra) => {
    const { port } = repository([{ ...refusalRow("not_found"), ...extra }]);
    await expect(
      port.removeAutonomousSourcingTarget(editCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a missing or extra key, no row, and more than one row", async () => {
    const short: Record<string, unknown> = editRow({});
    delete short.cancelledSearchCount;
    for (const rows of [
      [short],
      [{ ...editRow({}), extra: 1 }],
      [],
      [editRow({}), editRow({})],
      "nothing",
    ]) {
      await expect(
        repository(rows).port.setAutonomousSourcingTargetPin(pinCommand),
      ).rejects.toThrow("database unavailable");
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ["a member that is not a UUID", { actorMemberId: "member" }],
    ["an auth user that is not a UUID", { actorAuthUserId: "user" }],
    ["a Role that is not a UUID", { roleId: "role" }],
    ["a company that is not a UUID", { targetCompanyId: "company" }],
    ["a key that is not a UUID", { idempotencyKey: "key" }],
    ["a correlation id that is not a UUID", { correlationId: "id" }],
    ["a lock version that is not a bigint", { expectedLockVersion: 3 }],
    ["a negative lock version", { expectedLockVersion: BigInt(-1) }],
  ])("sends no query for %s", async (_name, change) => {
    for (const edit of ["pin", "remove", "restore"] as const) {
      const { execute, port } = repository([editRow({})]);
      await expect(
        doors[edit](port, { ...commandFor(edit), ...change } as never),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("sends no query for a pin flag that is not a boolean", async () => {
    const { execute, port } = repository([editRow({})]);
    await expect(
      port.setAutonomousSourcingTargetPin({
        ...pinCommand,
        pinned: "yes" as unknown as boolean,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers an unavailable database with the caller's error, whatever it said", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListQueryExecutor>()
      .mockRejectedValue(new Error("password=secret host=db.internal"));
    const port = createAutonomousSourcingTargetListRepository(execute, error);
    await expect(
      port.removeAutonomousSourcingTarget(editCommand),
    ).rejects.toThrow("database unavailable");
  });
});

const addIds = {
  existing: "12121212-1212-4212-8212-121212121212",
  job: "34343434-3434-4434-8434-343434343434",
  outbox: "56565656-5656-4656-8656-565656565656",
  target: "78787878-7878-4878-8878-787878787878",
};
const addCommand = {
  ...actor,
  correlationId: editIds.correlation,
  domain: "stripe.example.test",
  idempotencyKey: editIds.key,
  name: "Stripe",
  roleId: ids.role,
};
const addRow = (change: Record<string, unknown>) => ({
  existingTargetCompanyId: null,
  jobRunId: addIds.job,
  outboxEventId: addIds.outbox,
  outcome: "requested",
  targetCompanyId: addIds.target,
  wasReplayed: false,
  ...change,
});
const bareRow = (outcome: string, change: Record<string, unknown> = {}) => ({
  existingTargetCompanyId: null,
  jobRunId: null,
  outboxEventId: null,
  outcome,
  targetCompanyId: null,
  wasReplayed: false,
  ...change,
});

describe("autonomous sourcing add company", () => {
  it("adds a company by name and website and reads the company, its job and its event", async () => {
    const { execute, port } = repository([addRow({})]);
    expect(await port.addAutonomousSourcingTargetCompany(addCommand)).toEqual({
      existingTargetCompanyId: null,
      jobRunId: addIds.job,
      outboxEventId: addIds.outbox,
      outcome: "requested",
      targetCompanyId: addIds.target,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.add_autonomous_sourcing_target_company(",
    );
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      "Stripe",
      "stripe.example.test",
      editIds.key,
      editIds.correlation,
    ]);
  });

  it("sends no website as null and lowercases identifiers", async () => {
    const { execute, port } = repository([addRow({})]);
    await port.addAutonomousSourcingTargetCompany({
      ...addCommand,
      actorMemberId: ids.member.toUpperCase(),
      domain: null,
      roleId: ids.role.toUpperCase(),
    });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values[0]).toBe(ids.member);
    expect(values[2]).toBe(ids.role);
    expect(values[4]).toBeNull();
  });

  it("reads a replay with the first attempt's company", async () => {
    const { port } = repository([
      addRow({ outcome: "replayed", wasReplayed: true }),
    ]);
    expect(
      await port.addAutonomousSourcingTargetCompany(addCommand),
    ).toMatchObject({
      outcome: "replayed",
      targetCompanyId: addIds.target,
      wasReplayed: true,
    });
  });

  it.each(["already_listed", "target_removed"])(
    "reads %s with the listed company it found",
    async (outcome) => {
      const { port } = repository([
        bareRow(outcome, { existingTargetCompanyId: addIds.existing }),
      ]);
      expect(await port.addAutonomousSourcingTargetCompany(addCommand)).toEqual(
        {
          existingTargetCompanyId: addIds.existing,
          jobRunId: null,
          outboxEventId: null,
          outcome,
          targetCompanyId: null,
          wasReplayed: false,
        },
      );
    },
  );

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "role_inactive",
    "company_excluded",
    "monthly_cap_reached",
    "idempotency_conflict",
  ])("reads %s as a refusal that carries nothing", async (outcome) => {
    const { port } = repository([bareRow(outcome)]);
    expect(
      await port.addAutonomousSourcingTargetCompany(addCommand),
    ).toMatchObject({
      existingTargetCompanyId: null,
      jobRunId: null,
      outboxEventId: null,
      outcome,
      targetCompanyId: null,
    });
  });

  it.each([
    ["an unknown outcome", addRow({ outcome: "made_up" })],
    ["a requested company with no job", addRow({ jobRunId: null })],
    ["a requested company with no event", addRow({ outboxEventId: null })],
    ["a requested company with no company", addRow({ targetCompanyId: null })],
    [
      "a requested company that also names a listed one",
      addRow({ existingTargetCompanyId: addIds.existing }),
    ],
    ["a requested company marked as replayed", addRow({ wasReplayed: true })],
    ["a replay not marked as replayed", addRow({ outcome: "replayed" })],
    [
      "a refusal that carries a company",
      bareRow("role_inactive", { targetCompanyId: addIds.target }),
    ],
    [
      "a refusal that carries a job",
      bareRow("role_inactive", { jobRunId: addIds.job }),
    ],
    [
      "a refusal that carries an event",
      bareRow("role_inactive", { outboxEventId: addIds.outbox }),
    ],
    [
      "a refusal that names a listed company",
      bareRow("monthly_cap_reached", {
        existingTargetCompanyId: addIds.existing,
      }),
    ],
    ["an already listed refusal that names none", bareRow("already_listed")],
    ["a removed refusal that names none", bareRow("target_removed")],
    ["a company that is not an identifier", addRow({ targetCompanyId: "x" })],
    ["a row with an extra key", { ...addRow({}), extra: 1 }],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(
      port.addAutonomousSourcingTargetCompany(addCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses no row and more than one row", async () => {
    await expect(
      repository([]).port.addAutonomousSourcingTargetCompany(addCommand),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        addRow({}),
        addRow({}),
      ]).port.addAutonomousSourcingTargetCompany(addCommand),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a malformed member", { actorMemberId: "x" }],
    ["a malformed user", { actorAuthUserId: "x" }],
    ["a malformed Role", { roleId: "x" }],
    ["a malformed key", { idempotencyKey: "x" }],
    ["a malformed correlation", { correlationId: "x" }],
    ["a blank name", { name: "   " }],
    ["a name over 1,000 characters", { name: "a".repeat(1_001) }],
    ["a blank website", { domain: "" }],
    ["a website over 253 characters", { domain: "a".repeat(254) }],
  ])("sends no query for %s", async (_name, change) => {
    const { execute, port } = repository([addRow({})]);
    await expect(
      port.addAutonomousSourcingTargetCompany({ ...addCommand, ...change }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("counts a company name and a website in code points, as the database does", async () => {
    const astral = (count: number) => "\u{1F600}".repeat(count);
    const accepted = repository([addRow({})]);
    await accepted.port.addAutonomousSourcingTargetCompany({
      ...addCommand,
      domain: astral(253),
      name: astral(1_000),
    });
    expect(accepted.execute).toHaveBeenCalledTimes(1);
    for (const change of [{ name: astral(1_001) }, { domain: astral(254) }]) {
      const refused = repository([addRow({})]);
      await expect(
        refused.port.addAutonomousSourcingTargetCompany({
          ...addCommand,
          ...change,
        }),
      ).rejects.toThrow("database unavailable");
      expect(refused.execute).not.toHaveBeenCalled();
    }
  });

  it("answers an unavailable database with the caller's error, whatever it said", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListQueryExecutor>()
      .mockRejectedValue(
        new Error("password authentication failed for synthetic"),
      );
    const port = createAutonomousSourcingTargetListRepository(execute, error);
    await expect(
      port.addAutonomousSourcingTargetCompany(addCommand),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing target list build", () => {
  const counts = {
    added: 2,
    confirmed: 3,
    exclusionsAdded: 1,
    exclusionsSkipped: 2,
    merged: 1,
    notChecked: 1,
    notConfirmed: 2,
    recommended: 7,
    uncertain: 1,
  };
  const build = (change: Record<string, unknown> = {}) => ({
    aiCostMicroUsd: 190_000,
    buildId: "99999999-9999-4999-8999-999999999999",
    completedAt: "2026-11-21T10:05:00.123456+00:00",
    counts,
    cycleStartOutcome: "opened",
    errorCode: null,
    exaCostMicroUsd: 28_000,
    requestedAt: "2026-11-21T10:00:00+00:00",
    status: "completed",
    triggerKind: "switch_on",
    ...change,
  });
  const loaded = (
    buildJson: unknown,
    refreshJson: unknown = { allowed: true, blocker: null },
  ) => [{ buildJson, outcome: "loaded", refreshJson }];

  it("reads the latest build and whether Refresh is allowed", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListQueryExecutor>()
      .mockResolvedValue(loaded(build()));
    const port = createAutonomousSourcingTargetListRepository(execute, error);
    expect(
      await port.loadAutonomousSourcingTargetListBuild(
        actor,
        ids.role.toUpperCase(),
      ),
    ).toEqual({
      build: {
        aiCostMicroUsd: 190_000,
        buildId: "99999999-9999-4999-8999-999999999999",
        completedAt: new Date("2026-11-21T10:05:00.123456+00:00"),
        counts,
        cycleStartOutcome: "opened",
        errorCode: null,
        exaCostMicroUsd: 28_000,
        requestedAt: new Date("2026-11-21T10:00:00+00:00"),
        status: "completed",
        triggerKind: "switch_on",
      },
      outcome: "loaded",
      refresh: { allowed: true, blocker: null },
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.load_autonomous_sourcing_target_list_build_v2(",
    );
    expect(values).toEqual([ids.member, ids.user, ids.role]);
  });

  it("reads a running build, a failed one, and a Role with no build", async () => {
    const read = async (rows: unknown) =>
      createAutonomousSourcingTargetListRepository(
        vi
          .fn<AutonomousSourcingTargetListQueryExecutor>()
          .mockResolvedValue(rows),
        error,
      ).loadAutonomousSourcingTargetListBuild(actor, ids.role);
    expect(
      await read(
        loaded(
          build({
            completedAt: null,
            cycleStartOutcome: null,
            status: "researching",
          }),
        ),
      ),
    ).toMatchObject({ build: { completedAt: null, status: "researching" } });
    expect(
      await read(
        loaded(
          build({
            cycleStartOutcome: "no_target_companies",
            errorCode: "prompt_unavailable",
            status: "failed",
          }),
        ),
      ),
    ).toMatchObject({
      build: {
        cycleStartOutcome: "no_target_companies",
        errorCode: "prompt_unavailable",
      },
    });
    expect(
      await read(loaded(null, { allowed: false, blocker: "role_inactive" })),
    ).toEqual({
      build: null,
      outcome: "loaded",
      refresh: { allowed: false, blocker: "role_inactive" },
    });
  });

  it("reads the two refusals, and refuses what the door does not write", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const execute = vi
        .fn<AutonomousSourcingTargetListQueryExecutor>()
        .mockResolvedValue([{ buildJson: null, outcome, refreshJson: null }]);
      expect(
        await createAutonomousSourcingTargetListRepository(
          execute,
          error,
        ).loadAutonomousSourcingTargetListBuild(actor, ids.role),
      ).toEqual({ outcome });
    }
    for (const rows of [
      [{ buildJson: build(), outcome: "actor_forbidden", refreshJson: null }],
      [{ buildJson: null, outcome: "elsewhere", refreshJson: null }],
      loaded({ ...build(), extra: 1 }),
      loaded(build({ status: "elsewhere" })),
      loaded(build({ errorCode: "elsewhere", status: "failed" })),
      loaded(build({ errorCode: "output_invalid" })),
      loaded(build({ completedAt: null })),
      loaded(
        build({
          cycleStartOutcome: "opened",
          completedAt: null,
          status: "queued",
        }),
      ),
      loaded(build({ counts: { ...counts, added: -1 } })),
      loaded(build({ counts: { ...counts, extra: 1 } })),
      loaded(build({ aiCostMicroUsd: 1.5 })),
      loaded(build({ requestedAt: "not a time" })),
      loaded(build(), { allowed: true, blocker: "role_inactive" }),
      loaded(build(), { allowed: false, blocker: null }),
      loaded(build(), { allowed: false, blocker: "elsewhere" }),
    ]) {
      const execute = vi
        .fn<AutonomousSourcingTargetListQueryExecutor>()
        .mockResolvedValue(rows);
      await expect(
        createAutonomousSourcingTargetListRepository(
          execute,
          error,
        ).loadAutonomousSourcingTargetListBuild(actor, ids.role),
      ).rejects.toThrow("database unavailable");
    }
  });

  const command = {
    ...actor,
    correlationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    idempotencyKey: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    roleId: ids.role,
  };
  const requestRow = (change: Record<string, unknown> = {}) => [
    {
      buildId: "99999999-9999-4999-8999-999999999999",
      outboxEventId: "12121212-1212-4121-8121-121212121212",
      outcome: "requested",
      wasReplayed: false,
      ...change,
    },
  ];

  it("asks for a build with the normalized ids", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListQueryExecutor>()
      .mockResolvedValue(requestRow());
    const port = createAutonomousSourcingTargetListRepository(execute, error);
    expect(
      await port.requestAutonomousSourcingTargetListBuild({
        ...command,
        roleId: ids.role.toUpperCase(),
      }),
    ).toEqual({
      buildId: "99999999-9999-4999-8999-999999999999",
      outboxEventId: "12121212-1212-4121-8121-121212121212",
      outcome: "requested",
      wasReplayed: false,
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.request_autonomous_sourcing_target_list_build(",
    );
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      command.idempotencyKey,
      command.correlationId,
    ]);
  });

  it("reads the running build, a replay and every refusal", async () => {
    const read = async (rows: unknown) =>
      createAutonomousSourcingTargetListRepository(
        vi
          .fn<AutonomousSourcingTargetListQueryExecutor>()
          .mockResolvedValue(rows),
        error,
      ).requestAutonomousSourcingTargetListBuild(command);
    expect(await read(requestRow({ outcome: "running" }))).toMatchObject({
      outcome: "running",
      wasReplayed: false,
    });
    expect(
      await read(requestRow({ outcome: "replayed", wasReplayed: true })),
    ).toMatchObject({ outcome: "replayed", wasReplayed: true });
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "idempotency_conflict",
      "not_enabled",
      "paused",
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "monthly_cap_reached",
    ] as const) {
      expect(
        await read(requestRow({ buildId: null, outboxEventId: null, outcome })),
      ).toEqual({
        buildId: null,
        outboxEventId: null,
        outcome,
        wasReplayed: false,
      });
    }
  });

  it("refuses a half-filled answer, an unknown outcome and a replay flag that disagrees", async () => {
    for (const rows of [
      requestRow({ outcome: "elsewhere" }),
      requestRow({ buildId: null }),
      requestRow({ outboxEventId: null }),
      requestRow({ outcome: "role_inactive" }),
      requestRow({ outcome: "replayed" }),
      requestRow({ wasReplayed: true }),
      [{ ...requestRow()[0], extra: 1 }],
    ]) {
      await expect(
        createAutonomousSourcingTargetListRepository(
          vi
            .fn<AutonomousSourcingTargetListQueryExecutor>()
            .mockResolvedValue(rows),
          error,
        ).requestAutonomousSourcingTargetListBuild(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for a malformed id", async () => {
    for (const change of [
      { roleId: "nope" },
      { idempotencyKey: "nope" },
      { correlationId: "nope" },
      { actorMemberId: "nope" },
    ]) {
      const execute = vi.fn<AutonomousSourcingTargetListQueryExecutor>();
      await expect(
        createAutonomousSourcingTargetListRepository(
          execute,
          error,
        ).requestAutonomousSourcingTargetListBuild({ ...command, ...change }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
    const execute = vi.fn<AutonomousSourcingTargetListQueryExecutor>();
    await expect(
      createAutonomousSourcingTargetListRepository(
        execute,
        error,
      ).loadAutonomousSourcingTargetListBuild(actor, "nope"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps the read and the request to the web runtime", async () => {
    const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingTargetListBuild(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.requestAutonomousSourcingTargetListBuild(command),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.requestAutonomousSourcingTargetListBuild(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadAutonomousSourcingTargetListBuild(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});

describe("autonomous sourcing target list runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";

  it("keeps the read to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingTargetList(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("is unavailable on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingTargetList(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the three edits to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.setAutonomousSourcingTargetPin(pinCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.removeAutonomousSourcingTarget(editCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.restoreAutonomousSourcingTarget(editCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps adding a company to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.addAutonomousSourcingTargetCompany(addCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.addAutonomousSourcingTargetCompany(addCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the three edits on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.setAutonomousSourcingTargetPin(pinCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.removeAutonomousSourcingTarget(editCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.restoreAutonomousSourcingTarget(editCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
