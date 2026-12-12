import { describe, expect, it, vi } from "vitest";

import {
  approveAutonomousSourcingResult,
  loadAutonomousSourcingResultProfile,
  loadAutonomousSourcingReviewQueue,
  recordAutonomousSourcingResultShown,
  rejectAutonomousSourcingResult,
  type ApproveAutonomousSourcingResultCommand,
  type AutonomousSourcingReviewPort,
  type AutonomousSourcingReviewQueue,
  type RejectAutonomousSourcingResultCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };

describe("autonomous sourcing review", () => {
  it("reads the queue through the port for the actor and the Role", async () => {
    const result = { outcome: "role_not_found" } as const;
    const port = {
      loadAutonomousSourcingReviewQueue: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "loadAutonomousSourcingReviewQueue"
    >;

    await expect(
      loadAutonomousSourcingReviewQueue(port, actor, id(3)),
    ).resolves.toBe(result);
    expect(port.loadAutonomousSourcingReviewQueue).toHaveBeenCalledWith(
      actor,
      id(3),
    );
  });

  it("hands a queue with a drawn judge rejection back as the port read it", async () => {
    const queue: AutonomousSourcingReviewQueue = {
      cards: [
        {
          antiPatterns: [],
          company: {
            domain: null,
            name: "Aurora Pay",
            sourceGroup: "mentioned",
            targetCompanyId: id(5),
          },
          cycleNumber: 1,
          judgedAt: new Date("2026-11-20T06:00:00Z"),
          mustHaves: [],
          person: {
            currentCompanyName: null,
            currentTitle: null,
            fullName: "Synthetic Person",
            headline: null,
            linkedinUrl: null,
            location: null,
            photoUrl: null,
          },
          reason: "The profile does not show the required experience.",
          rejectSample: true,
          resultId: id(4),
          search: { personaVersionId: id(6), searchId: id(7) },
          seniority: {
            band: {
              levelMax: "senior",
              levelMin: "mid",
              yearsMax: 12,
              yearsMin: 4,
            },
            fit: "above",
            level: "lead",
          },
          shownAt: null,
          verdict: "no",
        },
      ],
      decided: [],
      summary: {
        inPipelineCount: 0,
        maybeCount: 0,
        rejectSampleCount: 1,
        strongCount: 0,
        suppressedCount: 0,
        truncated: false,
        waitingCount: 1,
      },
    };
    const result = { outcome: "loaded", queue } as const;
    const port = {
      loadAutonomousSourcingReviewQueue: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "loadAutonomousSourcingReviewQueue"
    >;

    const loaded = await loadAutonomousSourcingReviewQueue(port, actor, id(3));

    expect(loaded).toBe(result);
    expect(loaded).toMatchObject({
      queue: {
        cards: [
          {
            rejectSample: true,
            seniority: { fit: "above", level: "lead" },
            verdict: "no",
          },
        ],
        summary: { rejectSampleCount: 1 },
      },
    });
  });

  it("reads a result's profile through the port", async () => {
    const result = { outcome: "suppressed" } as const;
    const port = {
      loadAutonomousSourcingResultProfile: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "loadAutonomousSourcingResultProfile"
    >;

    await expect(
      loadAutonomousSourcingResultProfile(port, actor, id(3), id(4)),
    ).resolves.toBe(result);
    expect(port.loadAutonomousSourcingResultProfile).toHaveBeenCalledWith(
      actor,
      id(3),
      id(4),
    );
  });

  it("records the first sight of a card through the port", async () => {
    const result = {
      outcome: "recorded",
      shownAt: new Date("2026-11-20T10:00:00Z"),
    } as const;
    const port = {
      recordAutonomousSourcingResultShown: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "recordAutonomousSourcingResultShown"
    >;

    await expect(
      recordAutonomousSourcingResultShown(port, actor, id(3), id(4)),
    ).resolves.toBe(result);
    expect(port.recordAutonomousSourcingResultShown).toHaveBeenCalledWith(
      actor,
      id(3),
      id(4),
    );
  });

  it("forwards an approval command unchanged and returns what the port answered", async () => {
    const command: ApproveAutonomousSourcingResultCommand = {
      ...actor,
      correlationId: id(7),
      dwellMs: 4_200,
      expectedDecisionId: id(8),
      idempotencyKey: id(6),
      note: "Good trajectory",
      quickPicks: ["great_fit"],
      resultId: id(4),
      roleId: id(3),
    };
    const result = {
      candidacyId: id(10),
      decisionId: id(9),
      outcome: "approved",
      wasReplayed: false,
    } as const;
    const port = {
      approveAutonomousSourcingResult: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "approveAutonomousSourcingResult"
    >;

    await expect(approveAutonomousSourcingResult(port, command)).resolves.toBe(
      result,
    );
    expect(port.approveAutonomousSourcingResult).toHaveBeenCalledWith(command);
  });

  it("forwards a rejection command unchanged and returns what the port answered", async () => {
    const command: RejectAutonomousSourcingResultCommand = {
      ...actor,
      correlationId: id(7),
      dwellMs: null,
      idempotencyKey: id(6),
      note: null,
      quickPicks: ["wrong_level", "location"],
      resultId: id(4),
      roleId: id(3),
    };
    const result = {
      decisionId: null,
      outcome: "reason_required",
      wasReplayed: false,
    } as const;
    const port = {
      rejectAutonomousSourcingResult: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewPort,
      "rejectAutonomousSourcingResult"
    >;

    await expect(rejectAutonomousSourcingResult(port, command)).resolves.toBe(
      result,
    );
    expect(port.rejectAutonomousSourcingResult).toHaveBeenCalledWith(command);
  });
});
