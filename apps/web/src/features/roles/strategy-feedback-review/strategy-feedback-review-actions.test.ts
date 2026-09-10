// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  accept: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  reject: vi.fn(),
  request: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  store: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("./strategy-feedback-review-bridge", () => ({
  strategyFeedbackReviewStore: mocks.store,
}));

import {
  acceptStrategyFeedbackReviewAction,
  rejectStrategyFeedbackReviewAction,
  requestStrategyFeedbackReviewAction,
} from "./strategy-feedback-review-actions";
import { idleStrategyFeedbackReviewActionState } from "./strategy-feedback-review-state";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const fields = {
  baseStrategyVersionId: id(1),
  completionRevisionId: id(2),
  countsChecksum: "a".repeat(64),
  idempotencyKey: id(3),
  roleId: id(4),
  sourcingRunId: id(5),
  strategyRootLockVersion: "7",
};

function form(values: Record<string, string>) {
  const output = new FormData();
  for (const [key, value] of Object.entries(values)) output.set(key, value);
  return output;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({ authUserId: id(6), id: id(7) });
  mocks.request.mockResolvedValue({ outcome: "queued" });
  mocks.accept.mockResolvedValue({ outcome: "accepted" });
  mocks.reject.mockResolvedValue({ outcome: "rejected" });
  mocks.store.mockReturnValue({
    acceptStrategyFeedbackReview: mocks.accept,
    rejectStrategyFeedbackReview: mocks.reject,
    requestStrategyFeedbackReview: mocks.request,
  });
});

describe("Strategy feedback review actions", () => {
  it("queues only an exact bounded review request", async () => {
    await expect(
      requestStrategyFeedbackReviewAction(
        idleStrategyFeedbackReviewActionState,
        form(fields),
      ),
    ).resolves.toEqual({ code: "queued", status: "success" });
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        actorMemberId: id(7),
        baseStrategyVersionId: id(1),
        completionRevisionId: id(2),
        countsChecksum: "a".repeat(64),
        sourcingRunId: id(5),
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${id(4)}/sourcing`,
    );
  });

  it("rejects extra feedback content before opening a database", async () => {
    await expect(
      requestStrategyFeedbackReviewAction(
        idleStrategyFeedbackReviewActionState,
        form({ ...fields, rawFeedback: "do not post corpus text" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [acceptStrategyFeedbackReviewAction, mocks.accept, "accepted"],
    [rejectStrategyFeedbackReviewAction, mocks.reject, "rejected"],
  ] as const)(
    "requires exact confirmation to %s",
    async (action, command, outcome) => {
      const resolution = {
        baseStrategyVersionId: fields.baseStrategyVersionId,
        completionRevisionId: fields.completionRevisionId,
        countsChecksum: fields.countsChecksum,
        idempotencyKey: fields.idempotencyKey,
        roleId: fields.roleId,
        strategyRootLockVersion: fields.strategyRootLockVersion,
        warningAcknowledged: "false",
        confirmed: "true",
        memberReason: "This exact bounded review is correct.",
        reviewChecksum: "b".repeat(64),
        reviewId: id(8),
      };
      await expect(
        action(idleStrategyFeedbackReviewActionState, form(resolution)),
      ).resolves.toEqual({ code: outcome, status: "success" });
      expect(command).toHaveBeenCalledWith(
        expect.objectContaining({ reviewId: id(8) }),
      );

      await expect(
        action(
          idleStrategyFeedbackReviewActionState,
          form({ ...resolution, confirmed: "yes" }),
        ),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    },
  );
});
