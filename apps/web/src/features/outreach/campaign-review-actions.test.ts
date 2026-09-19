// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  campaignReleaseRuntimeAvailable: true,
  close: vi.fn(),
  createDatabase: vi.fn(),
  pauseCampaign: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  resumeCampaign: vi.fn(),
  revalidatePath: vi.fn(),
  setCampaignClientReview: vi.fn(),
}));

vi.mock("@/features/outreach/campaign-runtime-availability.server", () => ({
  campaignReleaseRuntimeAvailable: () => mocks.campaignReleaseRuntimeAvailable,
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { idleCampaignReviewState } from "./campaign-review-action-state";
import {
  pauseCampaignAction,
  resumeCampaignAction,
  setCampaignClientReviewAction,
} from "./campaign-review-actions";

/**
 * The application command runs for real; only the database door and the
 * Next.js boundaries are faked. What is asserted is that each outcome the
 * protected function can answer reaches the card as the sentence it deserves,
 * and that the pointers the CPL saw are the ones the command is fenced on.
 */

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const campaignId = "00000000-0000-4000-8000-000000000401";
const versionId = "00000000-0000-4000-8000-000000000501";

function reviewForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    lockVersion: "4",
    reviewed: "true",
    roleId,
    versionId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function pauseForm(overrides: Readonly<Record<string, string>> = {}): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    campaignId,
    lockVersion: "4",
    roleId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function resumeForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    campaignId,
    clientReviewed: "true",
    lockVersion: "4",
    roleId,
    versionId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("the client-review commands", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockReset();
    mocks.pauseCampaign.mockReset();
    mocks.resumeCampaign.mockReset();
    mocks.setCampaignClientReview.mockReset();
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      pauseCampaign: mocks.pauseCampaign,
      resumeCampaign: mocks.resumeCampaign,
      setCampaignClientReview: mocks.setCampaignClientReview,
    });
  });

  it("records the tick against the exact version the CPL read", async () => {
    mocks.setCampaignClientReview.mockResolvedValue({
      campaignId,
      clientReviewedAt: new Date("2026-09-04T12:00:00.000Z"),
      clientReviewedByName: "Sam Whitfield",
      clientReviewedVersionId: versionId,
      lockVersion: BigInt(5),
      outcome: "reviewed",
    });

    const result = await setCampaignClientReviewAction(
      idleCampaignReviewState,
      reviewForm(),
    );

    expect(result).toEqual({ code: "reviewed", status: "success" });
    expect(mocks.setCampaignClientReview).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLockVersion: BigInt(4),
        expectedVersionId: versionId,
        reviewed: true,
        roleId,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("posts a withdrawal that clears all three columns together", async () => {
    mocks.setCampaignClientReview.mockResolvedValue({
      campaignId,
      clientReviewedAt: null,
      clientReviewedByName: null,
      clientReviewedVersionId: null,
      lockVersion: BigInt(5),
      outcome: "withdrawn",
    });

    const result = await setCampaignClientReviewAction(
      idleCampaignReviewState,
      reviewForm({ reviewed: "false" }),
    );

    expect(result).toEqual({ code: "withdrawn", status: "success" });
    expect(mocks.setCampaignClientReview).toHaveBeenCalledWith(
      expect.objectContaining({ reviewed: false }),
    );
  });

  it("says the campaign is live rather than pretending the tick moved", async () => {
    mocks.setCampaignClientReview.mockResolvedValue({
      campaignId,
      clientReviewedAt: null,
      clientReviewedByName: null,
      clientReviewedVersionId: null,
      lockVersion: BigInt(4),
      outcome: "campaign_live",
    });

    expect(
      await setCampaignClientReviewAction(
        idleCampaignReviewState,
        reviewForm(),
      ),
    ).toEqual({ code: "campaign-live", status: "error" });
  });

  it("reports a save that landed first as a conflict", async () => {
    mocks.setCampaignClientReview.mockResolvedValue({
      campaignId,
      clientReviewedAt: null,
      clientReviewedByName: null,
      clientReviewedVersionId: null,
      lockVersion: BigInt(6),
      outcome: "conflict",
    });

    expect(
      await setCampaignClientReviewAction(
        idleCampaignReviewState,
        reviewForm(),
      ),
    ).toEqual({ code: "conflict", status: "error" });
  });

  it("sends a Member who may not act on the Role to the door", async () => {
    mocks.setCampaignClientReview.mockResolvedValue({
      campaignId: null,
      clientReviewedAt: null,
      clientReviewedByName: null,
      clientReviewedVersionId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
    });

    await setCampaignClientReviewAction(idleCampaignReviewState, reviewForm());
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("refuses a form carrying a field the action does not expect", async () => {
    const form = reviewForm();
    form.set("campaignId", campaignId);

    expect(
      await setCampaignClientReviewAction(idleCampaignReviewState, form),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.setCampaignClientReview).not.toHaveBeenCalled();
  });

  it("reports a database that cannot answer without claiming anything changed", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("unreachable");
    });

    expect(
      await setCampaignClientReviewAction(
        idleCampaignReviewState,
        reviewForm(),
      ),
    ).toEqual({ code: "unavailable", status: "error" });
  });
});

