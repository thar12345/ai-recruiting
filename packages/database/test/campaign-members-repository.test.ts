import {
  summarizeLinkedInMemberFacts,
  type LinkedInMemberFacts,
} from "@provena/domain";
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
import { createStopEnrollmentRepository } from "../src/sending-member-controls-repository.ts";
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
const summaryMembers = members.map((member) => ({
  membershipId: member.membershipId,
  baseStatus: member.status as "pending_enrichment" | "blocked" | "completed",
  summary:
    member.status === "completed"
      ? { baseStatus: "completed" as const, bucket: "replied" as const }
      : null,
}));
const summary = {
  companyId: id(4),
  roleId: id(3),
  campaignId: id(5),
  campaignStatus: "launched",
  roleArchived: false,
  statusCounts: counts,
  unexportedLinkedinOnlyCount: 0,
  totalMembers: 3,
  offset: 0,
  limit: 1,
  pageCount: 3,
  members,
};
const row = {
  ...members[0],
  managedLinkedIn: false,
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
  exportId: null,
  exportedAt: null,
  otherRoleTitle: null,
};
const base = [
  { outcome: "loaded", row: null, summary },
  { outcome: "loaded", row, summary: null },
];
// vi.fn() erases the generic parameter of the transaction signature, so spy on
// a property that keeps the declared generic type instead.
function spyOnTransaction(
  implementation: CampaignMembersReadTransaction,
): CampaignMembersReadTransaction {
  const host = { transaction: implementation };
  vi.spyOn(host, "transaction");
  return host.transaction;
}
function setup(
  baseValue: unknown = base,
  factories: CampaignMembersOptionalReaderFactories = {},
  bounceValue?: unknown,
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
    if (statement.includes("load_campaign_members_with_linkedin("))
      return baseValue;
    if (statement.includes("load_campaign_publication_batches("))
      return [{ outcome: "loaded", row: null }];
    if (
      bounceValue !== undefined &&
      statement.includes("load_campaign_bounce_acknowledgements(")
    )
      return bounceValue;
    if (statement === "fail facet") {
      poisoned = true;
      throw new Error("missing optional function");
    }
    if (statement === "later facet") return [];
    throw new Error("unexpected SQL");
  });
  const transaction = spyOnTransaction((read) => read(execute));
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
        first.calls.some((sql) =>
          sql.includes("load_campaign_members_with_linkedin("),
        ),
      ).toBe(true);
      expect(
        second.calls.some((sql) =>
          sql.includes("load_campaign_members_with_linkedin("),
        ),
      ).toBe(true);
    },
  );
  it("returns whole-read unavailable after three explicit rollback attempts", async () => {
    const fixture = setup();
    const transaction = spyOnTransaction(fixture.transaction);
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
    summaryMembers,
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
              summaryMembers,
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
    expect(order).toEqual(["enrichment", "sending"]);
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
            value: {
              members: [claimed],
              summaryMembers,
              summary: { unmatchedReplyCount: 0 },
            },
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

it("does not call retired export readers while loading shared Members", async () => {
  const h = setup();
  const result = await h.port.loadCampaignMembersSnapshot(query);
  expect(result).toMatchObject({ outcome: "loaded" });
  expect(h.calls.some((sql) => sql.includes("heyreach_export"))).toBe(false);
  if (result.outcome === "loaded") {
    expect(result.snapshot).not.toHaveProperty("exports");
    expect(result.snapshot.base.rows[0]).not.toHaveProperty("exportId");
    expect(result.snapshot.base.summary).not.toHaveProperty(
      "unexportedLinkedinOnlyCount",
    );
  }
});

describe("M7 bounded detail and declared scope seam", () => {
  const scope = {
    companyId: summary.companyId,
    roleId: summary.roleId,
    campaignId: summary.campaignId,
  };
  const enrichment = {
    members: [
      {
        membershipId: id(10),
        baseStatus: "pending_enrichment" as const,
        summary: {
          baseStatus: "pending_enrichment" as const,
          bucket: "failed" as const,
        },
      },
    ],
    summary: { failedCount: 1, stillFindingCount: 0 },
  };
  const sending = {
    members: [
      {
        membershipId: id(12),
        baseStatus: "completed" as const,
        summary: {
          baseStatus: "completed" as const,
          bucket: "replied" as const,
        },
      },
    ],
    summaryMembers,
    summary: { unmatchedReplyCount: 2 },
  };

  it.each([0, 100])(
    "passes only protected page IDs with complete totals at offset%s",
    async (offset) => {
      const received: unknown[] = [];
      const handles: CampaignPublicationQueryExecutor[] = [];
      const page =
        offset === 0
          ? base
          : [{ outcome: "loaded", row: null, summary: { ...summary, offset } }];
      const h = setup(page, {
        enrichment: (execute) => ({
          loadEnrichmentMemberFacets: async (facetQuery) => {
            received.push(facetQuery);
            handles.push(execute);
            expect(Object.isFrozen(facetQuery)).toBe(true);
            expect(Object.isFrozen(facetQuery.pageMembershipIds)).toBe(true);
            return { kind: "available", value: { ...enrichment, ...scope } };
          },
        }),
        sending: () => ({
          loadMemberSendingFacets: async () => ({
            kind: "available",
            value: sending,
          }),
        }),
      });
      const browserControlled = {
        ...query,
        offset,
        pageMembershipIds: [id(99)],
      };
      expect(
        await h.port.loadCampaignMembersSnapshot(browserControlled),
      ).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { summary: { totalMembers: 3, offset } },
          enrichment: {
            kind: "available",
            value: { summary: enrichment.summary },
          },
          sending: { kind: "available" },
          buckets: { failed: 1, replied: 1 },
        },
      });
      expect(received).toEqual([
        {
          actorMemberId: query.actorMemberId,
          actorAuthUserId: query.actorAuthUserId,
          campaignId: scope.campaignId,
          pageMembershipIds: offset === 0 ? [id(10)] : [],
        },
      ]);
      expect(handles).toEqual([h.execute]);
      expect(h.transaction).toHaveBeenCalledTimes(1);
    },
  );

  const badScopes = [
    { ...scope, companyId: id(91) },
    { ...scope, roleId: id(92) },
    { ...scope, campaignId: id(93) },
    { companyId: scope.companyId },
    { roleId: scope.roleId, campaignId: scope.campaignId },
    { ...scope, companyId: null },
  ];
  it.each(badScopes)(
    "isolates malformed declared enrichment scope%s even on an empty page",
    async (declared) => {
      const h = setup(
        [
          {
            outcome: "loaded",
            row: null,
            summary: { ...summary, offset: 100 },
          },
        ],
        {
          enrichment: () => ({
            loadEnrichmentMemberFacets: async () => ({
              kind: "available",
              value: { ...enrichment, ...declared },
            }),
          }),
          sending: () => ({
            loadMemberSendingFacets: async () => ({
              kind: "available",
              value: sending,
            }),
          }),
        },
      );
      expect(
        await h.port.loadCampaignMembersSnapshot({ ...query, offset: 100 }),
      ).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { rows: [], summary: { totalMembers: 3 } },
          enrichment: { kind: "unavailable" },
          sending: { kind: "available", value: sending },
          buckets: { failed: 0, replied: 1 },
        },
      });
      expect(h.calls).toContain("rollback to savepoint publication_read");
      expect(h.transaction).toHaveBeenCalledTimes(1);
    },
  );

  it("applies the same declared-scope rule to Sending without erasing valid Enrichment", async () => {
    const h = setup(base, {
      enrichment: () => ({
        loadEnrichmentMemberFacets: async () => ({
          kind: "available",
          value: { ...enrichment, ...scope },
        }),
      }),
      sending: () => ({
        loadMemberSendingFacets: async () => ({
          kind: "available",
          value: { ...sending, ...scope, roleId: id(99) },
        }),
      }),
    });
    expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: {
        enrichment: { kind: "available" },
        sending: { kind: "unavailable" },
        buckets: { failed: 1, replied: 0 },
      },
    });
  });
});
describe("facet query", () => {
  it("supplies exactly the declared contract, with this page's membership ids", async () => {
    const seen: unknown[] = [];
    const { port } = setup(base, {
      enrichment: () => ({
        loadEnrichmentMemberFacets: async (input) => {
          seen.push(input);
          return { kind: "unavailable" };
        },
      }),
      sending: () => ({
        loadMemberSendingFacets: async (input) => {
          seen.push(input);
          return { kind: "unavailable" };
        },
      }),
    });
    await port.loadCampaignMembersSnapshot(query);
    // The paging operands and the resolved Role must not reach a reader that
    // validates its input by exact key set.
    for (const input of seen)
      expect(Object.keys(input as object).sort()).toEqual([
        "actorAuthUserId",
        "actorMemberId",
        "campaignId",
        "pageMembershipIds",
      ]);
    expect(seen[0]).toMatchObject({
      campaignId: id(5),
      // The protected page this snapshot returned, not the whole scope.
      pageMembershipIds: [id(10)],
    });
  });
});

