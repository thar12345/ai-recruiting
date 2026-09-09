import { beforeEach, describe, expect, it, vi } from "vitest";
import { prepareHeyReachExportRequest } from "@provena/application";
const db = vi.hoisted(() => ({
  query: vi.fn(),
  transactionQuery: vi.fn(),
  transactionExecute: vi.fn(),
  transaction: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
  PrismaClient: class {
    readonly $queryRaw = db.query;
    readonly $transaction = db.transaction;
    readonly $disconnect = db.disconnect;
  },
}));
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pair = { actorMemberId: id(1), actorAuthUserId: id(2) };
const roleId = id(3),
  companyId = id(4);
const request = {
  roleId,
  scope: { kind: "campaign" } as const,
  idempotencyKey: id(5),
};
const connection =
  "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres?sslmode=disable";
async function inputs() {
  const prepared = await prepareHeyReachExportRequest(request);
  if (!prepared.ok) throw new Error("synthetic request");
  const query = { actor: pair, ...prepared.value };
  const commit = {
    ...query,
    companyId,
    correlationId: id(6),
    artifact: {
      artifactId: id(7),
      objectPath: `${companyId}/${roleId}/${id(7)}/heyreach-v1.csv`,
      sha256: "a".repeat(64),
      sizeBytes: 100,
    },
    members: [
      {
        membershipId: id(8),
        linkedinUrlSnapshot: "https://www.linkedin.com/in/synthetic",
      },
    ],
  };
  return { query, commit };
}
describe("M6 database handle export composition", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.disconnect.mockResolvedValue(undefined);
    db.transaction.mockImplementation(
      async (
        read: (tx: {
          $queryRaw: typeof db.transactionQuery;
          $executeRaw: typeof db.transactionExecute;
        }) => Promise<unknown>,
      ) =>
        read({
          $queryRaw: db.transactionQuery,
          $executeRaw: db.transactionExecute,
        }),
    );
  });
  it("exposes all five web-only protected calls through their actual repository", async () => {
    const database = createDatabase(connection, { runtime: "web" });
    const { query, commit } = await inputs();
    db.query
      .mockResolvedValueOnce([{ outcome: "not_created", receipt: null }])
      .mockResolvedValueOnce([{ outcome: "role_not_found", snapshot: null }])
      .mockResolvedValueOnce([{ outcome: "stale_selection", receipt: null }])
      .mockResolvedValueOnce([{ outcome: "not_found", descriptor: null }])
      .mockResolvedValueOnce([{ outcome: "loaded", row: null }]);
    expect(await database.loadExportReplay(query)).toEqual({
      outcome: "not_created",
    });
    expect(await database.loadExportCandidates(query)).toEqual({
      outcome: "role_not_found",
    });
    expect(await database.commitExport(commit)).toEqual({
      outcome: "stale_selection",
    });
    expect(
      await database.loadCommittedExport({
        actor: pair,
        roleId,
        exportId: id(9),
      }),
    ).toEqual({ outcome: "not_found" });
    expect(await database.loadExportHistory({ ...pair, roleId })).toEqual({
      kind: "available",
      value: [],
    });
    expect(
      db.query.mock.calls.map((call) => call[0].join("?")).join("\n"),
    ).toContain("private.create_heyreach_export(");
    expect(db.transaction).not.toHaveBeenCalled();
    await database.close();
  });
  it.each(["worker", "worker-readiness"] as const)(
    "refuses every export call on %s before query",
    async (runtime) => {
      const database = createDatabase(connection, { runtime });
      const { query, commit } = await inputs();
      for (const call of [
        () => database.loadExportReplay(query),
        () => database.loadExportCandidates(query),
        () => database.commitExport(commit),
        () =>
          database.loadCommittedExport({
            actor: pair,
            roleId,
            exportId: id(9),
          }),
        () => database.loadExportHistory({ ...pair, roleId }),
      ])
        await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(db.query).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
    },
  );
  it("refuses all export calls after close", async () => {
    const database = createDatabase(connection, { runtime: "web" });
    const { query, commit } = await inputs();
    await database.close();
    for (const call of [
      () => database.loadExportReplay(query),
      () => database.loadExportCandidates(query),
      () => database.commitExport(commit),
      () =>
        database.loadCommittedExport({ actor: pair, roleId, exportId: id(9) }),
      () => database.loadExportHistory({ ...pair, roleId }),
    ])
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(db.query).not.toHaveBeenCalled();
  });
  it("installs export history inside the same read-only repeatable-read Members handle", async () => {
    const database = createDatabase(connection, { runtime: "web" });
    db.transactionQuery.mockImplementation(
      async (sql: TemplateStringsArray) => {
        const text = sql.join("?");
        if (text.includes("load_campaign_members("))
          return [
            {
              outcome: "loaded",
              row: null,
              summary: {
                companyId,
                roleId,
                campaignId: id(10),
                campaignStatus: "draft",
                roleArchived: false,
                statusCounts: {
                  pending_enrichment: 0,
                  email_eligible: 0,
                  linkedin_only: 0,
                  blocked: 0,
                  enrolled: 0,
                  completed: 0,
                },
                unexportedLinkedinOnlyCount: 0,
                totalMembers: 0,
                offset: 0,
                limit: 50,
                pageCount: 0,
                members: [],
              },
            },
          ];
        if (text.includes("load_campaign_publication_batches("))
          return [{ outcome: "loaded", row: null }];
        if (text.includes("load_heyreach_exports("))
          return [{ outcome: "loaded", row: null }];
        return [];
      },
    );
    const result = await database.loadCampaignMembersSnapshot({
      ...pair,
      roleId,
      offset: 0,
      limit: 50,
    });
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("snapshot unavailable");
    expect(result.snapshot.exports).toEqual({ kind: "available", value: [] });
    expect(db.query).not.toHaveBeenCalled();
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(typeof db.transaction.mock.calls[0]?.[0]).toBe("function");
    expect(db.transaction.mock.calls[0]?.[1]).toEqual({
      isolationLevel: "RepeatableRead",
    });
    expect(db.transactionExecute.mock.calls[0]?.[0].join("?")).toBe(
      "set transaction read only",
    );
    const exportCall = db.transactionQuery.mock.calls.find((call) =>
      call[0].join("?").includes("load_heyreach_exports("),
    );
    expect(exportCall?.slice(1)).toEqual([
      pair.actorMemberId,
      pair.actorAuthUserId,
      roleId,
    ]);
  });
});
