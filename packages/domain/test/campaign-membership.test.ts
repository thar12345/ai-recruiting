import { describe, expect, it } from "vitest";

import {
  campaignMemberBlockedReasons,
  campaignMembershipStatuses,
  campaignMembershipSelectionIsCoherent,
  canonicalCampaignPublicationSelection,
  checksumCampaignPublicationSelection,
  countCampaignMemberBuckets,
  parseCampaignMembershipState,
  parseCampaignPublicationExclusionsV1,
  parseCampaignPublicationRequest,
  projectCampaignMemberBucket,
  type CampaignMembershipState,
} from "../src/index.js";

const roleId = "11111111-1111-4111-8111-111111111111";
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const key = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const request = { roleId, candidacyIds: [first, second], idempotencyKey: key };

describe("publication identity and exclusions", () => {
  it("canonicalizes casing/order and pins SHA-256 to compact sorted UUID JSON", async () => {
    const parsed = parseCampaignPublicationRequest({
      ...request,
      candidacyIds: [second.toUpperCase(), first],
    });
    expect(parsed).toEqual(request);
    const canonical = `["${first}","${second}"]`;
    expect(canonicalCampaignPublicationSelection(request)).toBe(canonical);
    // Fixed SHA-256 vector computed independently from the literal UTF-8 bytes.
    expect(await checksumCampaignPublicationSelection(request)).toBe(
      "6c9a13d6cc6c4a9a995c78ff6e24cbab236edc7ef37c6ec5e0291c7f82f14804",
    );
    expect(
      await checksumCampaignPublicationSelection({
        ...request,
        idempotencyKey: second,
      }),
    ).toBe(await checksumCampaignPublicationSelection(request));
    expect(
      await checksumCampaignPublicationSelection({
        ...request,
        candidacyIds: [first],
      }),
    ).not.toBe(await checksumCampaignPublicationSelection(request));
  });

  it.each([
    null,
    [],
    {},
    { ...request, selectedAll: true },
    { ...request, candidacyIds: [] },
    { ...request, candidacyIds: [first, first.toUpperCase()] },
    { ...request, candidacyIds: ["not-a-uuid"] },
    { ...request, candidacyIds: Array.from({ length: 501 }, () => first) },
    { ...request, idempotencyKey: "" },
    { ...request, roleId: "foreign" },
  ])("refuses malformed or ambiguous request %#", (input) => {
    expect(parseCampaignPublicationRequest(input)).toBeNull();
  });

  it("accepts exactly 500 distinct IDs, without silently deduplicating a selection", () => {
    const ids = Array.from(
      { length: 500 },
      (_, n) =>
        `${n.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`,
    );
    expect(
      parseCampaignPublicationRequest({ ...request, candidacyIds: ids })
        ?.candidacyIds,
    ).toHaveLength(500);
  });

  it("requires canonical schema-tagged exclusions and closed reasons", () => {
    const excluded = [{ candidacyId: first, reason: "suppressed" }];
    expect(
      parseCampaignPublicationExclusionsV1({ schemaVersion: 1, excluded }),
    ).toEqual({ schemaVersion: 1, excluded });
    for (const value of [
      excluded,
      { schemaVersion: 2, excluded },
      { schemaVersion: 1, excluded, names: [] },
      {
        schemaVersion: 1,
        excluded: [{ ...excluded[0], reason: "foreign_role" }],
      },
      { schemaVersion: 1, excluded: [...excluded, ...excluded] },
      {
        schemaVersion: 1,
        excluded: [{ ...excluded[0], fullName: "Synthetic Person" }],
      },
    ])
      expect(parseCampaignPublicationExclusionsV1(value)).toBeNull();
  });
});

