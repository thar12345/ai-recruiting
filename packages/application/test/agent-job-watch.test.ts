import { describe, expect, it, vi } from "vitest";

import {
  agentJobWatchFailureCodes,
  agentJobWatchLimits,
  agentJobWatchSettledStates,
  agentJobWatchStates,
  isAgentJobWatchSettled,
  listAgentWaitingJobs,
  loadAgentJobWatches,
  type ListAgentWaitingJobsCommand,
  type LoadAgentJobWatchesCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const sentinel = { outcome: "sentinel" } as never;
const invalid = { outcome: "invalid_request" };

function call() {
  return vi.fn().mockResolvedValue(sentinel);
}

const load: LoadAgentJobWatchesCommand = { ...actor, conversationId: id(3) };
const list: ListAgentWaitingJobsCommand = { ...actor, limit: 5 };

describe("the watch vocabularies", () => {
  it("name the six states, three of them settled", () => {
    expect(agentJobWatchStates).toEqual([
      "queued",
      "searching",
      "judging",
      "done",
      "failed",
      "stopped",
    ]);
    expect(agentJobWatchSettledStates).toEqual(["done", "failed", "stopped"]);
    expect(agentJobWatchStates.filter(isAgentJobWatchSettled)).toEqual([
      "done",
      "failed",
      "stopped",
    ]);
  });

  it("follow the run's own failure codes", () => {
    expect(agentJobWatchFailureCodes).toContain("requester_inactive");
  });

  it("cap the pack list the way the database does", () => {
    expect(agentJobWatchLimits.waitingJobsMaximum).toBe(20);
  });
});

describe("loadAgentJobWatches", () => {
  it("passes a valid command to the port unchanged", async () => {
    const loadAgentJobWatchesPort = call();
    await expect(
      loadAgentJobWatches(
        { loadAgentJobWatches: loadAgentJobWatchesPort },
        load,
      ),
    ).resolves.toBe(sentinel);
    expect(loadAgentJobWatchesPort).toHaveBeenCalledWith(load);
  });

  it.each([
    ["a malformed conversation id", { ...load, conversationId: "x" }],
    ["a missing conversation id", { ...load, conversationId: "" }],
    ["a malformed member id", { ...load, actorMemberId: "x" }],
    ["a malformed auth user id", { ...load, actorAuthUserId: "x" }],
  ])("refuses %s before a port call", async (_name, command) => {
    const port = call();
    await expect(
      loadAgentJobWatches({ loadAgentJobWatches: port }, command),
    ).resolves.toEqual(invalid);
    expect(port).not.toHaveBeenCalled();
  });
});

describe("listAgentWaitingJobs", () => {
  it("passes a valid command to the port unchanged", async () => {
    const port = call();
    await expect(
      listAgentWaitingJobs({ listAgentWaitingJobs: port }, list),
    ).resolves.toBe(sentinel);
    expect(port).toHaveBeenCalledWith(list);
  });

  it.each([0, 21, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses the limit %s before a port call",
    async (limit) => {
      const port = call();
      await expect(
        listAgentWaitingJobs(
          { listAgentWaitingJobs: port },
          { ...list, limit },
        ),
      ).resolves.toEqual(invalid);
      expect(port).not.toHaveBeenCalled();
    },
  );

  it("accepts both ends of the limit", async () => {
    const port = call();
    for (const limit of [1, 20])
      await listAgentWaitingJobs(
        { listAgentWaitingJobs: port },
        { ...list, limit },
      );
    expect(port).toHaveBeenCalledTimes(2);
  });

  it("refuses a malformed actor before a port call", async () => {
    const port = call();
    await expect(
      listAgentWaitingJobs(
        { listAgentWaitingJobs: port },
        { ...list, actorMemberId: "x" },
      ),
    ).resolves.toEqual(invalid);
    expect(port).not.toHaveBeenCalled();
  });
});
