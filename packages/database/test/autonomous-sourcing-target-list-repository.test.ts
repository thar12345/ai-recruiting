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
const first = {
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
  status: "queued",
  statusReason: null,
  targetCompanyId: ids.target,
};
const second = {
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
  status: "not_found",
  statusReason: "no_match",
  targetCompanyId: ids.secondTarget,
};
const listJson = { cycleNumber: 2, enabled: true, pauseReason: null };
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
        cycleNumber: 2,
        enabled: true,
        pauseReason: null,
        truncated: false,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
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
        listJson: { cycleNumber: null, enabled: false, pauseReason: null },
      },
    ]);
    expect(await read(empty.port)).toEqual({
      outcome: "loaded",
      view: {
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
      { ...first, sources: [{ ...first.sources[0], group: "member" }] },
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
});
