import { describe, expect, it, vi } from "vitest";
import type { CampaignMembersFacetQuery } from "@provena/application";
import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";
import {
  createCampaignMembersRepository,
  type CampaignMembersReadTransaction,
} from "../src/campaign-members-repository.ts";
import { createEnrichmentMemberFacetsRepository } from "../src/enrichment-member-facets-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  campaignId: id(3),
  pageMembershipIds: [],
};
const facet = {
  kind: "available",
  value: {
    schemaVersion: 1,
    companyId: id(4),
    roleId: id(5),
    campaignId: id(3),
    observedAt: "2026-09-07T10:00:00.000Z",
    pendingSlowAfterMinutes: 15,
    members: [],
    batches: [],
    details: [],
    summary: {
      failedCount: 0,
      stillFindingCount: 0,
      productFigure: {
        schemaVersion: 1,
        scope: { kind: "campaign", campaignId: id(3) },
        publishedCount: 0,
        excludedCount: 0,
        verifiedCount: 0,
        missingHistoryCount: 0,
      },
    },
  },
};
const unavailable = { kind: "unavailable" };

describe("function-only enrichment facet repository", () => {
  it("binds exactly one four-argument read to the supplied executor", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      { result: facet },
    ]);
    expect(
      await createEnrichmentMemberFacetsRepository(
        execute,
      ).loadEnrichmentMemberFacets(query),
    ).toEqual(facet);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      [],
    ]);
    expect(vi.mocked(execute).mock.calls[0]?.[0].join("?")).toMatch(
      /private\.load_enrichment_member_facets\(/u,
    );
    expect(vi.mocked(execute).mock.calls[0]?.[0].join("?")).toContain(
      "::uuid[]",
    );
  });
  it.each<CampaignMembersFacetQuery>([
    { actorMemberId: id(1), actorAuthUserId: id(2), campaignId: id(3) },
    { ...query, pageMembershipIds: [id(10), id(10)] },
    { ...query, pageMembershipIds: ["bad-id"] },
    {
      ...query,
      pageMembershipIds: Array.from({ length: 101 }, (_, n) => id(n + 10)),
    },
    { ...query, actorMemberId: "bad-id" },
  ])("refuses missing/unbounded page context before SQL %#", async (input) => {
    const execute: CampaignPublicationQueryExecutor = vi.fn();
    expect(
      await createEnrichmentMemberFacetsRepository(
        execute,
      ).loadEnrichmentMemberFacets(input),
    ).toEqual(unavailable);
    expect(execute).not.toHaveBeenCalled();
  });
  it.each([
    [],
    null,
    [{ result: facet }, { result: facet }],
    [{ result: facet, privateField: "not returned" }],
    [{ result: { ...facet, value: { ...facet.value, campaignId: id(99) } } }],
    [
      {
        result: {
          ...facet,
          value: { ...facet.value, details: [{ membershipId: id(99) }] },
        },
      },
    ],
    [{ result: { kind: "unavailable", reason: "raw provider text" } }],
  ])("keeps partial/malformed/foreign reads unavailable %#", async (rows) => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => rows);
    expect(
      await createEnrichmentMemberFacetsRepository(
        execute,
      ).loadEnrichmentMemberFacets(query),
    ).toEqual(unavailable);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it.each([
    { code: "42883", message: "missing optional function" },
    { code: "P2034", message: "40001 is only text here" },
    new Error("synthetic private driver detail"),
  ])("redacts ordinary errors without hidden retries %#", async (error) => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => {
      throw error;
    });
    expect(
      await createEnrichmentMemberFacetsRepository(
        execute,
      ).loadEnrichmentMemberFacets(query),
    ).toEqual(unavailable);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it.each([
    { code: "40001" },
    { code: "40P01" },
    { code: "P2010", meta: { code: "40001" } },
    {
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
    },
  ])(
    "preserves only a proven whole-transaction abort for its owner %#",
    async (error) => {
      const execute: CampaignPublicationQueryExecutor = vi.fn(async () => {
        throw error;
      });
      await expect(
        createEnrichmentMemberFacetsRepository(
          execute,
        ).loadEnrichmentMemberFacets(query),
      ).rejects.toBe(error);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );
});

