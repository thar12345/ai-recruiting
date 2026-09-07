import { createHeyReachExportRepository } from "../src/heyreach-export-repository.ts";
import { describe, expect, it, vi } from "vitest";
import type {
  CampaignMemberEnrichmentFacetRead,
  CampaignMemberSendingFacetRead,
} from "@provena/application";
import type {
  CampaignMembersOptionalReaderFactories,
  CampaignMembersReadTransaction,
} from "../src/campaign-members-repository.ts";
import { createCampaignMembersRepository } from "../src/campaign-members-repository.ts";
import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  offset: 0,
  limit: 1,
};
const counts = {
  pending_enrichment: 1,
  email_eligible: 0,
  linkedin_only: 0,
  blocked: 1,
  enrolled: 0,
  completed: 1,
};
const members = [
  { membershipId: id(10), status: "pending_enrichment", blockedReason: null },
  { membershipId: id(11), status: "blocked", blockedReason: "email_bounced" },
  { membershipId: id(12), status: "completed", blockedReason: null },
];
const summary = {
  companyId: id(4),
  roleId: id(3),
  campaignId: id(5),
  campaignStatus: "launched",
  roleArchived: false,
  statusCounts: counts,
  totalMembers: 3,
  offset: 0,
  limit: 1,
  pageCount: 3,
  members,
};
const row = {
  ...members[0],
  candidacyId: id(20),
  personId: id(30),
  fullName: "Synthetic Person",
  currentTitle: null,
  currentCompanyName: null,
  publishedAt: "2026-09-06T12:00:00Z",
  enrichmentCompletedAt: null,
  linkedinOnlyAt: null,
  batchId: id(40),
  batchConfirmedAt: "2026-09-06T12:00:00Z",
  exportedAt: null,
  otherRoleTitle: null,
};
const base = [
  { outcome: "loaded", row: null, summary },
  { outcome: "loaded", row, summary: null },
];

describe("optional member-associated original export", () => {
  it.each([
    undefined,
    null,
    "not-an-id",
    {},
    id(1).toUpperCase().replace("000000000001", "00000000000F"),
  ])(
    "keeps factual Members/timestamps when optional identity is absent or malformed: %j",
    async (exportId) => {
      const timestamp = "2026-09-07T12:00:00Z";
      const { port } = setup([
        base[0],
        {
          ...base[1],
          row: {
            ...row,
            exportedAt: timestamp,
            ...(exportId === undefined ? {} : { exportId }),
          },
        },
      ]);
      const result = await port.loadCampaignMembersSnapshot(query);
      expect(result.outcome).toBe("loaded");
      if (result.outcome !== "loaded")
        throw new Error("Expected stored Members");
      expect(result.snapshot.base.rows[0]).toMatchObject({
        exportedAt: new Date(timestamp),
        exportId: null,
      });
    },
  );
  it("requires a paired timestamp and retains two members' exact distinct file IDs", async () => {
    const timestamp = "2026-09-07T12:00:00Z";
    const { port } = setup([
      { ...base[0], summary: { ...summary, limit: 3, pageCount: 1 } },
      ...members.map((member, index) => ({
        outcome: "loaded",
        summary: null,
        row: {
          ...row,
          ...member,
          candidacyId: id(20 + index),
          personId: id(30 + index),
          exportedAt: index < 2 ? timestamp : null,
          exportId: id(80 + index),
        },
      })),
    ]);
    const result = await port.loadCampaignMembersSnapshot({
      ...query,
      limit: 3,
    });
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("Expected stored Members");
    expect(result.snapshot.base.rows.map((member) => member.exportId)).toEqual([
      id(80),
      id(81),
      null,
    ]);
  });
});

