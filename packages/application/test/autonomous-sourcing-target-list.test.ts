import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingTargetList,
  removeAutonomousSourcingTarget,
  restoreAutonomousSourcingTarget,
  setAutonomousSourcingTargetPin,
  type LoadAutonomousSourcingTargetListPortResult,
  type RemoveAutonomousSourcingTargetResult,
  type RestoreAutonomousSourcingTargetResult,
  type SetAutonomousSourcingTargetPinResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };

describe("loading a Role's target list", () => {
  it("hands the actor and the Role to the port and returns what it reads", async () => {
    const loaded: LoadAutonomousSourcingTargetListPortResult = {
      outcome: "loaded",
      view: {
        enabled: true,
        pauseReason: null,
        cycleNumber: 2,
        approvalRule: { maxApprovalPercent: 10, minDecisions: 10 },
        clientName: "Warp",
        clientStage: {
          fundingTotalUsd: 73_000_000,
          growthBasisPoints: 4_000,
          headcount: 60,
          latestRound: "series_b",
          source: "provider",
        },
        truncated: false,
        companies: [
          {
            targetCompanyId: id(1),
            position: 1,
            name: "Aurora Pay",
            domain: "aurora.example.test",
            identified: true,
            status: "queued",
            statusReason: null,
            stage: {
              fundingTotalUsd: null,
              growthBasisPoints: null,
              headcount: 25,
              latestRound: "seed",
            },
            approval: { approvedCount: 3, decidedCount: 8 },
            excluded: false,
            pinned: true,
            lockVersion: 3,
            sources: [
              {
                group: "mentioned",
                reason: "Aurora Pay",
                lastSeenAt: new Date("2026-11-20T10:00:00Z"),
              },
            ],
            lastSearch: null,
          },
        ],
      },
    };
    const read = vi.fn(async () => loaded);
    expect(
      await loadAutonomousSourcingTargetList(
        { loadAutonomousSourcingTargetList: read },
        actor,
        id(9),
      ),
    ).toBe(loaded);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });

  it.each([
    { outcome: "actor_forbidden" as const },
    { outcome: "role_not_found" as const },
  ])("passes the refusal $outcome through unchanged", async (refusal) => {
    const read = vi.fn(async () => refusal);
    expect(
      await loadAutonomousSourcingTargetList(
        { loadAutonomousSourcingTargetList: read },
        actor,
        id(9),
      ),
    ).toEqual(refusal);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });
});

describe("editing a target company", () => {
  const edit = {
    ...actor,
    correlationId: id(13),
    expectedLockVersion: BigInt(3),
    idempotencyKey: id(12),
    roleId: id(9),
    targetCompanyId: id(1),
  };

  it("hands the pin command to the port and returns its answer", async () => {
    const answer: SetAutonomousSourcingTargetPinResult = {
      cancelledSearchCount: 0,
      lockVersion: BigInt(4),
      outcome: "pinned",
      pinned: true,
      removed: false,
      wasReplayed: false,
    };
    const pin = vi.fn(async () => answer);
    const command = { ...edit, pinned: true };
    expect(
      await setAutonomousSourcingTargetPin(
        { setAutonomousSourcingTargetPin: pin },
        command,
      ),
    ).toBe(answer);
    expect(pin).toHaveBeenCalledWith(command);
  });

  it("hands the remove command to the port and returns how many searches it settled", async () => {
    const answer: RemoveAutonomousSourcingTargetResult = {
      cancelledSearchCount: 1,
      lockVersion: BigInt(4),
      outcome: "removed",
      pinned: false,
      removed: true,
      wasReplayed: false,
    };
    const remove = vi.fn(async () => answer);
    expect(
      await removeAutonomousSourcingTarget(
        { removeAutonomousSourcingTarget: remove },
        edit,
      ),
    ).toBe(answer);
    expect(remove).toHaveBeenCalledWith(edit);
  });

  it("hands the restore command to the port and returns its answer", async () => {
    const answer: RestoreAutonomousSourcingTargetResult = {
      cancelledSearchCount: 0,
      lockVersion: BigInt(4),
      outcome: "restored",
      pinned: false,
      removed: false,
      wasReplayed: false,
    };
    const restore = vi.fn(async () => answer);
    expect(
      await restoreAutonomousSourcingTarget(
        { restoreAutonomousSourcingTarget: restore },
        edit,
      ),
    ).toBe(answer);
    expect(restore).toHaveBeenCalledWith(edit);
  });

  it("passes a refusal through unchanged", async () => {
    const refusal: SetAutonomousSourcingTargetPinResult = {
      cancelledSearchCount: null,
      lockVersion: null,
      outcome: "not_found",
      pinned: null,
      removed: null,
      wasReplayed: false,
    };
    const pin = vi.fn(async () => refusal);
    expect(
      await setAutonomousSourcingTargetPin(
        { setAutonomousSourcingTargetPin: pin },
        { ...edit, pinned: false },
      ),
    ).toEqual(refusal);
  });
});