describe("mock-only cross-project member projection seam", () => {
  function publishedStage(
    status:
      | "pending_enrichment"
      | "email_eligible"
      | "enrolled"
      | "completed"
      | "blocked",
    blockedReason: "email_bounced" | null = null,
  ) {
    const stageCounts = {
      pending_enrichment: 0,
      email_eligible: 0,
      linkedin_only: 0,
      blocked: 0,
      enrolled: 0,
      completed: 0,
      [status]: 1,
    };
    const member = { membershipId: id(10), status, blockedReason };
    return [
      {
        outcome: "loaded",
        row: null,
        summary: {
          ...summary,
          statusCounts: stageCounts,
          totalMembers: 1,
          pageCount: 1,
          members: [member],
        },
      },
      {
        outcome: "loaded",
        summary: null,
        row: {
          ...row,
          ...member,
          enrichmentCompletedAt:
            status === "pending_enrichment" ? null : "2026-09-06T12:05:00Z",
        },
      },
    ];
  }

  function stageReaders(
    expectedStatus:
      "pending_enrichment" | "email_eligible" | "enrolled" | "completed",
    enrichmentBucket: "still_finding" | "failed" | null,
    sendingBucket: "queued" | "in_sequence" | "stopped" | null,
    order: string[],
  ): CampaignMembersOptionalReaderFactories {
    // A membership still waiting on enrichment has no Sending summary.
    const sendingStatus =
      expectedStatus === "pending_enrichment" ? null : expectedStatus;
    return {
      enrichment: () => ({
        loadEnrichmentMemberFacets: async () => {
          order.push("enrichment");
          return {
            kind: "available",
            value: {
              members:
                enrichmentBucket === null
                  ? []
                  : [
                      {
                        membershipId: id(10),
                        baseStatus: "pending_enrichment" as const,
                        summary: {
                          baseStatus: "pending_enrichment" as const,
                          bucket: enrichmentBucket,
                        },
                      },
                    ],
              summary: {
                failedCount: enrichmentBucket === "failed" ? 1 : 0,
                stillFindingCount: enrichmentBucket === "still_finding" ? 1 : 0,
              },
            },
          };
        },
      }),
      sending: () => ({
        loadMemberSendingFacets: async () => {
          order.push("sending");
          return {
            kind: "available",
            value: {
              members:
                sendingBucket === null || sendingStatus === null
                  ? []
                  : [
                      {
                        membershipId: id(10),
                        baseStatus: sendingStatus,
                        summary: {
                          baseStatus: sendingStatus,
                          bucket: sendingBucket,
                        },
                      },
                    ],
              summaryMembers: [
                {
                  membershipId: id(10),
                  baseStatus: expectedStatus,
                  summary:
                    sendingBucket === null || sendingStatus === null
                      ? null
                      : { baseStatus: sendingStatus, bucket: sendingBucket },
                },
              ],
              summary: { unmatchedReplyCount: 0 },
            },
          };
        },
      }),
    };
  }

  it("moves one published membership across enrichment and sending evidence without inventing provider success", async () => {
    const stages = [
      ["pending_enrichment", "still_finding", null, "still_finding"],
      ["email_eligible", null, "queued", "queued"],
      ["enrolled", null, "in_sequence", "in_sequence"],
      ["completed", null, "stopped", "stopped"],
    ] as const;

    let stopAccepted = false;
    for (const [status, enrichment, sending, expected] of stages) {
      if (status === "completed") expect(stopAccepted).toBe(true);
      const order: string[] = [];
      const fixture = setup(
        publishedStage(status),
        stageReaders(status, enrichment, sending, order),
      );
      await expect(
        fixture.port.loadCampaignMembersSnapshot(query),
      ).resolves.toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { rows: [{ status }] },
          buckets: { [expected]: 1 },
          enrichment: { kind: "available" },
          sending: { kind: "available" },
        },
      });
      expect(order).toEqual(["enrichment", "sending"]);
      expect(fixture.transaction).toHaveBeenCalledOnce();

      if (status === "enrolled") {
        const commandCalls: unknown[][] = [];
        const commandExecutor: CampaignPublicationQueryExecutor = vi.fn(
          async (sql, ...values) => {
            expect(sql.join("?")).toContain("private.stop_enrollment(");
            commandCalls.push(values);
            return [
              {
                result: {
                  outcome: "stop_requested",
                  enrollmentId: id(60),
                  transitionId: id(61),
                },
              },
            ];
          },
        );
        await expect(
          createStopEnrollmentRepository(commandExecutor).stopEnrollment({
            actorMemberId: query.actorMemberId,
            actorAuthUserId: query.actorAuthUserId,
            roleId: query.roleId,
            enrollmentId: id(60),
            correlationId: id(62),
          }),
        ).resolves.toEqual({
          outcome: "stop_requested",
          enrollmentId: id(60),
          transitionId: id(61),
        });
        expect(commandCalls).toEqual([
          [
            query.actorMemberId,
            query.actorAuthUserId,
            query.roleId,
            id(60),
            id(62),
          ],
        ]);
        stopAccepted = true;
      }
    }
  });

  it("keeps a late bounce authoritative over stale queued Sending evidence", async () => {
    const order: string[] = [];
    const fixture = setup(publishedStage("blocked", "email_bounced"), {
      ...stageReaders("email_eligible", null, "queued", order),
    });
    await expect(
      fixture.port.loadCampaignMembersSnapshot(query),
    ).resolves.toMatchObject({
      outcome: "loaded",
      snapshot: {
        buckets: { bounced: 1, queued: 0 },
        sending: { kind: "unavailable" },
      },
    });
    expect(order).toEqual(["enrichment", "sending"]);
  });
});

