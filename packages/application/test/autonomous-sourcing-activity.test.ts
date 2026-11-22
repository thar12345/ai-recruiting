import { describe, expect, it, vi } from "vitest";

import {
  isValidAutonomousSourcingMonthlyCapMicroUsd,
  loadAutonomousSourcingActivity,
  setAutonomousSourcingMonthlyCap,
  type AutonomousSourcingActivityPort,
  type SetAutonomousSourcingMonthlyCapCommand,
  type SetAutonomousSourcingMonthlyCapResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const command = (
  overrides: Partial<SetAutonomousSourcingMonthlyCapCommand> = {},
): SetAutonomousSourcingMonthlyCapCommand => ({
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  correlationId: id(5),
  expectedLockVersion: 3,
  idempotencyKey: id(4),
  monthlyCapMicroUsd: 50_000_000,
  roleId: id(3),
  ...overrides,
});

const saved: SetAutonomousSourcingMonthlyCapResult = {
  effectiveCapMicroUsd: 50_000_000,
  lockVersion: 4,
  monthlyCapMicroUsd: 50_000_000,
  outcome: "saved",
  pauseDeferred: false,
  pauseReason: null,
  wasReplayed: false,
};

function portOf(result: SetAutonomousSourcingMonthlyCapResult = saved) {
  return {
    loadAutonomousSourcingActivity: vi.fn(async () => ({
      outcome: "role_not_found" as const,
    })),
    setAutonomousSourcingMonthlyCap: vi.fn(async () => result),
  } satisfies AutonomousSourcingActivityPort;
}

describe("isValidAutonomousSourcingMonthlyCapMicroUsd", () => {
  it("accepts the policy's cap and whole dollars from 1 to 10,000", () => {
    expect(isValidAutonomousSourcingMonthlyCapMicroUsd(null)).toBe(true);
    expect(isValidAutonomousSourcingMonthlyCapMicroUsd(1_000_000)).toBe(true);
    expect(isValidAutonomousSourcingMonthlyCapMicroUsd(500_000_000)).toBe(true);
    expect(isValidAutonomousSourcingMonthlyCapMicroUsd(10_000_000_000)).toBe(
      true,
    );
  });

  it.each([
    0,
    -1_000_000,
    999_999,
    1_500_000,
    10_001_000_000,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1_000_000.5,
  ])("refuses %s", (value) => {
    expect(isValidAutonomousSourcingMonthlyCapMicroUsd(value)).toBe(false);
  });
});

describe("setAutonomousSourcingMonthlyCap", () => {
  it("passes a valid command through to the port unchanged and returns its answer", async () => {
    const port = portOf();
    const submitted = command();
    await expect(
      setAutonomousSourcingMonthlyCap(port, submitted),
    ).resolves.toBe(saved);
    expect(
      port.setAutonomousSourcingMonthlyCap,
    ).toHaveBeenCalledExactlyOnceWith(submitted);
  });

  it("passes the policy's cap through as null", async () => {
    const port = portOf();
    await setAutonomousSourcingMonthlyCap(
      port,
      command({ monthlyCapMicroUsd: null }),
    );
    expect(port.setAutonomousSourcingMonthlyCap).toHaveBeenCalledWith(
      expect.objectContaining({ monthlyCapMicroUsd: null }),
    );
  });

  it.each([
    ["a cap below a dollar", { monthlyCapMicroUsd: 500_000 }],
    ["a part of a dollar", { monthlyCapMicroUsd: 1_500_000 }],
    ["a cap over 10,000 dollars", { monthlyCapMicroUsd: 10_001_000_000 }],
    ["a negative cap", { monthlyCapMicroUsd: -1_000_000 }],
    ["a negative lock version", { expectedLockVersion: -1 }],
    ["a fractional lock version", { expectedLockVersion: 1.5 }],
  ] as const)("refuses %s without calling the port", async (_name, change) => {
    const port = portOf();
    await expect(
      setAutonomousSourcingMonthlyCap(port, command(change)),
    ).resolves.toEqual({
      effectiveCapMicroUsd: null,
      lockVersion: null,
      monthlyCapMicroUsd: null,
      outcome: "invalid_request",
      pauseDeferred: false,
      pauseReason: null,
      wasReplayed: false,
    });
    expect(port.setAutonomousSourcingMonthlyCap).not.toHaveBeenCalled();
  });

  it("returns the port's refusal as it is", async () => {
    const conflict = {
      ...saved,
      lockVersion: 9,
      outcome: "state_conflict",
    } as const;
    await expect(
      setAutonomousSourcingMonthlyCap(portOf(conflict), command()),
    ).resolves.toBe(conflict);
  });
});

describe("loadAutonomousSourcingActivity", () => {
  it("asks the port for the actor's view of one Role", async () => {
    const port = portOf();
    const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
    await expect(
      loadAutonomousSourcingActivity(port, actor, id(3)),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(port.loadAutonomousSourcingActivity).toHaveBeenCalledExactlyOnceWith(
      actor,
      id(3),
    );
  });
});
