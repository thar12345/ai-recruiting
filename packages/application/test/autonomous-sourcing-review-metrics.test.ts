import { describe, expect, it, vi } from "vitest";

import {
  isValidAutonomousSourcingReviewMetricsQuery,
  loadAutonomousSourcingReviewMetrics,
  type AutonomousSourcingReviewMetricsPort,
  type AutonomousSourcingReviewMetricsQuery,
  type LoadAutonomousSourcingReviewMetricsPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const query = (
  overrides: Partial<AutonomousSourcingReviewMetricsQuery> = {},
): AutonomousSourcingReviewMetricsQuery => ({
  asOf: new Date("2026-11-20T12:00:00.000Z"),
  roleId: id(3),
  split: "none",
  windowDays: 90,
  ...overrides,
});

function portOf(
  result: LoadAutonomousSourcingReviewMetricsPortResult = {
    outcome: "role_not_found",
  },
) {
  return {
    loadAutonomousSourcingReviewMetrics: vi.fn(async () => result),
  } satisfies AutonomousSourcingReviewMetricsPort;
}

describe("isValidAutonomousSourcingReviewMetricsQuery", () => {
  it.each([
    ["one Role in the default window", query()],
    ["every Role", query({ roleId: null })],
    ["a Role identifier in capitals", query({ roleId: id(3).toUpperCase() })],
    ["a window of 30 days", query({ windowDays: 30 })],
    ["a window of 365 days", query({ windowDays: 365 })],
    ["all of time", query({ windowDays: null })],
    ["the judge prompt split", query({ split: "judge_prompt" })],
    ["the settings split", query({ split: "policy" })],
  ])("accepts %s", (_label, accepted) => {
    expect(isValidAutonomousSourcingReviewMetricsQuery(accepted)).toBe(true);
  });

  it.each([
    ["a Role that is not an identifier", query({ roleId: "role" })],
    ["an empty Role", query({ roleId: "" })],
    ["a time that is not a time", query({ asOf: new Date(Number.NaN) })],
    ["a window of 7 days", query({ windowDays: 7 as unknown as 30 })],
    ["a window of no days", query({ windowDays: 0 as unknown as 30 })],
    ["a window of the word all", query({ windowDays: "all" as unknown as 30 })],
    [
      "a split the read does not know",
      query({ split: "company" as unknown as "none" }),
    ],
    [
      "a time that is a string",
      query({ asOf: "2026-11-20" as unknown as Date }),
    ],
  ])("refuses %s", (_label, refused) => {
    expect(isValidAutonomousSourcingReviewMetricsQuery(refused)).toBe(false);
  });
});

describe("loadAutonomousSourcingReviewMetrics", () => {
  it("passes a valid question to the port and returns its answer unchanged", async () => {
    const port = portOf({ outcome: "actor_forbidden" });
    const asked = query({ split: "policy", windowDays: null });

    await expect(
      loadAutonomousSourcingReviewMetrics(port, actor, asked),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(port.loadAutonomousSourcingReviewMetrics).toHaveBeenCalledTimes(1);
    expect(port.loadAutonomousSourcingReviewMetrics).toHaveBeenCalledWith(
      actor,
      asked,
    );
  });

  it("refuses a question the read cannot answer before the port is reached", async () => {
    const port = portOf();

    await expect(
      loadAutonomousSourcingReviewMetrics(
        port,
        actor,
        query({ windowDays: 7 as unknown as 30 }),
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadAutonomousSourcingReviewMetrics(
        port,
        actor,
        query({ roleId: "not-a-uuid" }),
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.loadAutonomousSourcingReviewMetrics).not.toHaveBeenCalled();
  });
});
