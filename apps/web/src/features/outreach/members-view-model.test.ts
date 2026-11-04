import type { CampaignMembersSnapshot } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  enrichmentDetailFixture,
  enrichmentFacetsFixture,
  enrichmentRetryableBatchFixture,
  memberFixture,
  membersNow,
  membersSnapshot,
  sendingEnrollmentFixture,
  sendingFacetRowFixture,
  sendingFacetsFixture,
} from "@/test/members-fixture";
import { projectEnrichmentFacet } from "./enrichment-facet";
import {
  parseMembersPage,
  toMembersGate,
  toMembersView,
} from "./members-view-model";
import type { CampaignSequenceData } from "./sequence-view-model";

const unavailablePool = { outcome: "unavailable" } as const;

describe("persisted Members projection", () => {
  it("keeps pending-only totals when the enrichment refinement is absent", () => {
    const projected = toMembersView(
      membersSnapshot([memberFixture(1), memberFixture(2)]),
      unavailablePool,
      membersNow,
      null,
    );
    expect(projected.enrichmentAvailable).toBe(false);
    expect(
      projected.totals.find((item) => item.bucket === "still_finding")?.count,
    ).toBe(2);
    expect(projected.totals.reduce((sum, item) => sum + item.count, 0)).toBe(
      projected.total,
    );
  });

  it("includes failed, bounced and explicit unavailable buckets in the pre-launch totals", () => {
    const original = membersSnapshot([
      memberFixture(1),
      memberFixture(2, { status: "blocked", blockedReason: "email_bounced" }),
      memberFixture(3, { status: "enrolled" }),
    ]);
    const snapshot = {
      ...original,
      buckets: {
        ...original.buckets,
        still_finding: 0,
        failed: 1,
        bounced: 1,
        status_unavailable: 1,
      },
    };
    const projected = toMembersView(
      snapshot,
      unavailablePool,
      membersNow,
      null,
    );
    expect(projected.totals).toEqual(
      expect.arrayContaining([
        { bucket: "failed", count: 1 },
        { bucket: "bounced", count: 1 },
        { bucket: "status_unavailable", count: 1 },
      ]),
    );
    expect(projected.totals.reduce((sum, item) => sum + item.count, 0)).toBe(
      projected.total,
    );
  });

  it("does not render a historical blocked reason as the current state", () => {
    const projected = toMembersView(
      membersSnapshot([
        memberFixture(1, {
          status: "pending_enrichment",
          blockedReason: "send_check_unavailable",
        }),
      ]),
      unavailablePool,
      membersNow,
      null,
    );
    expect(projected.rows[0]).toMatchObject({
      bucket: "still_finding",
      blockedReason: null,
    });
  });
  it.each([
    undefined,
    "",
    "0",
    "-1",
    "1.5",
    "1e2",
    "01",
    "10000000",
    ["2", "3"],
    "<script>",
  ])("bounds malformed page operands: %j", (value) => {
    expect(parseMembersPage(value)).toBe(1);
  });
  it.each(["1", "2", "9999999"])("accepts a bounded page %s", (value) =>
    expect(parseMembersPage(value)).toBe(Number(value)),
  );

  it("preserves protected order and total counts independent of a 50-row page", () => {
    const all = Array.from({ length: 101 }, (_, index) =>
      memberFixture(index + 1, { fullName: index % 2 ? "Ada" : "Zoe" }),
    );
    const snapshot = membersSnapshot(all);
    const page = {
      ...snapshot,
      base: {
        ...snapshot.base,
        rows: all.slice(50, 100),
        summary: { ...snapshot.base.summary, offset: 50 },
      },
    };
    const view = toMembersView(page, unavailablePool, membersNow, null);
    expect(view.rows.map((row) => row.id)).toEqual(
      all.slice(50, 100).map((row) => row.membershipId),
    );
    expect(view).toMatchObject({
      total: 101,
      page: 2,
      pageCount: 3,
      pending: true,
      unexportedLinkedinOnlyCount: 0,
    });
    expect(view.summary).toMatchObject({
      kind: "members",
      counts: [{ bucket: "still_finding", count: 101 }],
    });
    const empty = toMembersView(
      {
        ...page,
        base: {
          ...page.base,
          rows: [],
          summary: { ...page.base.summary, offset: 150 },
        },
      },
      unavailablePool,
      membersNow,
      null,
    );
    expect(empty).toMatchObject({
      total: 101,
      page: 4,
      pageCount: 3,
      rows: [],
      pending: true,
      unexportedLinkedinOnlyCount: 0,
    });
  });

  it("keeps the protected unexported LinkedIn-only count independent of the page", () => {
    const all = Array.from({ length: 61 }, (_, index) =>
      memberFixture(index + 1, {
        status: "linkedin_only",
        exportId:
          index < 7
            ? `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`
            : null,
        exportedAt: index < 7 ? membersNow : null,
      }),
    );
    const snapshot = membersSnapshot(all);
    const view = toMembersView(
      {
        ...snapshot,
        base: {
          ...snapshot.base,
          rows: all.slice(50),
          summary: { ...snapshot.base.summary, offset: 50 },
        },
      },
      unavailablePool,
      membersNow,
      null,
    );

    expect(view.rows).toHaveLength(11);
    expect(view.unexportedLinkedinOnlyCount).toBe(54);
  });

  it("does not infer failure or a slow threshold from absent enrichment", () => {
    const view = toMembersView(
      membersSnapshot(),
      unavailablePool,
      membersNow,
      null,
    );
    expect(view.rows[0]).toMatchObject({
      bucket: "still_finding",
      findingMinutes: 20,
      detailUnavailable: "enrichment",
    });
    expect(view.rows[0]).not.toHaveProperty("retry");
    expect(view.rows[0]).not.toHaveProperty("slow");
  });

  it("does not infer sending outcomes from enrolled and completed rows", () => {
    const initial = membersSnapshot([
      memberFixture(1, { status: "enrolled" }),
      memberFixture(2, { status: "completed" }),
    ]);
    const view = toMembersView(
      { ...initial, base: { ...initial.base, campaignStatus: "launched" } },
      unavailablePool,
      membersNow,
      null,
    );
    expect(view.rows.map((row) => row.bucket)).toEqual([
      "status_unavailable",
      "status_unavailable",
    ]);
    expect(view.rows.every((row) => row.detailUnavailable === "sending")).toBe(
      true,
    );
  });

  it("uses only the separately validated rich Sending facet", () => {
    const row = memberFixture(1, { status: "enrolled" });
    const sending = sendingFacetsFixture([
      sendingFacetRowFixture(row.membershipId),
    ]);
    const initial = membersSnapshot([row], {
      sending: { kind: "available", value: sending },
    });
    const view = toMembersView(
      { ...initial, base: { ...initial.base, campaignStatus: "launched" } },
      unavailablePool,
      membersNow,
      null,
      sending,
    );
    expect(view).toMatchObject({
      sendingAvailable: true,
      unmatchedReplies: 0,
      rows: [
        {
          bucket: "in_sequence",
          detailUnavailable: null,
          sending: {
            kind: "in_sequence",
            actions: { stop: true, resume: null },
          },
        },
      ],
    });
  });

  it.each([
    ["suppressed", "blocked", "suppressed"],
    ["send_check_blocked", "blocked", "active"],
    ["email_bounced", "bounced", "bounced"],
  ] as const)(
    "keeps Publish's %s truth dominant over a real M13 enrollment",
    (blockedReason, bucket, enrollmentState) => {
      const row = memberFixture(1, {
        status: "blocked",
        blockedReason,
      });
      const facetRow = sendingFacetRowFixture(row.membershipId, {
        baseStatus: row.status,
        summary: null,
        enrollment: sendingEnrollmentFixture({
          state: { kind: "known", value: enrollmentState },
        }),
      });
      const sending = sendingFacetsFixture([facetRow]);
      const original = membersSnapshot([row], {
        sending: { kind: "available", value: sending },
      });
      const view = toMembersView(
        {
          ...original,
          base: { ...original.base, campaignStatus: "launched" },
        },
        unavailablePool,
        membersNow,
        null,
        sending,
      );
      expect(view.rows[0]?.bucket).toBe(bucket);
      expect(view.totals).toContainEqual({ bucket, count: 1 });
      if (bucket === "blocked" || bucket === "bounced")
        expect(view.rows[0]?.sending).toEqual({ kind: "unavailable" });
    },
  );

  it("carries the persisted whole-Role Not sending reason without page inference", () => {
    const original = membersSnapshot([], {
      sending: {
        kind: "available",
        value: sendingFacetsFixture([], {
          summary: {
            unmatchedReplyCount: 0,
            pendingAttributionCount: 0,
            pendingHandoffCount: 0,
            identityConflictCount: 0,
            notSendingReason: "all_mailboxes_halted",
          },
        }),
      },
    });
    const sending =
      original.sending.kind === "available" ? original.sending.value : null;
    expect(
      toMembersView(
        { ...original, base: { ...original.base, campaignStatus: "launched" } },
        unavailablePool,
        membersNow,
        null,
        sending as never,
      ).notSendingReason,
    ).toBe("all_mailboxes_halted");
  });

  it("uses a matching sibling summary but does not invent its detailed reason or action", () => {
    const row = memberFixture(1);
    const snapshot = membersSnapshot([row], {
      enrichment: {
        kind: "available",
        value: {
          members: [
            {
              membershipId: row.membershipId,
              baseStatus: "pending_enrichment",
              summary: { baseStatus: "pending_enrichment", bucket: "failed" },
            },
          ],
          summary: { failedCount: 1, stillFindingCount: 0 },
        },
      },
    });
    expect(
      toMembersView(snapshot, unavailablePool, membersNow, null).rows[0],
    ).toMatchObject({
      bucket: "failed",
      findingMinutes: null,
      detailUnavailable: "enrichment",
    });
  });

  it("refuses an inconsistent sibling refinement instead of rendering a guessed outcome", () => {
    const row = memberFixture(1, { status: "enrolled" });
    const snapshot = membersSnapshot([row], {
      sending: {
        kind: "available",
        value: {
          members: [
            {
              membershipId: row.membershipId,
              baseStatus: "completed",
              summary: { baseStatus: "completed", bucket: "replied" },
            },
          ],
          summary: { unmatchedReplyCount: 0 },
        },
      },
    });
    expect(
      toMembersView(snapshot, unavailablePool, membersNow, null).rows[0]
        ?.bucket,
    ).toBe("status_unavailable");
  });

  it("uses the canonical bounced reason and never exposes an address, person key or storage path", () => {
    const row = memberFixture(1, {
      status: "blocked",
      blockedReason: "email_bounced",
    });
    const view = toMembersView(
      membersSnapshot([row], {
        exports: {
          kind: "available",
          value: [
            {
              exportId: "export",
              createdAt: membersNow,
              createdByName: null,
              rowCount: 1,
              formatVersion: 1,
              fileArtifactId: "artifact",
              objectPath: "private/secret.csv",
            },
          ],
        },
      }),
      unavailablePool,
      membersNow,
      null,
    );
    expect(view.rows[0]?.bucket).toBe("bounced");
    expect(view.rows[0]).not.toHaveProperty("personId");
    expect(JSON.stringify(view)).not.toContain("private/secret.csv");
    expect(JSON.stringify(view)).not.toContain("artifact");
  });

  it("keeps named exclusions after dismissal and distinguishes unreadable exports from empty exports", () => {
    const original = membersSnapshot();
    const batch =
      original.batches.kind === "available" ? original.batches.value[0]! : null;
    if (batch === null) throw new Error("Fixture batch missing");
    const snapshot = {
      ...original,
      batches: {
        kind: "available" as const,
        value: [
          {
            ...batch,
            dismissed: true,
            exclusions: {
              schemaVersion: 1 as const,
              excluded: [
                { candidacyId: "candidate", reason: "suppressed" as const },
              ],
            },
            excludedNames: [
              { candidacyId: "candidate", fullName: "Saved excluded name" },
            ],
          },
        ],
      },
    };
    expect(
      toMembersView(snapshot, unavailablePool, membersNow, null).batches,
    ).toMatchObject({
      status: "available",
      value: [
        {
          dismissed: true,
          exclusions: [
            { fullName: "Saved excluded name", reason: "suppressed" },
          ],
        },
      ],
    });
    expect(
      toMembersView(snapshot, unavailablePool, membersNow, null).exports,
    ).toEqual({ status: "unavailable" });
    expect(
      toMembersView(
        { ...snapshot, exports: { kind: "available", value: [] } },
        unavailablePool,
        membersNow,
        null,
      ).exports,
    ).toEqual({ status: "available", value: [] });
  });

  it("does not label base batch completions as replies or failures", () => {
    const snapshot = membersSnapshot([
      memberFixture(1, { status: "completed" }),
      memberFixture(2),
    ]);
    const view = toMembersView(snapshot, unavailablePool, membersNow, null);
    expect(view.batches).toMatchObject({
      status: "available",
      value: [
        {
          counts: [
            { status: "pending_enrichment", count: 1 },
            { status: "completed", count: 1 },
          ],
        },
      ],
    });
  });

  it("keeps the unknown Ready pool separate from an empty pool", () => {
    const snapshot = membersSnapshot([]);
    expect(
      toMembersView(snapshot, unavailablePool, membersNow, null).summary,
    ).toEqual({ kind: "empty", readyCount: null });
    expect(
      toMembersView(snapshot, { outcome: "loaded", rows: [] }, membersNow, null)
        .summary,
    ).toEqual({ kind: "empty", readyCount: 0 });
  });

  it("archives without discarding history, rows or counts", () => {
    const snapshot = membersSnapshot();
    expect(
      toMembersView(
        { ...snapshot, base: { ...snapshot.base, roleArchived: true } },
        unavailablePool,
        membersNow,
        null,
      ),
    ).toMatchObject({
      archived: true,
      total: 1,
      summary: { kind: "archived", total: 1 },
      rows: [{ fullName: "Synthetic candidate 1" }],
    });
  });

  it("does not turn failed sequence reads into approval or no-sequence assertions", () => {
    for (const status of ["unavailable", "not_found"] as const)
      expect(toMembersGate({ status })).toBe("unavailable");
  });

  it("distinguishes exact-current review from a stale pointer", () => {
    const sequence: CampaignSequenceData = {
      status: "ready",
      view: {
        campaignId: "campaign",
        campaignLockVersion: "1",
        clientReviewedVersionId: "version",
        clientReview: {
          kind: "current",
          reviewedAt: membersNow.toISOString(),
          reviewedBy: null,
          versionNumber: 1,
        },
        currentVersion: {
          id: "version",
          authorName: null,
          createdAt: membersNow.toISOString(),
          origin: "cpl_edited",
          steps: [
            {
              id: "step-1",
              body: [],
              dayOffset: 0,
              position: 1,
              subject: "Synthetic subject",
              variables: [],
            },
            {
              id: "step-2",
              body: [],
              dayOffset: 3,
              position: 2,
              subject: null,
              variables: [],
            },
          ],
          versionNumber: 1,
        },
        currentVersionId: "version",
        draft: null,
        companyBrainPending: false,
        generatedAt: membersNow.toISOString(),
        linkInserts: { companyDomainHref: null, jobDescriptionHref: null },
        roleBrainApproved: true,
        roleId: "role",
        summaryLine: { kind: "not_written" },
      },
    };
    expect(toMembersGate(sequence)).toBe("open");
    expect(
      toMembersGate({
        ...sequence,
        view: { ...sequence.view, clientReview: { kind: "not_reviewed" } },
      }),
    ).toBe("review_needed");
    expect(
      toMembersGate({
        ...sequence,
        view: { ...sequence.view, roleBrainApproved: false },
      }),
    ).toBe("brain_locked");
    expect(
      toMembersGate({
        ...sequence,
        view: { ...sequence.view, currentVersion: null },
      }),
    ).toBe("no_sequence");
  });
});