describe("pausing and resuming", () => {
  beforeEach(() => {
    mocks.campaignReleaseRuntimeAvailable = true;
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockReset();
    mocks.pauseCampaign.mockReset();
    mocks.resumeCampaign.mockReset();
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      pauseCampaign: mocks.pauseCampaign,
      resumeCampaign: mocks.resumeCampaign,
      setCampaignClientReview: mocks.setCampaignClientReview,
    });
  });

  it("refuses resume before opening the database while campaign execution is unavailable", async () => {
    mocks.campaignReleaseRuntimeAvailable = false;
    mocks.createDatabase.mockReset();

    await expect(
      resumeCampaignAction(idleCampaignReviewState, resumeForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.pauseCampaign).not.toHaveBeenCalled();
    expect(mocks.resumeCampaign).not.toHaveBeenCalled();
  });

  it("records a fenced pause while positive sending release is unavailable", async () => {
    mocks.campaignReleaseRuntimeAvailable = false;
    mocks.pauseCampaign.mockResolvedValue({
      campaignId,
      lockVersion: BigInt(5),
      outcome: "paused",
    });

    await expect(
      pauseCampaignAction(idleCampaignReviewState, pauseForm()),
    ).resolves.toEqual({ code: "paused", status: "success" });
    expect(mocks.pauseCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
        campaignId,
        expectedLockVersion: BigInt(4),
      }),
    );
    expect(mocks.resumeCampaign).not.toHaveBeenCalled();
  });

  it("pauses against the lock version the card was rendered with", async () => {
    mocks.pauseCampaign.mockResolvedValue({
      campaignId,
      lockVersion: BigInt(5),
      outcome: "paused",
    });

    expect(
      await pauseCampaignAction(idleCampaignReviewState, pauseForm()),
    ).toEqual({ code: "paused", status: "success" });
    expect(mocks.pauseCampaign).toHaveBeenCalledWith(
      expect.objectContaining({ campaignId, expectedLockVersion: BigInt(4) }),
    );
  });

  it("says there is nothing to pause when the campaign is not live", async () => {
    mocks.pauseCampaign.mockResolvedValue({
      campaignId,
      lockVersion: BigInt(4),
      outcome: "not_launched",
    });

    expect(
      await pauseCampaignAction(idleCampaignReviewState, pauseForm()),
    ).toEqual({ code: "not-launched", status: "error" });
  });

  it("resumes carrying the attestation for the version going live", async () => {
    mocks.resumeCampaign.mockResolvedValue({
      campaignId,
      clientReviewedVersionId: versionId,
      launchedVersionId: versionId,
      lockVersion: BigInt(6),
      outcome: "resumed",
    });

    expect(
      await resumeCampaignAction(idleCampaignReviewState, resumeForm()),
    ).toEqual({ code: "resumed", status: "success" });
    expect(mocks.resumeCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId,
        clientReviewed: true,
        expectedLockVersion: BigInt(4),
        expectedVersionId: versionId,
      }),
    );
  });

  it("refuses to resume onto copy nobody attested", async () => {
    mocks.resumeCampaign.mockResolvedValue({
      campaignId,
      clientReviewedVersionId: null,
      launchedVersionId: null,
      lockVersion: BigInt(4),
      outcome: "client_review_required",
    });

    expect(
      await resumeCampaignAction(
        idleCampaignReviewState,
        resumeForm({ clientReviewed: "false" }),
      ),
    ).toEqual({ code: "client-review-required", status: "error" });
    expect(mocks.resumeCampaign).toHaveBeenCalledWith(
      expect.objectContaining({ clientReviewed: false }),
    );
  });

  it("says a campaign that is not paused has nothing to resume", async () => {
    mocks.resumeCampaign.mockResolvedValue({
      campaignId,
      clientReviewedVersionId: null,
      launchedVersionId: null,
      lockVersion: BigInt(4),
      outcome: "not_paused",
    });

    expect(
      await resumeCampaignAction(idleCampaignReviewState, resumeForm()),
    ).toEqual({ code: "not-paused", status: "error" });
  });
});
