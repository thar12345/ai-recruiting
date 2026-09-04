import { describe, expect, it, vi } from "vitest";

import {
  pauseCampaign,
  resumeCampaign,
  setCampaignClientReview,
  type CampaignReviewPort,
  type PauseCampaignPortResult,
  type ResumeCampaignPortResult,
  type SetCampaignClientReviewPortResult,
} from "../src/index.js";

const actorMemberId = "11111111-1111-4111-8111-111111111111";
const actorAuthUserId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const campaignId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";
const correlationId = "66666666-6666-4666-8666-666666666666";

function port(
  overrides: Partial<{
    pause: PauseCampaignPortResult;
    resume: ResumeCampaignPortResult;
    review: SetCampaignClientReviewPortResult;
  }> = {},
): CampaignReviewPort {
  return Object.freeze({
    pauseCampaign: vi.fn().mockResolvedValue(
      overrides.pause ?? {
        campaignId,
        lockVersion: BigInt(5),
        outcome: "paused",
      },
    ),
    resumeCampaign: vi.fn().mockResolvedValue(
      overrides.resume ?? {
        campaignId,
        clientReviewedVersionId: versionId,
        launchedVersionId: versionId,
        lockVersion: BigInt(6),
        outcome: "resumed",
      },
    ),
    setCampaignClientReview: vi.fn().mockResolvedValue(
      overrides.review ?? {
        campaignId,
        clientReviewedAt: new Date("2026-09-04T12:00:00.000Z"),
        clientReviewedByName: "Sam Whitfield",
        clientReviewedVersionId: versionId,
        lockVersion: BigInt(5),
        outcome: "reviewed",
      },
    ),
  });
}

const reviewCommand = Object.freeze({
  actorAuthUserId,
  actorMemberId,
  correlationId,
  expectedLockVersion: BigInt(4),
  expectedVersionId: versionId,
  reviewed: true,
  roleId,
});

const pauseCommand = Object.freeze({
  actorAuthUserId,
  actorMemberId,
  campaignId,
  correlationId,
  expectedLockVersion: BigInt(4),
});

const resumeCommand = Object.freeze({
  ...pauseCommand,
  clientReviewed: true,
  expectedVersionId: versionId,
});

describe("setCampaignClientReview", () => {
  it("returns the attestation the command wrote", async () => {
    expect(await setCampaignClientReview(port(), reviewCommand)).toStrictEqual({
      campaignId,
      lockVersion: BigInt(5),
      ok: true,
      outcome: "reviewed",
      reviewedAt: new Date("2026-09-04T12:00:00.000Z"),
      reviewedByName: "Sam Whitfield",
      reviewedVersionId: versionId,
    });
  });

  it("maps every refusal onto a code the screen can name", async () => {
    const cases = [
      ["actor_forbidden", "campaign_review_forbidden"],
      ["role_not_found", "role_not_found"],
      ["campaign_not_found", "campaign_not_found"],
      ["campaign_archived", "campaign_archived"],
      ["campaign_live", "campaign_live"],
      ["sequence_not_sendable", "sequence_not_sendable"],
      ["conflict", "campaign_review_conflict"],
      ["invalid_request", "campaign_review_invalid"],
    ] as const;

    for (const [outcome, code] of cases) {
      const result = await setCampaignClientReview(
        port({
          review: {
            campaignId: null,
            clientReviewedAt: null,
            clientReviewedByName: null,
            clientReviewedVersionId: null,
            lockVersion: null,
            outcome,
          },
        }),
        reviewCommand,
      );
      expect(result.ok, outcome).toBe(false);
      expect(result.ok ? null : result.error.code, outcome).toBe(code);
    }
  });

  it("refuses a success row that carries only half the campaign's facts", async () => {
    const result = await setCampaignClientReview(
      port({
        review: {
          campaignId: null,
          clientReviewedAt: null,
          clientReviewedByName: null,
          clientReviewedVersionId: null,
          lockVersion: null,
          outcome: "reviewed",
        },
      }),
      reviewCommand,
    );
    expect(result.ok ? null : result.error.code).toBe(
      "campaign_review_invalid",
    );
  });
});

describe("pauseCampaign", () => {
  it("returns the campaign it stopped", async () => {
    expect(await pauseCampaign(port(), pauseCommand)).toStrictEqual({
      campaignId,
      lockVersion: BigInt(5),
      ok: true,
    });
  });

  it("says a campaign that is not live has nothing to pause", async () => {
    const result = await pauseCampaign(
      port({
        pause: {
          campaignId,
          lockVersion: BigInt(4),
          outcome: "not_launched",
        },
      }),
      pauseCommand,
    );
    expect(result.ok ? null : result.error.code).toBe("campaign_not_launched");
  });
});

describe("resumeCampaign", () => {
  it("returns the version now launched", async () => {
    expect(await resumeCampaign(port(), resumeCommand)).toStrictEqual({
      campaignId,
      launchedVersionId: versionId,
      lockVersion: BigInt(6),
      ok: true,
    });
  });

  it("maps every refusal onto a code the screen can name", async () => {
    const cases = [
      ["actor_forbidden", "campaign_review_forbidden"],
      ["campaign_not_found", "campaign_not_found"],
      ["not_paused", "campaign_not_paused"],
      ["client_review_required", "client_review_required"],
      ["sequence_not_sendable", "sequence_not_sendable"],
      ["conflict", "campaign_review_conflict"],
      ["invalid_request", "campaign_review_invalid"],
    ] as const;

    for (const [outcome, code] of cases) {
      const result = await resumeCampaign(
        port({
          resume: {
            campaignId: null,
            clientReviewedVersionId: null,
            launchedVersionId: null,
            lockVersion: null,
            outcome,
          },
        }),
        resumeCommand,
      );
      expect(result.ok, outcome).toBe(false);
      expect(result.ok ? null : result.error.code, outcome).toBe(code);
    }
  });
});