describe("optional same-snapshot export counts", () => {
  it.each([
    undefined,
    null,
    { campaign: { awaitingCount: -1, exportableCount: 0 }, batches: [] },
  ])(
    "preserves Members and optional readers when export operands are absent or malformed: %j",
    async (exportSummary) => {
      const value = [
        {
          ...base[0],
          summary: {
            ...summary,
            ...(exportSummary === undefined ? {} : { exportSummary }),
          },
        },
        base[1],
      ];
      const { port } = setup(value);
      const result = await port.loadCampaignMembersSnapshot(query);
      expect(result.outcome).toBe("loaded");
      if (result.outcome !== "loaded")
        throw new Error("Expected stored Members");
      expect(result.snapshot.base.summary.totalMembers).toBe(3);
      expect(result.snapshot.base.summary.exportSummary).toEqual({
        kind: "unavailable",
      });
      expect(result.snapshot.batches.kind).toBe("available");
      expect(result.snapshot.base.rows).toHaveLength(1);
    },
  );
  it.each([0, 100, 150])(
    "retains full export counts across a 123-member campaign at offset %s",
    async (offset) => {
      const allMembers = Array.from({ length: 123 }, (_, n) => ({
        membershipId: id(1000 + n),
        status: "linkedin_only",
        blockedReason: null,
      }));
      const exportSummary = {
        campaign: { awaitingCount: 122, exportableCount: 120 },
        batches: [
          { batchId: id(40), awaitingCount: 122, exportableCount: 120 },
        ],
      };
      const value = [
        {
          outcome: "loaded",
          row: null,
          summary: {
            ...summary,
            roleArchived: true,
            offset,
            limit: 50,
            pageCount: 3,
            totalMembers: 123,
            members: allMembers,
            statusCounts: {
              pending_enrichment: 0,
              email_eligible: 0,
              linkedin_only: 123,
              blocked: 0,
              enrolled: 0,
              completed: 0,
            },
            exportSummary,
          },
        },
        ...allMembers.slice(offset, offset + 50).map((member, n) => ({
          outcome: "loaded",
          summary: null,
          row: {
            ...row,
            ...member,
            candidacyId: id(2000 + offset + n),
            personId: id(3000 + offset + n),
          },
        })),
      ];
      const { port, calls, transaction } = setup(value);
      const result = await port.loadCampaignMembersSnapshot({
        ...query,
        offset,
        limit: 50,
      });
      expect(result.outcome).toBe("loaded");
      if (result.outcome !== "loaded")
        throw new Error("Expected stored Members");
      expect(result.snapshot.base.summary.exportSummary).toEqual({
        kind: "available",
        value: exportSummary,
      });
      expect(result.snapshot.base.roleArchived).toBe(true);
      expect(result.snapshot.base.rows).toHaveLength(
        Math.min(50, Math.max(0, 123 - offset)),
      );
      expect(transaction).toHaveBeenCalledOnce();
      expect(
        calls.some((call) => call.includes("load_heyreach_export_candidates")),
      ).toBe(false);
    },
  );
});
function setup(
  baseValue: unknown = base,
  factories: CampaignMembersOptionalReaderFactories = {},
) {
  const calls: string[] = [];
  let poisoned = false;
  const execute: CampaignPublicationQueryExecutor = vi.fn(async (sql) => {
    const statement = sql.join("?").trim();
    calls.push(statement);
    if (statement.startsWith("rollback to")) {
      poisoned = false;
      return [];
    }
    if (poisoned) throw new Error("aborted transaction");
    if (statement.startsWith("savepoint") || statement.startsWith("release"))
      return [];
    if (statement.includes("load_campaign_members(")) return baseValue;
    if (statement.includes("load_campaign_publication_batches("))
      return [{ outcome: "loaded", row: null }];
    if (statement.includes("load_heyreach_exports("))
      return [{ outcome: "loaded", row: null }];
    if (statement === "fail facet") {
      poisoned = true;
      throw new Error("missing optional function");
    }
    if (statement === "later facet") return [];
    throw new Error("unexpected SQL");
  });
  const transaction = vi.fn(
    async <T>(
      read: (execute: CampaignPublicationQueryExecutor) => Promise<T>,
    ) => read(execute),
  );
  return {
    port: createCampaignMembersRepository(transaction, factories),
    transaction,
    execute,
    calls,
  };
}
describe("one-handle publication snapshot", () => {
  it.each(["40001", "40P01"])(
    "restarts the whole snapshot on a proven optional-read rollback %s",
    async (originalCode) => {
      const first = setup();
      const second = setup([
        base[0],
        {
          outcome: "loaded",
          summary: null,
          row: { ...row, fullName: "Second complete snapshot" },
        },
      ]);
      let attempts = 0;
      const handles: CampaignPublicationQueryExecutor[] = [];
      const transaction: CampaignMembersReadTransaction = async (read) =>
        read(attempts++ === 0 ? first.execute : second.execute);
      const port = createCampaignMembersRepository(transaction, {
        enrichment: (execute) => ({
          loadEnrichmentMemberFacets: async () => {
            handles.push(execute);
            if (handles.length === 1)
              throw {
                code: "P2010",
                meta: { driverAdapterError: { cause: { originalCode } } },
              };
            return {
              kind: "available",
              value: {
                members: [],
                summary: { failedCount: 0, stillFindingCount: 1 },
              },
            };
          },
        }),
      });
      expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { rows: [{ fullName: "Second complete snapshot" }] },
          enrichment: { kind: "available" },
        },
      });
      expect(attempts).toBe(2);
      expect(handles).toEqual([first.execute, second.execute]);
      expect(first.calls).toContain("rollback to savepoint publication_read");
      expect(
        first.calls.some((sql) => sql.includes("load_campaign_members(")),
      ).toBe(true);
      expect(
        second.calls.some((sql) => sql.includes("load_campaign_members(")),
      ).toBe(true);
    },
  );
  it("returns whole-read unavailable after three explicit rollback attempts", async () => {
    const fixture = setup();
    const transaction = vi.fn(fixture.transaction);
    const port = createCampaignMembersRepository(transaction, {
      sending: () => ({
        loadMemberSendingFacets: async () => {
          throw { code: "40P01" };
        },
      }),
    });
    expect(await port.loadCampaignMembersSnapshot(query)).toEqual({
      outcome: "unavailable",
    });
    expect(transaction).toHaveBeenCalledTimes(3);
  });
  const enrichmentFacet = () => ({
    generation: 7,
    members: [
      {
        membershipId: id(10),
        baseStatus: "pending_enrichment" as const,
        attemptCount: 2,
        summary: {
          baseStatus: "pending_enrichment" as const,
          bucket: "failed" as const,
        },
      },
    ],
    summary: { failedCount: 1, stillFindingCount: 0, currentGeneration: 7 },
  });
  const sendingFacet = () => ({
    authorizationGeneration: 4,
    members: [
      {
        membershipId: id(12),
        baseStatus: "completed" as const,
        replyId: id(90),
        summary: {
          baseStatus: "completed" as const,
          bucket: "replied" as const,
        },
      },
    ],
    summary: { unmatchedReplyCount: null, providerStatus: "unknown" },
  });
  it.each([
    { summary: null },
    { summary: { failedCount: -1, stillFindingCount: 999 } },
    { summary: { failedCount: 0, stillFindingCount: 1 } },
    { summary: { failedCount: 1 } },
    {
      members: [
        {
          membershipId: id(10),
          baseStatus: "pending_enrichment",
          summary: { baseStatus: "pending_enrichment", bucket: "replied" },
        },
      ],
    },
  ])(
    "isolates malformed Enrichment minimum contracts and retains later rich Sending fields: %j",
    async (delta) => {
      const invalid: CampaignMemberEnrichmentFacetRead = enrichmentFacet();
      Object.assign(invalid, delta);
      const later = sendingFacet();
      const { port, calls } = setup(base, {
        enrichment: () => ({
          loadEnrichmentMemberFacets: async () => ({
            kind: "available",
            value: invalid,
          }),
        }),
        sending: () => ({
          loadMemberSendingFacets: async () => ({
            kind: "available",
            value: later,
          }),
        }),
      });
      const result = await port.loadCampaignMembersSnapshot(query);
      expect(result).toMatchObject({
        outcome: "loaded",
        snapshot: {
          enrichment: { kind: "unavailable" },
          sending: { kind: "available", value: later },
          buckets: { still_finding: 1, failed: 0, replied: 1 },
        },
      });
      expect(calls).toContain("rollback to savepoint publication_read");
    },
  );
  it.each([
    { summary: null },
    { summary: { unmatchedReplyCount: -1 } },
    { summary: { unmatchedReplyCount: Number.MAX_SAFE_INTEGER + 1 } },
    { summary: {} },
    {
      members: [
        {
          membershipId: id(12),
          baseStatus: "completed",
          summary: { baseStatus: "completed", bucket: "queued" },
        },
      ],
    },
  ])(
    "isolates malformed Sending minimum contracts and preserves earlier rich Enrichment fields: %j",
    async (delta) => {
      const invalid: CampaignMemberSendingFacetRead = sendingFacet();
      Object.assign(invalid, delta);
      const earlier = enrichmentFacet();
      const { port } = setup(base, {
        enrichment: () => ({
          loadEnrichmentMemberFacets: async () => ({
            kind: "available",
            value: earlier,
          }),
        }),
        sending: () => ({
          loadMemberSendingFacets: async () => ({
            kind: "available",
            value: invalid,
          }),
        }),
      });
      expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          enrichment: { kind: "available", value: earlier },
          sending: { kind: "unavailable" },
          buckets: { still_finding: 0, failed: 1, status_unavailable: 1 },
        },
      });
    },
  );
  it("counts all three members independently of its one visible row", async () => {
    const { port, transaction } = setup();
    const result = await port.loadCampaignMembersSnapshot(query);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "loaded",
      snapshot: {
        base: {
          rows: [{ membershipId: id(10) }],
          summary: { totalMembers: 3, pageCount: 3 },
        },
        buckets: { still_finding: 1, bounced: 1, status_unavailable: 1 },
        enrichment: { kind: "unavailable" },
        sending: { kind: "unavailable" },
      },
    });
  });
  it("keeps full summary at an empty out-of-range archived page", async () => {
    const { port } = setup([
      {
        outcome: "loaded",
        row: null,
        summary: { ...summary, offset: 50, roleArchived: true },
      },
    ]);
    expect(
      await port.loadCampaignMembersSnapshot({ ...query, offset: 50 }),
    ).toMatchObject({
      outcome: "loaded",
      snapshot: {
        base: { roleArchived: true, rows: [], summary: { totalMembers: 3 } },
        buckets: { bounced: 1, status_unavailable: 1 },
      },
    });
  });
  it("rolls back an optional failure before a later reader on the exact same handle", async () => {
    let firstHandle: CampaignPublicationQueryExecutor | undefined;
    const { port, execute, calls } = setup(base, {
      enrichment: (handle) => {
        firstHandle = handle;
        return {
          loadEnrichmentMemberFacets: async () => {
            await handle`fail facet`;
            throw new Error("unreachable");
          },
        };
      },
      sending: (handle) => ({
        loadMemberSendingFacets: async (scoped) => {
          expect(handle).toBe(firstHandle);
          expect(scoped.campaignId).toBe(id(5));
          await handle`later facet`;
          return {
            kind: "available",
            value: {
              members: [
                {
                  membershipId: id(12),
                  baseStatus: "completed",
                  summary: { baseStatus: "completed", bucket: "replied" },
                },
              ],
              summary: { unmatchedReplyCount: 0 },
            },
          };
        },
      }),
    });
    const result = await port.loadCampaignMembersSnapshot(query);
    expect(firstHandle).toBe(execute);
    expect(
      calls.indexOf("rollback to savepoint publication_read"),
    ).toBeLessThan(calls.indexOf("later facet"));
    expect(result).toMatchObject({
      outcome: "loaded",
      snapshot: {
        enrichment: { kind: "unavailable" },
        sending: { kind: "available" },
        buckets: { replied: 1, status_unavailable: 0, bounced: 1 },
      },
    });
  });
  it("runs optional readers sequentially and preserves successful later facets", async () => {
    const order: string[] = [];
    const { port } = setup(base, {
      exports: () => async () => {
        order.push("exports");
        return { kind: "unavailable" };
      },
      enrichment: () => ({
        loadEnrichmentMemberFacets: async () => {
          order.push("enrichment");
          return {
            kind: "available",
            value: {
              members: [
                {
                  membershipId: id(10),
                  baseStatus: "pending_enrichment",
                  summary: {
                    baseStatus: "pending_enrichment",
                    bucket: "failed",
                  },
                },
              ],
              summary: { failedCount: 1, stillFindingCount: 0 },
            },
          };
        },
      }),
      sending: () => ({
        loadMemberSendingFacets: async () => {
          order.push("sending");
          return { kind: "unavailable" };
        },
      }),
    });
    expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: { buckets: { failed: 1, still_finding: 0 } },
    });
    expect(order).toEqual(["exports", "enrichment", "sending"]);
  });
  it.each([
    { members: [members[0], members[0], members[2]] },
    { totalMembers: 2 },
    { statusCounts: { ...counts, blocked: 2 } },
    { roleId: id(99) },
    { campaignId: null },
    {
      members: [
        ...members,
        { membershipId: id(13), status: "unrecognized", blockedReason: null },
      ],
    },
  ])("refuses incoherent full-scope operands %#", async (delta) => {
    const { port } = setup([
      { outcome: "loaded", row: null, summary: { ...summary, ...delta } },
      { outcome: "loaded", row, summary: null },
    ]);
    expect(await port.loadCampaignMembersSnapshot(query)).toEqual({
      outcome: "unavailable",
    });
  });
  it("rejects a wrong-base or cross-scope sibling claim without adopting its success", async () => {
    for (const claimed of [
      {
        membershipId: id(10),
        baseStatus: "completed" as const,
        summary: {
          baseStatus: "completed" as const,
          bucket: "replied" as const,
        },
      },
      {
        membershipId: id(99),
        baseStatus: "completed" as const,
        summary: {
          baseStatus: "completed" as const,
          bucket: "replied" as const,
        },
      },
    ]) {
      const { port } = setup(base, {
        sending: () => ({
          loadMemberSendingFacets: async () => ({
            kind: "available",
            value: { members: [claimed], summary: { unmatchedReplyCount: 0 } },
          }),
        }),
      });
      expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          sending: { kind: "unavailable" },
          buckets: { replied: 0, status_unavailable: 1 },
        },
      });
    }
  });
  it.each(["actor_forbidden", "role_not_found"])(
    "stops before optional reads on %s",
    async (outcome) => {
      const { port, calls } = setup([{ outcome, row: null, summary: null }]);
      expect(await port.loadCampaignMembersSnapshot(query)).toEqual({
        outcome,
      });
      expect(calls.some((sql) => sql.includes("publication_batches"))).toBe(
        false,
      );
    },
  );
});