describe("membership coherence and truthful summary", () => {
  it("keeps the six statuses/five reasons closed and refuses missing blocked reasons", () => {
    expect(campaignMembershipStatuses).toHaveLength(6);
    expect(campaignMemberBlockedReasons).toHaveLength(5);
    expect(
      parseCampaignMembershipState({ status: "blocked", blockedReason: null }),
    ).toBeNull();
    expect(
      parseCampaignMembershipState({
        status: "published",
        blockedReason: null,
      }),
    ).toBeNull();
    expect(
      parseCampaignMembershipState({
        status: "blocked",
        blockedReason: "complaint",
      }),
    ).toBeNull();
    expect(
      parseCampaignMembershipState({
        status: "email_eligible",
        blockedReason: null,
        sends: 1,
      }),
    ).toBeNull();
    expect(
      campaignMembershipSelectionIsCoherent(
        { status: "blocked", blockedReason: "email_bounced" },
        first,
        null,
      ),
    ).toBe(false);
    expect(
      campaignMembershipSelectionIsCoherent(
        { status: "blocked", blockedReason: "email_bounced" },
        null,
        null,
      ),
    ).toBe(true);
    expect(
      campaignMembershipSelectionIsCoherent(
        { status: "blocked", blockedReason: "suppressed" },
        first,
        null,
      ),
    ).toBe(true);
    expect(
      campaignMembershipSelectionIsCoherent(
        { status: "email_eligible", blockedReason: null },
        null,
        null,
      ),
    ).toBe(false);
    expect(
      campaignMembershipSelectionIsCoherent(
        { status: "linkedin_only", blockedReason: null },
        null,
        "2026-09-06T12:00:00Z",
      ),
    ).toBe(true);
  });

  function project(
    member: CampaignMembershipState,
    enrichment: unknown = null,
    sending: unknown = null,
    campaignStatus: "draft" | "launched" = "launched",
  ) {
    return projectCampaignMemberBucket({
      member,
      enrichment,
      sending,
      campaignStatus,
    });
  }

  it("preserves stored pending truth without inventing a failure from a missing facet", () => {
    expect(
      project({ status: "pending_enrichment", blockedReason: null }),
    ).toEqual({ bucket: "still_finding", refinement: "unavailable" });
    expect(
      project(
        { status: "pending_enrichment", blockedReason: null },
        { baseStatus: "pending_enrichment", bucket: "failed" },
      ),
    ).toEqual({ bucket: "failed", refinement: "available" });
    expect(
      project(
        { status: "pending_enrichment", blockedReason: null },
        { baseStatus: "completed", bucket: "failed" },
      ).bucket,
    ).toBe("status_unavailable");
  });

  it("never infers a sending outcome from missing, unknown or incompatible detail", () => {
    const member = { status: "enrolled", blockedReason: null } as const;
    for (const facet of [
      null,
      { baseStatus: "enrolled", bucket: "new_provider_state" },
      { baseStatus: "completed", bucket: "replied" },
      { baseStatus: "enrolled", bucket: "replied" },
      { baseStatus: "enrolled", bucket: "in_sequence", raw: "unexpected" },
    ])
      expect(project(member, null, facet).bucket).toBe("status_unavailable");
    expect(
      project(
        { status: "email_eligible", blockedReason: null },
        null,
        null,
        "draft",
      ).bucket,
    ).toBe("email_eligible");
    expect(
      project({ status: "email_eligible", blockedReason: null }).bucket,
    ).toBe("status_unavailable");
    expect(
      project({ status: "completed", blockedReason: null }, null, {
        baseStatus: "completed",
        bucket: "replied",
      }).bucket,
    ).toBe("replied");
  });

  it("counts each membership exactly once and distinguishes bounce from LinkedIn-only", () => {
    const rows = [
      {
        membershipId: first,
        projection: project({
          status: "blocked",
          blockedReason: "email_bounced",
        }),
      },
      {
        membershipId: second,
        projection: project({ status: "linkedin_only", blockedReason: null }),
      },
      {
        membershipId: key,
        projection: project({ status: "enrolled", blockedReason: null }),
      },
    ];
    const counts = countCampaignMemberBuckets(rows);
    expect(counts.bounced).toBe(1);
    expect(counts.linkedin_only).toBe(1);
    expect(counts.status_unavailable).toBe(1);
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(
      rows.length,
    );
    expect(() => countCampaignMemberBuckets([...rows, rows[0]!])).toThrow(
      "duplicate",
    );
    expect(Object.values(countCampaignMemberBuckets([]))).toEqual(
      Array(12).fill(0),
    );
  });
});