describe("whole-campaign sending totals", () => {
  it.each([0, 50, 100])(
    "keeps 66-member totals while paginating details at offset %s",
    async (offset) => {
      const population = Array.from({ length: 66 }, (_, n) => ({
        membershipId: id(1000 + n),
        status:
          n < 47
            ? ("enrolled" as const)
            : n < 55
              ? ("email_eligible" as const)
              : n === 55
                ? ("completed" as const)
                : ("linkedin_only" as const),
        blockedReason: null,
      }));
      const refinements = population.map((member) => ({
        membershipId: member.membershipId,
        baseStatus: member.status,
        summary:
          member.status === "enrolled"
            ? {
                baseStatus: "enrolled" as const,
                bucket: "in_sequence" as const,
              }
            : member.status === "email_eligible"
              ? {
                  baseStatus: "email_eligible" as const,
                  bucket: "queued" as const,
                }
              : member.status === "completed"
                ? {
                    baseStatus: "completed" as const,
                    bucket: "replied" as const,
                  }
                : null,
      }));
      const page = population.slice(offset, offset + 50);
      const h = setup(
        [
          {
            outcome: "loaded",
            row: null,
            summary: {
              ...summary,
              members: population,
              statusCounts: {
                pending_enrichment: 0,
                email_eligible: 8,
                linkedin_only: 10,
                blocked: 0,
                enrolled: 47,
                completed: 1,
              },
              totalMembers: 66,
              pageCount: 2,
              offset,
              limit: 50,
            },
          },
          ...page.map((member) => ({
            outcome: "loaded",
            summary: null,
            row: { ...row, ...member },
          })),
        ],
        {
          sending: () => ({
            loadMemberSendingFacets: async (scoped) => ({
              kind: "available",
              value: {
                members: refinements.filter((member) =>
                  scoped.pageMembershipIds?.includes(member.membershipId),
                ),
                summaryMembers: refinements,
                summary: { unmatchedReplyCount: 0 },
              },
            }),
          }),
        },
      );
      const result = await h.port.loadCampaignMembersSnapshot({
        ...query,
        offset,
        limit: 50,
      });
      expect(result).toMatchObject({
        outcome: "loaded",
        snapshot: {
          buckets: {
            in_sequence: 47,
            queued: 8,
            replied: 1,
            linkedin_only: 10,
            status_unavailable: 0,
          },
          base: {
            rows: page.map((member) =>
              expect.objectContaining({ membershipId: member.membershipId }),
            ),
          },
        },
      });
    },
  );

  it.each(["missing", "duplicate", "foreign"])(
    "refuses a %s whole-campaign summary instead of guessing totals",
    async (fault) => {
      const invalid =
        fault === "missing"
          ? summaryMembers.slice(1)
          : fault === "duplicate"
            ? [summaryMembers[0], summaryMembers[0], summaryMembers[2]]
            : summaryMembers.map((member, n) =>
                n === 0 ? { ...member, membershipId: id(999) } : member,
              );
      const h = setup(base, {
        sending: () => ({
          loadMemberSendingFacets: async () => ({
            kind: "available",
            value: {
              members: [],
              summaryMembers: invalid.filter(
                (member): member is NonNullable<typeof member> =>
                  member !== undefined,
              ),
              summary: { unmatchedReplyCount: 0 },
            },
          }),
        }),
      });
      expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          sending: { kind: "unavailable" },
          buckets: { replied: 0, status_unavailable: 1 },
        },
      });
    },
  );
});