describe("Enrichment truth on the row", () => {
  const membershipId = "10000000-0000-4000-8000-000000000001";
  function refined(bucket: "failed" | "still_finding") {
    return membersSnapshot([memberFixture(1)], {
      enrichment: {
        kind: "available",
        value: {
          members: [
            {
              membershipId,
              baseStatus: "pending_enrichment",
              summary: { baseStatus: "pending_enrichment", bucket },
            },
          ],
          summary: {
            failedCount: bucket === "failed" ? 1 : 0,
            stillFindingCount: bucket === "failed" ? 0 : 1,
          },
        },
      },
    });
  }
  function projection(
    detail = enrichmentDetailFixture(membershipId),
    pendingSlowAfterMinutes = 15,
  ) {
    return projectEnrichmentFacet(
      enrichmentFacetsFixture({ pendingSlowAfterMinutes, details: [detail] }),
    );
  }

  it("carries Enrichment's failure reason and its recorded tries", () => {
    const row = toMembersView(
      refined("failed"),
      unavailablePool,
      membersNow,
      projection(
        enrichmentDetailFixture(membershipId, {
          failure: { kind: "work", reasonCode: "provider_credits_exhausted" },
          currentGenerationAttemptCount: 2,
        }),
      ),
    ).rows[0];
    expect(row).toMatchObject({
      bucket: "failed",
      failureReason: "provider_credits_exhausted",
      failureAttempts: 2,
      detailUnavailable: null,
    });
  });

  it("keeps a failed row silent when the facet names no reason", () => {
    expect(
      toMembersView(
        refined("failed"),
        unavailablePool,
        membersNow,
        projection(),
      ).rows[0],
    ).toMatchObject({ bucket: "failed", failureReason: null });
  });

  it("adds the slowness signal only past the stored threshold", () => {
    // The fixture publishes each member twenty minutes before `membersNow`.
    expect(
      toMembersView(
        refined("still_finding"),
        unavailablePool,
        membersNow,
        projection(undefined, 15),
      ).rows[0],
    ).toMatchObject({
      bucket: "still_finding",
      findingMinutes: 20,
      slowPending: true,
    });
    expect(
      toMembersView(
        refined("still_finding"),
        unavailablePool,
        membersNow,
        projection(undefined, 45),
      ).rows[0]?.slowPending,
    ).toBe(false);
  });

  it("reports enrichment unavailable when Publish cannot read a published facet", () => {
    const view = toMembersView(
      refined("failed"),
      unavailablePool,
      membersNow,
      null,
    );
    expect(view.enrichmentAvailable).toBe(false);
    expect(view.rows[0]).toMatchObject({
      // The validated reader's bucket stands; only the detail is unavailable.
      bucket: "failed",
      failureReason: null,
      detailUnavailable: "enrichment",
    });
  });

  it("attaches a batch's own enrichment state and nothing else's", () => {
    const view = toMembersView(
      refined("failed"),
      unavailablePool,
      membersNow,
      projectEnrichmentFacet(
        enrichmentFacetsFixture({
          batches: [
            enrichmentRetryableBatchFixture({
              kind: "allowed",
              expectedGeneration: 3,
              reasonCode: null,
              retryAfter: null,
            }),
          ],
        }),
      ),
    );
    expect(
      view.batches.status === "available"
        ? view.batches.value[0]?.enrichment?.retry
        : null,
    ).toEqual({ kind: "allowed", expectedGeneration: 3 });
  });

  it("leaves a batch without a facet row explicitly empty", () => {
    const view = toMembersView(
      refined("failed"),
      unavailablePool,
      membersNow,
      projectEnrichmentFacet(enrichmentFacetsFixture({ batches: [] })),
    );
    expect(
      view.batches.status === "available"
        ? view.batches.value[0]?.enrichment
        : undefined,
    ).toBeNull();
  });
});

