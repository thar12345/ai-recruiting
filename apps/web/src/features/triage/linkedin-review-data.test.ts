// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadLinkedInReplyQuarantineDetail: vi.fn(),
  loadLinkedInReplyQuarantines: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => vi.fn(),
}));

import {
  loadLinkedInReviewDetailData,
  loadLinkedInReviewListData,
} from "./linkedin-review-data";

const actor = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
};
const observationId = "33333333-3333-4333-8333-333333333333";
const at = "2026-11-23T09:00:00.000000+00:00";
const choice = {
  candidacyId: "44444444-4444-4444-8444-444444444444",
  candidateName: "Priya Shah",
  companyId: "55555555-5555-4555-8555-555555555555",
  companyName: "Warp",
  enrollmentId: "66666666-6666-4666-8666-666666666666",
  enrollmentStatus: "active",
  roleId: "77777777-7777-4777-8777-777777777777",
  roleTitle: "Staff Engineer",
};
const row = {
  candidateName: "Priya Shah",
  choices: [choice],
  companyId: choice.companyId,
  companyName: "Warp",
  contentAvailable: true,
  observationId,
  occurredAt: at,
  reasonCode: "direction_unproven",
  reducedAt: at,
  roleId: choice.roleId,
  roleTitle: "Staff Engineer",
  version: 1,
} as const;
const detail = {
  body: "Sounds good, call me.",
  choices: [choice],
  companyId: choice.companyId,
  companyName: "Warp",
  contentAvailable: true,
  observationId,
  occurredAt: at,
  outcome: "loaded",
  reasonCode: "reduction_failed",
  roleId: choice.roleId,
  roleTitle: "Staff Engineer",
  version: 1,
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: actor.actorAuthUserId,
    id: actor.actorMemberId,
  });
});

describe("loadLinkedInReviewListData", () => {
  it("asks for the list's own scope and filters, and never carries a body", async () => {
    mocks.loadLinkedInReplyQuarantines.mockResolvedValue({
      outcome: "loaded",
      rows: [row],
      truncated: true,
    });
    const data = await loadLinkedInReviewListData({
      companyId: choice.companyId,
      roleId: null,
      scope: "my_roles",
    });
    expect(mocks.loadLinkedInReplyQuarantines).toHaveBeenCalledWith({
      actor,
      companyId: choice.companyId,
      limit: 50,
      roleId: null,
      scope: "my_roles",
    });
    expect(data).toEqual({
      status: "ready",
      view: {
        rows: [
          {
            candidateName: "Priya Shah",
            choiceCount: 1,
            companyName: "Warp",
            observationId,
            occurredAt: at,
            reasonCode: "direction_unproven",
            roleTitle: "Staff Engineer",
          },
        ],
        truncated: true,
      },
    });
    expect(JSON.stringify(data)).not.toContain("Sounds good");
    expect(mocks.loadLinkedInReplyQuarantineDetail).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("draws a refusal or a failure as unavailable, never as none", async () => {
    mocks.loadLinkedInReplyQuarantines.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    expect(
      await loadLinkedInReviewListData({
        companyId: null,
        roleId: null,
        scope: "all_roles",
      }),
    ).toMatchObject({ status: "unavailable" });
    mocks.loadLinkedInReplyQuarantines.mockRejectedValue(new Error("private"));
    expect(
      await loadLinkedInReviewListData({
        companyId: null,
        roleId: null,
        scope: "all_roles",
      }),
    ).toMatchObject({ status: "unavailable" });
  });
});

describe("loadLinkedInReviewDetailData", () => {
  it("draws the panel from the detail read alone", async () => {
    mocks.loadLinkedInReplyQuarantineDetail.mockResolvedValue(detail);
    expect(await loadLinkedInReviewDetailData(observationId)).toEqual({
      status: "ready",
      view: {
        body: "Sounds good, call me.",
        choices: [
          {
            candidateName: "Priya Shah",
            companyName: "Warp",
            enrollmentId: choice.enrollmentId,
            roleTitle: "Staff Engineer",
          },
        ],
        companyName: "Warp",
        observationId,
        occurredAt: at,
        reasonCode: "reduction_failed",
        roleTitle: "Staff Engineer",
        version: 1,
      },
    });
    expect(mocks.loadLinkedInReplyQuarantineDetail).toHaveBeenCalledWith({
      actor,
      observationId,
    });
    // Reviews beyond the newest pending page open too: no list is consulted.
    expect(mocks.loadLinkedInReplyQuarantines).not.toHaveBeenCalled();
  });

  it.each(["not_found", "invalid_request"])(
    "is not found when the detail answers %s",
    async (outcome) => {
      mocks.loadLinkedInReplyQuarantineDetail.mockResolvedValue({ outcome });
      expect(await loadLinkedInReviewDetailData(observationId)).toEqual({
        status: "not_found",
      });
    },
  );

  it("is unavailable when the detail is refused or fails", async () => {
    mocks.loadLinkedInReplyQuarantineDetail.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    expect(await loadLinkedInReviewDetailData(observationId)).toMatchObject({
      status: "unavailable",
    });
    mocks.loadLinkedInReplyQuarantineDetail.mockRejectedValue(new Error("x"));
    expect(await loadLinkedInReviewDetailData(observationId)).toMatchObject({
      status: "unavailable",
    });
  });

  it("draws redacted or non-text content as unavailable rather than empty", async () => {
    mocks.loadLinkedInReplyQuarantineDetail.mockResolvedValue({
      ...detail,
      body: null,
      contentAvailable: false,
    });
    expect(await loadLinkedInReviewDetailData(observationId)).toMatchObject({
      status: "ready",
      view: { body: null },
    });
  });
});