const baseQuery = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(5),
  offset: 100,
  limit: 1,
};
const baseRows = [
  {
    outcome: "loaded",
    row: null,
    summary: {
      companyId: id(4),
      roleId: id(5),
      campaignId: id(3),
      campaignStatus: "launched",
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
      offset: 100,
      limit: 1,
      pageCount: 0,
      members: [],
    },
  },
];
function executor(failure?: unknown) {
  const calls: string[] = [];
  let poisoned = false;
  const execute: CampaignPublicationQueryExecutor = vi.fn(async (sql) => {
    const text = sql.join("?").trim();
    calls.push(text);
    if (text.startsWith("rollback to")) {
      poisoned = false;
      return [];
    }
    if (poisoned) throw { code: "25P02" };
    if (text.startsWith("savepoint") || text.startsWith("release")) return [];
    if (text.includes("private.load_campaign_members_with_linkedin("))
      return baseRows;
    if (text.includes("private.load_campaign_publication_batches("))
      return [{ outcome: "loaded", row: null }];
    if (text.includes("private.load_enrichment_member_facets(")) {
      if (failure !== undefined) {
        poisoned = true;
        throw failure;
      }
      return [{ result: facet }];
    }
    if (text === "select true as sending_sibling") return [];
    throw new Error("Unexpected synthetic query.");
  });
  return { execute, calls };
}
function factories(handles: CampaignPublicationQueryExecutor[]) {
  return {
    enrichment: (execute: CampaignPublicationQueryExecutor) => {
      handles.push(execute);
      const reader = createEnrichmentMemberFacetsRepository(execute);
      return {
        loadEnrichmentMemberFacets: (scope: CampaignMembersFacetQuery) =>
          // Test-only future binding: the protected base page is empty above.
          // Production coordinator wiring remains owned by PUB-09/M7 integration.
          reader.loadEnrichmentMemberFacets({
            actorMemberId: scope.actorMemberId,
            actorAuthUserId: scope.actorAuthUserId,
            campaignId: scope.campaignId,
            pageMembershipIds: [],
          }),
      };
    },
    sending: (execute: CampaignPublicationQueryExecutor) => ({
      loadMemberSendingFacets: async () => {
        handles.push(execute);
        await execute`select true as sending_sibling`;
        return {
          kind: "available" as const,
          value: {
            members: [],
            summaryMembers: [],
            summary: { unmatchedReplyCount: 0 },
          },
        };
      },
    }),
  };
}
describe("composition with Publish's existing read owner", () => {
  it("isolates ordinary optional SQL failure on the same handle and preserves the later sibling/base", async () => {
    const local = executor({ code: "42883" });
    const handles: CampaignPublicationQueryExecutor[] = [];
    const transaction: CampaignMembersReadTransaction = async (read) =>
      read(local.execute);
    const result = await createCampaignMembersRepository(
      transaction,
      factories(handles),
    ).loadCampaignMembersSnapshot(baseQuery);
    expect(result).toMatchObject({
      outcome: "loaded",
      snapshot: {
        base: { rows: [], summary: { totalMembers: 0, offset: 100 } },
        enrichment: unavailable,
        sending: { kind: "available" },
      },
    });
    expect(handles).toEqual([local.execute, local.execute]);
    const rollback = local.calls.indexOf(
      "rollback to savepoint publication_read",
    );
    expect(rollback).toBeGreaterThan(0);
    expect(
      local.calls.indexOf("select true as sending_sibling"),
    ).toBeGreaterThan(rollback);
  });
  it.each(["40001", "40P01"])(
    "discards the entire failed snapshot for %s and uses a fresh complete handle",
    async (code) => {
      const first = executor({ code });
      const second = executor();
      const handles: CampaignPublicationQueryExecutor[] = [];
      let attempts = 0;
      const transaction: CampaignMembersReadTransaction = async (read) =>
        read(attempts++ === 0 ? first.execute : second.execute);
      const result = await createCampaignMembersRepository(
        transaction,
        factories(handles),
      ).loadCampaignMembersSnapshot(baseQuery);
      expect(result).toMatchObject({
        outcome: "loaded",
        snapshot: { enrichment: facet, sending: { kind: "available" } },
      });
      expect(attempts).toBe(2);
      expect(handles).toEqual([first.execute, second.execute, second.execute]);
      expect(first.calls).toContain("rollback to savepoint publication_read");
      for (const calls of [first.calls, second.calls])
        expect(
          calls.some((call) =>
            call.includes("private.load_campaign_members_with_linkedin("),
          ),
        ).toBe(true);
    },
  );
});