describe("M6 Role-scoped export history seam", () => {
  it("passes the actual protected Role on the exact same transaction handle with no facet/pagination fields", async () => {
    const handles: CampaignPublicationQueryExecutor[] = [];
    const queries: unknown[] = [];
    const h = setup(base, {
      exports: (execute) => {
        handles.push(execute);
        const reader = createHeyReachExportRepository(
          execute,
          () => new Error("safe export failure"),
        );
        return async (received) => {
          queries.push(received);
          return reader.loadExportHistory(received);
        };
      },
    });
    expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: { exports: { kind: "available", value: [] } },
    });
    expect(handles).toEqual([h.execute]);
    expect(queries).toEqual([
      {
        actorMemberId: query.actorMemberId,
        actorAuthUserId: query.actorAuthUserId,
        roleId: summary.roleId,
      },
    ]);
    expect(h.transaction).toHaveBeenCalledTimes(1);
  });
  it("isolates a failed export read before the later facets on the same handle", async () => {
    const handles: CampaignPublicationQueryExecutor[] = [];
    const h = setup(base, {
      exports: (execute) => async () => {
        handles.push(execute);
        await execute`fail facet`;
        return { kind: "available", value: [] };
      },
      enrichment: (execute) => ({
        loadEnrichmentMemberFacets: async () => {
          handles.push(execute);
          await execute`later facet`;
          return { kind: "unavailable" };
        },
      }),
    });
    expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: {
        exports: { kind: "unavailable" },
        enrichment: { kind: "unavailable" },
      },
    });
    expect(handles).toEqual([h.execute, h.execute]);
    expect(
      h.calls.findIndex((sql) => sql.startsWith("rollback to")),
    ).toBeLessThan(h.calls.indexOf("later facet"));
    expect(h.transaction).toHaveBeenCalledTimes(1);
  });
});

it("retries the whole Members transaction when its actual export repository preserves an explicit abort", async () => {
  const h = setup();
  let attempts = 0;
  const passedRoles: unknown[] = [];
  const transaction: CampaignMembersReadTransaction = async (read) => {
    attempts += 1;
    return h.transaction((execute) =>
      read(async (sql, ...values) => {
        if (sql.join("?").includes("load_heyreach_exports(")) {
          passedRoles.push(values[2]);
          if (attempts === 1) throw { code: "40001" };
        }
        return execute(sql, ...values);
      }),
    );
  };
  const port = createCampaignMembersRepository(transaction, {
    exports: (execute) =>
      createHeyReachExportRepository(
        execute,
        () => new Error("safe export failure"),
      ).loadExportHistory,
  });
  expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
    outcome: "loaded",
    snapshot: { exports: { kind: "available", value: [] } },
  });
  expect(attempts).toBe(2);
  expect(passedRoles).toEqual([summary.roleId, summary.roleId]);
});
