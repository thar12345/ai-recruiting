import { describe, expect, it, vi } from "vitest";

import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";
import {
  createRoleContactCountsRepository,
  createSendingMemberFacetsRepository,
} from "../src/sending-member-facets-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  campaignId: id(3),
  pageMembershipIds: [] as string[],
};
const result = {
  outcome: "loaded",
  schemaVersion: 1,
  companyId: id(4),
  roleId: id(5),
  campaignId: id(3),
  observedAt: "2026-09-10T12:00:00.000Z",
  pageMembershipIds: [],
  members: [],
  summaryMembers: [],
  summary: {
    unmatchedReplyCount: 4,
    pendingAttributionCount: 0,
    pendingHandoffCount: 0,
    identityConflictCount: 0,
    notSendingReason: null,
  },
};

describe("same-handle Sending member facet repository", () => {
  it("refuses a legacy page-only response from the complete-summary door", async () => {
    const legacy: Partial<typeof result> = { ...result };
    delete legacy.summaryMembers;
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      { result: legacy },
    ]);
    expect(
      await createSendingMemberFacetsRepository(
        execute,
      ).loadMemberSendingFacets(query),
    ).toEqual({ kind: "unavailable" });
  });

  it("uses one protected four-argument read and retains summary on an empty page", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      { result },
    ]);
    await expect(
      createSendingMemberFacetsRepository(execute).loadMemberSendingFacets(
        query,
      ),
    ).resolves.toMatchObject({
      kind: "available",
      value: { members: [], summary: { unmatchedReplyCount: 4 } },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      [],
    ]);
    expect(vi.mocked(execute).mock.calls[0]?.[0].join("?")).toMatch(
      /private\.load_member_sending_facets_with_summary\(/u,
    );
  });

  it.each([
    { ...query, pageMembershipIds: [id(10), id(10)] },
    { ...query, pageMembershipIds: ["not-a-uuid"] },
    { ...query, actorAuthUserId: "not-a-uuid" },
  ])("refuses invalid protected scope before SQL %#", async (value) => {
    const execute: CampaignPublicationQueryExecutor = vi.fn();
    await expect(
      createSendingMemberFacetsRepository(execute).loadMemberSendingFacets(
        value,
      ),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("preserves serialization failures for the snapshot owner", async () => {
    const failure = { code: "40001" };
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => {
      throw failure;
    });
    await expect(
      createSendingMemberFacetsRepository(execute).loadMemberSendingFacets(
        query,
      ),
    ).rejects.toBe(failure);
  });

  it("turns ordinary SQL and malformed payload failures into unavailable", async () => {
    const missing: CampaignPublicationQueryExecutor = vi.fn(async () => {
      throw { code: "42883" };
    });
    await expect(
      createSendingMemberFacetsRepository(missing).loadMemberSendingFacets(
        query,
      ),
    ).resolves.toEqual({ kind: "unavailable" });
    const malformed: CampaignPublicationQueryExecutor = vi.fn(async () => [
      { result: { ...result, campaignId: id(99) } },
    ]);
    await expect(
      createSendingMemberFacetsRepository(malformed).loadMemberSendingFacets(
        query,
      ),
    ).resolves.toEqual({ kind: "unavailable" });
  });
});

describe("confirmed Role contact count repository", () => {
  it("uses one exact protected read and fails closed on foreign scope", async () => {
    const execute: CampaignPublicationQueryExecutor = vi.fn(async () => [
      {
        result: {
          outcome: "loaded",
          roleId: id(5),
          contactedCount: 7,
          inSequenceCount: 3,
        },
      },
    ]);
    const repository = createRoleContactCountsRepository(execute);
    await expect(
      repository.loadRoleContactCounts({
        actorMemberId: id(1),
        actorAuthUserId: id(2),
        roleId: id(5),
      }),
    ).resolves.toEqual({
      roleId: id(5),
      contactedCount: 7,
      inSequenceCount: 3,
    });
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(5),
    ]);
    await expect(
      repository.loadRoleContactCounts({
        actorMemberId: id(1),
        actorAuthUserId: id(2),
        roleId: "bad",
      }),
    ).resolves.toBeNull();
    expect(execute).toHaveBeenCalledOnce();
  });
});
