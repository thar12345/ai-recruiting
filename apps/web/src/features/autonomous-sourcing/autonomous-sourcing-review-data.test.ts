// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingReviewQueue: vi.fn(),
  loadAutonomousSourcingTargetMarketSignals: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadAutonomousSourcingReviewData } from "./autonomous-sourcing-review-data";
import {
  applicationCard,
  applicationQueue,
  roleId,
  secondResultId,
  resultId,
} from "./autonomous-sourcing-review-test-fixtures";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("loadAutonomousSourcingReviewData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingReviewQueue:
        mocks.loadAutonomousSourcingReviewQueue,
      loadAutonomousSourcingTargetMarketSignals:
        mocks.loadAutonomousSourcingTargetMarketSignals,
    });
    mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
      companies: [],
      outcome: "loaded",
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
  });

  it("reads the queue as the authenticated Member and projects it", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
      outcome: "loaded",
      queue: applicationQueue(),
    });

    const state = await loadAutonomousSourcingReviewData(roleId);

    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(state.view.roleId).toBe(roleId);
    expect(state.view.cards.map((card) => card.fullName)).toEqual([
      "Zed Quillfeather",
    ]);
    expect(state.view.asOfUtc).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(
      mocks.loadAutonomousSourcingReviewQueue,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      false,
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads the market signals of the companies that found the people, once each, apart from the queue", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
      outcome: "loaded",
      queue: applicationQueue({
        cards: [
          applicationCard({ resultId }),
          applicationCard({ resultId: secondResultId }),
        ],
      }),
    });
    mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
      companies: [
        {
          market: null,
          targetCompanyId: "00000000-0000-4000-8000-000000000501",
        },
      ],
      outcome: "loaded",
    });

    const state = await loadAutonomousSourcingReviewData(roleId);

    expect(
      mocks.loadAutonomousSourcingTargetMarketSignals,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      ["00000000-0000-4000-8000-000000000501"],
    );
    expect(state).toMatchObject({
      status: "ready",
      view: {
        cards: [
          { market: { status: "untracked" } },
          { market: { status: "untracked" } },
        ],
      },
    });
  });

  it.each([
    [
      "throws",
      () =>
        mocks.loadAutonomousSourcingTargetMarketSignals.mockRejectedValue(
          new Error("down"),
        ),
    ],
    [
      "answers a refusal",
      () =>
        mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
          outcome: "role_not_found",
        }),
    ],
  ])(
    "keeps every card whole and shows no signals when the market read %s",
    async (_name, arrange) => {
      mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
        outcome: "loaded",
        queue: applicationQueue(),
      });
      arrange();

      const state = await loadAutonomousSourcingReviewData(roleId);

      expect(state).toMatchObject({
        status: "ready",
        view: {
          cards: [
            { fullName: "Zed Quillfeather", market: { status: "unavailable" } },
          ],
        },
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("asks no market read when the queue is not loaded", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
      outcome: "role_not_found",
    });

    await loadAutonomousSourcingReviewData(roleId);

    expect(
      mocks.loadAutonomousSourcingTargetMarketSignals,
    ).not.toHaveBeenCalled();
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(loadAutonomousSourcingReviewData(roleId)).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(loadAutonomousSourcingReviewData("nope")).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingReviewData(roleId)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable, never as an empty queue, and still closes", async () => {
    mocks.loadAutonomousSourcingReviewQueue.mockRejectedValue(
      new Error("down"),
    );
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadAutonomousSourcingReviewData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a database that cannot be opened as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no url");
    });

    await expect(loadAutonomousSourcingReviewData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("lets the guard's redirect stop the read", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));

    await expect(loadAutonomousSourcingReviewData(roleId)).rejects.toThrow(
      "REDIRECT:/login",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
