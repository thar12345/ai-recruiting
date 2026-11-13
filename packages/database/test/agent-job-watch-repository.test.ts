import { describe, expect, it, vi } from "vitest";

import { createAgentJobWatchRepository } from "../src/agent-job-watch-repository.ts";
import type { AgentJobWatchQueryExecutor } from "../src/agent-job-watch-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const at = "2026-11-13T10:00:00.123456+00:00";
const date = new Date(at);

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentJobWatchQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createAgentJobWatchRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const watchRow = {
  costCapMicroUsd: 500_000,
  costMicroUsd: 21_000,
  failureCode: null,
  matchCount: 7,
  nearMissCount: 3,
  roleId: id(8),
  runId: id(9),
  runNumber: 2,
  scannedCount: 40,
  settledAt: at,
  state: "done",
  toolCallId: id(5),
  watchId: id(4),
};

const readWatch = {
  costCapMicroUsd: 500_000,
  costMicroUsd: 21_000,
  failureCode: null,
  matchCount: 7,
  nearMissCount: 3,
  roleId: id(8),
  runId: id(9),
  runNumber: 2,
  scannedCount: 40,
  settledAt: date,
  state: "done",
  toolCallId: id(5),
  watchId: id(4),
};

const pack = {
  companyName: "Example Co",
  conversationId: id(3),
  conversationTitle: null,
  matchCount: 7,
  roleId: id(8),
  roleTitle: "Staff Engineer",
  runNumber: 2,
  settledAt: at,
  watchId: id(4),
};

