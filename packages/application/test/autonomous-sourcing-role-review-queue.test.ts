import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingRoleReviewQueue,
  type AutonomousSourcingRoleReviewQueuePort,
  type AutonomousSourcingRoleReviewQueueRequest,
  type LoadAutonomousSourcingRoleReviewQueuePortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const now = new Date("2026-11-30T12:00:00.000Z");
const clock = () => now;

const request: AutonomousSourcingRoleReviewQueueRequest = {
  droppedSince: new Date("2026-11-30T11:00:00.000Z"),
  pageOffset: 25,
  pageSize: 25,
  roleId: id(3),
  sort: "willingness",
};

function port(result: LoadAutonomousSourcingRoleReviewQueuePortResult) {
  return {
    loadAutonomousSourcingRoleReviewQueue: vi.fn().mockResolvedValue(result),
  } satisfies AutonomousSourcingRoleReviewQueuePort;
}

describe("autonomous sourcing role review queue", () => {
  it("passes a valid request through unchanged and returns the port's answer", async () => {
    const answer = {
      cards: [],
      decided: [],
      outcome: "loaded",
      summary: {
        appliedSort: "fit",
        droppedSince: null,
        inPipelineCount: 0,
        maybeCount: 0,
        pageOffset: 25,
        pageSize: 25,
        readAt: now,
        secondLookCount: 0,
        strongCount: 0,
        suppressedCount: 0,
        totalCount: 0,
        willingnessEnabled: false,
      },
    } satisfies LoadAutonomousSourcingRoleReviewQueuePortResult;
    const queuePort = port(answer);
    await expect(
      loadAutonomousSourcingRoleReviewQueue(queuePort, actor, request, clock),
    ).resolves.toBe(answer);
    expect(
      queuePort.loadAutonomousSourcingRoleReviewQueue,
    ).toHaveBeenCalledWith(actor, request);
  });

  it("accepts the limits themselves and a request with no earlier read", async () => {
    const queuePort = port({ outcome: "role_not_found" });
    for (const limits of [
      { pageOffset: 0, pageSize: 1 },
      { pageOffset: 10_000, pageSize: 50 },
    ]) {
      await expect(
        loadAutonomousSourcingRoleReviewQueue(
          queuePort,
          actor,
          { ...request, ...limits, droppedSince: null, sort: "fit" },
          clock,
        ),
      ).resolves.toEqual({ outcome: "role_not_found" });
    }
    await expect(
      loadAutonomousSourcingRoleReviewQueue(
        queuePort,
        actor,
        { ...request, droppedSince: now },
        clock,
      ),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(
      queuePort.loadAutonomousSourcingRoleReviewQueue,
    ).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["a sort that is not offered", { sort: "newest" }],
    ["a page of none", { pageSize: 0 }],
    ["a page over fifty", { pageSize: 51 }],
    ["a fractional page", { pageSize: 1.5 }],
    ["a negative offset", { pageOffset: -1 }],
    ["an offset over ten thousand", { pageOffset: 10_001 }],
    ["a fractional offset", { pageOffset: 0.5 }],
    ["a time that is not a date", { droppedSince: new Date(Number.NaN) }],
    [
      "a time after now",
      { droppedSince: new Date("2026-11-30T12:00:00.001Z") },
    ],
    ["a Role id that is not an id", { roleId: "role" }],
  ])("refuses %s before asking the database", async (_name, change) => {
    const queuePort = port({ outcome: "role_not_found" });
    await expect(
      loadAutonomousSourcingRoleReviewQueue(
        queuePort,
        actor,
        { ...request, ...change } as AutonomousSourcingRoleReviewQueueRequest,
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(
      queuePort.loadAutonomousSourcingRoleReviewQueue,
    ).not.toHaveBeenCalled();
  });

  it("refuses an actor that is not made of ids before asking the database", async () => {
    const queuePort = port({ outcome: "role_not_found" });
    await expect(
      loadAutonomousSourcingRoleReviewQueue(
        queuePort,
        { actorAuthUserId: id(2), actorMemberId: "member" },
        request,
        clock,
      ),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(
      queuePort.loadAutonomousSourcingRoleReviewQueue,
    ).not.toHaveBeenCalled();
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "not_role_personas",
  ] as const)("passes the %s answer through", async (outcome) => {
    await expect(
      loadAutonomousSourcingRoleReviewQueue(
        port({ outcome }),
        actor,
        request,
        clock,
      ),
    ).resolves.toEqual({ outcome });
  });
});