describe("bounce acknowledgement in the snapshot", () => {
  const token = "e".repeat(64);
  const read = (
    acknowledgement: Readonly<Record<string, unknown>>,
    outcome = "loaded",
  ) => [
    {
      outcome,
      acknowledgement: {
        campaignId: id(5),
        bounces: [{ membershipId: id(11), acknowledged: false }],
        token,
        ...acknowledgement,
      },
    },
  ];

  it("reads the bounced member's acknowledgement in the same transaction", async () => {
    const { port, transaction, calls } = setup(base, {}, read({}));
    expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: {
        buckets: { bounced: 1 },
        bounceAcknowledgement: {
          kind: "available",
          value: { acknowledgedCount: 0, unacknowledgedCount: 1, token },
        },
      },
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(
      calls.find((sql) =>
        sql.includes("private.load_campaign_bounce_acknowledgements("),
      ),
    ).toBeDefined();
  });

  it("reads an acknowledged bounce without a token", async () => {
    const { port } = setup(
      base,
      {},
      read({
        bounces: [{ membershipId: id(11), acknowledged: true }],
        token: null,
      }),
    );
    expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
      snapshot: {
        bounceAcknowledgement: {
          kind: "available",
          value: { acknowledgedCount: 1, unacknowledgedCount: 0, token: null },
        },
      },
    });
  });

  it.each<[string, unknown]>([
    ["a refused read", read({}, "actor_forbidden")],
    ["another campaign", read({ campaignId: id(6) })],
    ["a missing bounced member", read({ bounces: [] })],
    [
      "a member who is not bounced",
      read({ bounces: [{ membershipId: id(10), acknowledged: false }] }),
    ],
    [
      "a duplicate bounce",
      read({
        bounces: [
          { membershipId: id(11), acknowledged: false },
          { membershipId: id(11), acknowledged: true },
        ],
      }),
    ],
    ["an unacknowledged bounce without a token", read({ token: null })],
    [
      "a token with nothing unacknowledged",
      read({ bounces: [{ membershipId: id(11), acknowledged: true }] }),
    ],
    ["a malformed token", read({ token: "E".repeat(64) })],
    ["an extra key", read({ generation: 1 })],
    ["two rows", [...read({}), ...read({})]],
  ])(
    "isolates %s as unavailable and keeps the other reads",
    async (_, value) => {
      const { port, calls } = setup(base, {}, value);
      expect(await port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { rows: [{ membershipId: id(10) }] },
          buckets: { bounced: 1 },
          bounceAcknowledgement: { kind: "unavailable" },
        },
      });
      expect(calls).toContain("rollback to savepoint publication_read");
    },
  );
});