describe("Members Attention tag and bounce acknowledgement", () => {
  const bounced = (index: number) =>
    memberFixture(index, { status: "blocked", blockedReason: "email_bounced" });
  function launched(
    rows: Parameters<typeof membersSnapshot>[0],
    acknowledgement?: CampaignMembersSnapshot["bounceAcknowledgement"],
    archived = false,
  ) {
    const snapshot = membersSnapshot(
      rows,
      acknowledgement === undefined
        ? {}
        : { bounceAcknowledgement: acknowledgement },
    );
    return toMembersView(
      {
        ...snapshot,
        base: {
          ...snapshot.base,
          campaignStatus: "launched",
          roleArchived: archived,
        },
      },
      unavailablePool,
      membersNow,
      null,
    );
  }
  const token = "9".repeat(64);

  it("offers the rendered token while unacknowledged bounces are the only reason", () => {
    expect(launched([bounced(1), bounced(2)]).summary).toMatchObject({
      kind: "members",
      phase: "attention",
      acknowledgeBouncesToken: token,
    });
  });

  it("keeps Attention without the control while a blocked member exists", () => {
    expect(
      launched([
        bounced(1),
        memberFixture(2, { status: "blocked", blockedReason: "suppressed" }),
      ]).summary,
    ).toMatchObject({ phase: "attention", acknowledgeBouncesToken: null });
  });

  it("keeps Attention without the control while a failed member exists", () => {
    const snapshot = membersSnapshot([bounced(1), memberFixture(2)]);
    const view = toMembersView(
      {
        ...snapshot,
        buckets: { ...snapshot.buckets, still_finding: 0, failed: 1 },
      },
      unavailablePool,
      membersNow,
      null,
    );
    expect(view.summary).toMatchObject({
      phase: "attention",
      acknowledgeBouncesToken: null,
    });
  });

  it("falls through to In Outreach once every bounce is acknowledged", () => {
    expect(
      launched([bounced(1), bounced(2)], {
        kind: "available",
        value: { acknowledgedCount: 2, unacknowledgedCount: 0, token: null },
      }).summary,
    ).toMatchObject({ phase: "live", acknowledgeBouncesToken: null });
  });

  it("returns with the control for a bounce after the acknowledgement", () => {
    expect(
      launched([bounced(1), bounced(2), bounced(3)], {
        kind: "available",
        value: { acknowledgedCount: 2, unacknowledgedCount: 1, token },
      }).summary,
    ).toMatchObject({ phase: "attention", acknowledgeBouncesToken: token });
  });

  it("shows the tag without the control when the acknowledgement is unreadable", () => {
    expect(
      launched([bounced(1)], { kind: "unavailable" }).summary,
    ).toMatchObject({ phase: "attention", acknowledgeBouncesToken: null });
  });

  it("has no tag and no control without bounces", () => {
    expect(
      launched([memberFixture(1, { status: "enrolled" })]).summary,
    ).toMatchObject({ acknowledgeBouncesToken: null });
    expect(
      launched([memberFixture(1, { status: "enrolled" })]).summary,
    ).not.toMatchObject({ phase: "attention" });
  });

  it("shows only the archived summary for an archived Role", () => {
    expect(launched([bounced(1)], undefined, true).summary).toEqual({
      kind: "archived",
      total: 1,
    });
  });
});
