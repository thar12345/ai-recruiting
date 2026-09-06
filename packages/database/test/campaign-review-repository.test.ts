import { describe, expect, it, vi } from "vitest";

import {
  createCampaignReviewRepository,
  type CampaignReviewQueryExecutor,
} from "../src/campaign-review-repository.js";

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const campaignId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const correlationId = "55555555-5555-4555-8555-555555555555";
const reviewedAt = new Date("2026-09-04T12:00:00.000Z");
const safeDatabaseError = "The runtime database is unavailable.";

const actor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

function repository(rows: unknown) {
  const execute = vi.fn<CampaignReviewQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createCampaignReviewRepository(
      execute,
      () => new Error(safeDatabaseError),
    ),
  };
}

describe("recording the client-review attestation", () => {
  it("maps a recorded tick with its reviewer and version", async () => {
    const { execute, port } = repository([
      {
        campaignId,
        clientReviewedAt: reviewedAt,
        clientReviewedByName: "Sam Whitfield",
        clientReviewedVersionId: versionId,
        lockVersion: 5n,
        outcome: "reviewed",
      },
    ]);

    expect(
      await port.setCampaignClientReview({
        ...actor,
        correlationId,
        expectedLockVersion: 4n,
        expectedVersionId: versionId,
        reviewed: true,
        roleId,
      }),
    ).toEqual({
      campaignId,
      clientReviewedAt: reviewedAt,
      clientReviewedByName: "Sam Whitfield",
      clientReviewedVersionId: versionId,
      lockVersion: 5n,
      outcome: "reviewed",
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("maps a withdrawal, which carries none of the three columns", async () => {
    const { port } = repository([
      {
        campaignId,
        clientReviewedAt: null,
        clientReviewedByName: null,
        clientReviewedVersionId: null,
        lockVersion: 5n,
        outcome: "withdrawn",
      },
    ]);

    const result = await port.setCampaignClientReview({
      ...actor,
      correlationId,
      expectedLockVersion: 4n,
      expectedVersionId: versionId,
      reviewed: false,
      roleId,
    });
    expect(result.outcome).toBe("withdrawn");
    expect(result.clientReviewedVersionId).toBeNull();
  });

  it("answers role_not_found for an identifier that cannot name a Role", async () => {
    const { execute, port } = repository([]);
    expect(
      (
        await port.setCampaignClientReview({
          ...actor,
          correlationId,
          expectedLockVersion: null,
          expectedVersionId: null,
          reviewed: true,
          roleId: "not-a-uuid",
        })
      ).outcome,
    ).toBe("role_not_found");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses to believe an outcome it cannot describe", async () => {
    const { port } = repository([
      {
        campaignId,
        clientReviewedAt: null,
        clientReviewedByName: null,
        clientReviewedVersionId: null,
        lockVersion: 5n,
        outcome: "recorded",
      },
    ]);

    await expect(
      port.setCampaignClientReview({
        ...actor,
        correlationId,
        expectedLockVersion: null,
        expectedVersionId: versionId,
        reviewed: true,
        roleId,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("pausing and resuming", () => {
  it("maps a pause", async () => {
    const { port } = repository([
      { campaignId, lockVersion: 5n, outcome: "paused" },
    ]);
    expect(
      await port.pauseCampaign({
        ...actor,
        campaignId,
        correlationId,
        expectedLockVersion: 4n,
      }),
    ).toEqual({ campaignId, lockVersion: 5n, outcome: "paused" });
  });

  it("sends the attestation as an object only when there is one", async () => {
    const { execute, port } = repository([
      {
        campaignId,
        clientReviewedVersionId: versionId,
        launchedVersionId: versionId,
        lockVersion: 6n,
        outcome: "resumed",
      },
    ]);

    await port.resumeCampaign({
      ...actor,
      campaignId,
      clientReviewed: true,
      correlationId,
      expectedLockVersion: 5n,
      expectedVersionId: versionId,
    });
    expect(execute.mock.calls[0]).toContain('{"clientReviewed":true}');

    await port.resumeCampaign({
      ...actor,
      campaignId,
      clientReviewed: false,
      correlationId,
      expectedLockVersion: 5n,
      expectedVersionId: versionId,
    });
    expect(execute.mock.calls[1]).toContain(null);
  });

  it("passes the refusal to resume unattested copy through", async () => {
    const { port } = repository([
      {
        campaignId,
        clientReviewedVersionId: null,
        launchedVersionId: null,
        lockVersion: 5n,
        outcome: "client_review_required",
      },
    ]);
    expect(
      (
        await port.resumeCampaign({
          ...actor,
          campaignId,
          clientReviewed: false,
          correlationId,
          expectedLockVersion: 5n,
          expectedVersionId: versionId,
        })
      ).outcome,
    ).toBe("client_review_required");
  });

  it("refuses to send a command whose expected version is not a UUID", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.resumeCampaign({
        ...actor,
        campaignId,
        clientReviewed: true,
        correlationId,
        expectedLockVersion: null,
        expectedVersionId: "not-a-uuid",
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});