describe("LinkedIn sibling snapshot", () => {
  const fact: LinkedInMemberFacts = {
    membershipId: id(10),
    baseStatus: "pending_enrichment",
    admission: null,
    suppressed: false,
    replyDetected: false,
    roleActive: true,
    roleActivated: true,
    campaignPaused: false,
    enrollment: null,
  };
  const value = {
    companyId: id(4),
    roleId: id(3),
    observedAt: new Date("2026-01-01T12:00:00Z"),
    members: [fact],
    summary: summarizeLinkedInMemberFacts([fact]),
  };
  it("binds role and page facts to the same snapshot executor", async () => {
    const load = vi.fn(async () => ({ outcome: "loaded" as const, value }));
    const factory = vi.fn(() => ({ loadLinkedInMemberFacts: load }));
    const h = setup(base, { linkedin: factory });
    expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
      outcome: "loaded",
      snapshot: { linkedin: { kind: "available", value } },
    });
    expect(factory).toHaveBeenCalledExactlyOnceWith(h.execute);
    expect(load).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: id(1), actorAuthUserId: id(2) },
      { roleId: id(3), membershipIds: [id(10)] },
    );
  });
  it.each(["reader_failure", "scope_race", "membership_race"])(
    "isolates %s without discarding canonical publication",
    async (reason) => {
      const h = setup(base, {
        linkedin: () => ({
          loadLinkedInMemberFacts: async () => {
            if (reason === "reader_failure")
              throw new Error("private read failed");
            return {
              outcome: "loaded",
              value:
                reason === "scope_race"
                  ? { ...value, companyId: id(99) }
                  : {
                      ...value,
                      members: [{ ...fact, baseStatus: "linkedin_only" }],
                    },
            };
          },
        }),
      });
      expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: { companyId: id(4), rows: [{ membershipId: id(10) }] },
          linkedin: { kind: "unavailable" },
        },
      });
      expect(h.calls).toContain("rollback to savepoint publication_read");
    },
  );
});

