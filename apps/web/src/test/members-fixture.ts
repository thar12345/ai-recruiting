import type {
  CampaignMemberRow,
  CampaignMembersSnapshot,
} from "@provena/application";
import {
  countCampaignMemberBuckets,
  projectCampaignMemberBucket,
} from "@provena/domain";

export const membersRoleId = "00000000-0000-4000-8000-000000000301";
export const membersBatchId = "00000000-0000-4000-8000-000000000401";
export const membersNow = new Date("2026-09-07T12:00:00.000Z");

export function memberFixture(
  index: number,
  overrides: Partial<CampaignMemberRow> = {},
): CampaignMemberRow {
  const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  return {
    membershipId: id,
    candidacyId: id,
    personId: id,
    status: "pending_enrichment",
    blockedReason: null,
    fullName: `Synthetic candidate ${index}`,
    currentTitle: "Engineer",
    currentCompanyName: "Synthetic Company",
    publishedAt: new Date("2026-09-07T11:40:00.000Z"),
    enrichmentCompletedAt: null,
    linkedinOnlyAt: null,
    batchId: membersBatchId,
    batchConfirmedAt: new Date("2026-09-07T11:40:00.000Z"),
    exportedAt: null,
    otherRoleTitle: null,
    ...overrides,
  };
}

export function membersSnapshot(
  rows: readonly CampaignMemberRow[] = [memberFixture(1)],
  overrides: Partial<CampaignMembersSnapshot> = {},
): CampaignMembersSnapshot {
  const statusCounts = {
    pending_enrichment: 0,
    email_eligible: 0,
    linkedin_only: 0,
    blocked: 0,
    enrolled: 0,
    completed: 0,
  };
  for (const row of rows) statusCounts[row.status] += 1;
  const buckets = countCampaignMemberBuckets(
    rows.map((row) => ({
      membershipId: row.membershipId,
      projection: projectCampaignMemberBucket({
        member: { status: row.status, blockedReason: row.blockedReason },
        campaignStatus: "ready",
        enrichment: null,
        sending: null,
      }),
    })),
  );
  return {
    base: {
      companyId: "00000000-0000-4000-8000-000000000201",
      roleId: membersRoleId,
      campaignId: "00000000-0000-4000-8000-000000000501",
      campaignStatus: "ready",
      roleArchived: false,
      rows,
      summary: {
        statusCounts,
        totalMembers: rows.length,
        offset: 0,
        limit: 50,
        pageCount: Math.ceil(rows.length / 50),
      },
    },
    batches: {
      kind: "available",
      value: [
        {
          batchId: membersBatchId,
          confirmedAt: new Date("2026-09-07T11:40:00.000Z"),
          publishedByName: "Synthetic Member",
          publishedCount: rows.length,
          exclusions: { schemaVersion: 1, excluded: [] },
          excludedNames: [],
          statusCounts,
          dismissed: false,
        },
      ],
    },
    exports: { kind: "unavailable" },
    enrichment: { kind: "unavailable" },
    sending: { kind: "unavailable" },
    buckets,
    ...overrides,
  };
}