describe("the load door", () => {
  it("passes every argument and reads the watches in order", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        watchesJson: [
          watchRow,
          {
            ...watchRow,
            failureCode: null,
            matchCount: null,
            nearMissCount: null,
            scannedCount: 0,
            settledAt: null,
            state: "searching",
            watchId: id(40),
          },
        ],
      },
    ]);
    const result = await fixture.port.loadAgentJobWatches({
      ...actor,
      conversationId: id(3),
    });
    expect(result).toEqual({
      outcome: "loaded",
      watches: [
        readWatch,
        {
          ...readWatch,
          matchCount: null,
          nearMissCount: null,
          scannedCount: 0,
          settledAt: null,
          state: "searching",
          watchId: id(40),
        },
      ],
    });
    expect(fixture.statements[0]).toContain("private.load_agent_job_watches(");
    expect(fixture.values[0]).toEqual([id(1), id(2), id(3)]);
  });

  it("reads a watch whose run is gone, with every run figure null", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        watchesJson: [
          {
            ...watchRow,
            costCapMicroUsd: null,
            costMicroUsd: null,
            matchCount: null,
            nearMissCount: null,
            roleId: null,
            runNumber: null,
            scannedCount: null,
          },
        ],
      },
    ]);
    await expect(
      fixture.port.loadAgentJobWatches({ ...actor, conversationId: id(3) }),
    ).resolves.toMatchObject({
      outcome: "loaded",
      watches: [{ roleId: null, runNumber: null }],
    });
  });

  it("reads a failure code", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        watchesJson: [
          {
            ...watchRow,
            failureCode: "requester_inactive",
            state: "failed",
          },
        ],
      },
    ]);
    await expect(
      fixture.port.loadAgentJobWatches({ ...actor, conversationId: id(3) }),
    ).resolves.toMatchObject({
      watches: [{ failureCode: "requester_inactive", state: "failed" }],
    });
  });

  it("reads a conversation with no watch", async () => {
    await expect(
      setup([{ outcome: "loaded", watchesJson: [] }]).port.loadAgentJobWatches({
        ...actor,
        conversationId: id(3),
      }),
    ).resolves.toEqual({ outcome: "loaded", watches: [] });
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads a %s refusal",
    async (outcome) => {
      await expect(
        setup([{ outcome, watchesJson: null }]).port.loadAgentJobWatches({
          ...actor,
          conversationId: id(3),
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses rows the adapter was not written for", async () => {
    const missingKey: Record<string, unknown> = { ...watchRow };
    delete missingKey.watchId;
    for (const row of [
      { outcome: "other", watchesJson: null },
      { outcome: "not_found", watchesJson: [] },
      { outcome: "loaded" },
      { outcome: "loaded", watchesJson: {} },
      { outcome: "loaded", watchesJson: [missingKey] },
      { outcome: "loaded", watchesJson: [{ ...watchRow, extra: 1 }] },
      { outcome: "loaded", watchesJson: [{ ...watchRow, state: "reading" }] },
      {
        outcome: "loaded",
        watchesJson: [{ ...watchRow, runStatus: "completed" }],
      },
      {
        outcome: "loaded",
        watchesJson: [{ ...watchRow, pendingJudgementCount: 0 }],
      },
      {
        outcome: "loaded",
        watchesJson: [{ ...watchRow, completedAt: at }],
      },
      {
        outcome: "loaded",
        watchesJson: [{ ...watchRow, failureCode: "boom" }],
      },
      { outcome: "loaded", watchesJson: [{ ...watchRow, runId: "x" }] },
      { outcome: "loaded", watchesJson: [{ ...watchRow, runNumber: 0 }] },
      { outcome: "loaded", watchesJson: [{ ...watchRow, scannedCount: -1 }] },
      {
        outcome: "loaded",
        watchesJson: [{ ...watchRow, matchCount: 1.5 }],
      },
      { outcome: "loaded", watchesJson: [{ ...watchRow, settledAt: "nope" }] },
    ])
      await expect(
        setup([row]).port.loadAgentJobWatches({
          ...actor,
          conversationId: id(3),
        }),
      ).rejects.toThrow("runtime database error");
    await expect(
      setup([]).port.loadAgentJobWatches({ ...actor, conversationId: id(3) }),
    ).rejects.toThrow("runtime database error");
    await expect(
      setup([
        { outcome: "loaded", watchesJson: [] },
        { outcome: "loaded", watchesJson: [] },
      ]).port.loadAgentJobWatches({ ...actor, conversationId: id(3) }),
    ).rejects.toThrow("runtime database error");
  });

  it("maps a failing query to the runtime error", async () => {
    const port = createAgentJobWatchRepository(
      () => Promise.reject(new Error("connection reset by 10.0.0.5")),
      () => new Error("runtime database error"),
    );
    await expect(
      port.loadAgentJobWatches({ ...actor, conversationId: id(3) }),
    ).rejects.toThrow("runtime database error");
  });
});

describe("the list door", () => {
  it("passes every argument and reads the packs", async () => {
    const fixture = setup([{ itemsJson: [pack], outcome: "loaded" }]);
    await expect(
      fixture.port.listAgentWaitingJobs({ ...actor, limit: 5 }),
    ).resolves.toEqual({
      outcome: "loaded",
      packs: [{ ...pack, settledAt: date }],
    });
    expect(fixture.statements[0]).toContain("private.list_agent_waiting_jobs(");
    expect(fixture.values[0]).toEqual([id(1), id(2), 5]);
  });

  it("reads a pack with a title and no match count", async () => {
    const fixture = setup([
      {
        itemsJson: [
          { ...pack, conversationTitle: "Staff search", matchCount: null },
        ],
        outcome: "loaded",
      },
    ]);
    await expect(
      fixture.port.listAgentWaitingJobs({ ...actor, limit: 5 }),
    ).resolves.toMatchObject({
      packs: [{ conversationTitle: "Staff search", matchCount: null }],
    });
  });

  it("reads an empty list", async () => {
    await expect(
      setup([{ itemsJson: [], outcome: "loaded" }]).port.listAgentWaitingJobs({
        ...actor,
        limit: 5,
      }),
    ).resolves.toEqual({ outcome: "loaded", packs: [] });
  });

  it.each(["actor_forbidden", "invalid_request"])(
    "reads a %s refusal",
    async (outcome) => {
      await expect(
        setup([{ itemsJson: null, outcome }]).port.listAgentWaitingJobs({
          ...actor,
          limit: 5,
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses rows the adapter was not written for", async () => {
    for (const row of [
      { itemsJson: null, outcome: "not_found" },
      { itemsJson: [], outcome: "actor_forbidden" },
      { itemsJson: [pack] },
      { itemsJson: [{ ...pack, extra: 1 }], outcome: "loaded" },
      { itemsJson: [{ ...pack, roleId: "x" }], outcome: "loaded" },
      { itemsJson: [{ ...pack, runNumber: 0 }], outcome: "loaded" },
      { itemsJson: [{ ...pack, companyName: null }], outcome: "loaded" },
      { itemsJson: [{ ...pack, settledAt: null }], outcome: "loaded" },
      { itemsJson: [{ ...pack, watchId: "x" }], outcome: "loaded" },
      { itemsJson: {}, outcome: "loaded" },
    ])
      await expect(
        setup([row]).port.listAgentWaitingJobs({ ...actor, limit: 5 }),
      ).rejects.toThrow("runtime database error");
  });
});