describe("durable base LinkedIn identity during optional outage", () => {
  it.each(["completed", "blocked"] as const)(
    "retains managed identity for %s after the facts read fails",
    async (status) => {
      const blockedReason = status === "blocked" ? "email_bounced" : null;
      const fixture = [
        {
          outcome: "loaded",
          row: null,
          summary: {
            ...summary,
            statusCounts: {
              ...counts,
              pending_enrichment: 0,
              blocked: status === "blocked" ? 2 : 1,
              completed: status === "completed" ? 2 : 1,
            },
            members: members.map((member) =>
              member.membershipId === id(10)
                ? { ...member, status, blockedReason }
                : member,
            ),
          },
        },
        {
          outcome: "loaded",
          summary: null,
          row: { ...row, status, blockedReason, managedLinkedIn: true },
        },
      ];
      const h = setup(fixture, {
        linkedin: () => ({
          loadLinkedInMemberFacts: async () => {
            throw new Error("unavailable optional function");
          },
        }),
      });
      expect(await h.port.loadCampaignMembersSnapshot(query)).toMatchObject({
        outcome: "loaded",
        snapshot: {
          base: {
            rows: [{ membershipId: id(10), status, managedLinkedIn: true }],
          },
          linkedin: { kind: "unavailable" },
        },
      });
      expect(h.calls).toContain("rollback to savepoint publication_read");
    },
  );
  it("refuses a legacy-shaped row without the required new channel flag", async () => {
    const { managedLinkedIn: removed, ...oldRow } = row;
    expect(removed).toBe(false);
    expect(
      await setup([
        base[0],
        { outcome: "loaded", summary: null, row: oldRow },
      ]).port.loadCampaignMembersSnapshot(query),
    ).toEqual({ outcome: "unavailable" });
  });
});
