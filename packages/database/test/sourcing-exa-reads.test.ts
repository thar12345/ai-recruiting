import { describe, expect, it, vi } from "vitest";

import {
  readSourcingStatusExaExtras,
  readSourcingWorkspaceExaExtras,
  type SourcingExaReadQueryExecutor,
} from "../src/sourcing-exa-reads.js";

const ids = {
  member: "22222222-2222-4222-8222-222222222222",
  role: "33333333-3333-4333-8333-333333333333",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  strategy: "44444444-4444-4444-8444-444444444444",
  turn: "99999999-9999-4999-8999-999999999999",
  user: "11111111-1111-4111-8111-111111111111",
} as const;

function executor(rows: unknown) {
  return vi
    .fn()
    .mockResolvedValue(rows) as unknown as SourcingExaReadQueryExecutor &
    ReturnType<typeof vi.fn>;
}

const workspaceInput = {
  actorAuthUserId: ids.user,
  actorMemberId: ids.member,
  roleId: ids.role,
  strategyId: ids.strategy,
};

const workspaceRow = {
  latestRun: {
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 97_000,
    provider: "exa_search",
    queryVariantCap: 3,
    source: "exa_search",
  },
  outcome: "loaded",
  threads: [{ id: ids.strategy, newestRunSource: "exa_search" }],
  turns: [
    {
      components: [{ kind: "run_status" }],
      costMicroUsd: 0,
      envelopeVersion: 6,
      id: ids.turn,
      turnIntent: "system",
    },
  ],
  version: { promptText: "Senior AEs.", queryPlan: { schemaVersion: 1 } },
};

describe("the v2 workspace extras", () => {
  it("reads exactly the added keys", async () => {
    const execute = executor([workspaceRow]);
    const result = await readSourcingWorkspaceExaExtras(
      execute,
      workspaceInput,
    );
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.extras.version).toEqual({
      promptText: "Senior AEs.",
      queryPlan: { schemaVersion: 1 },
    });
    expect(result.extras.turns.get(ids.turn)).toEqual({
      components: [{ kind: "run_status" }],
      costMicroUsd: 0,
      envelopeVersion: 6,
      turnIntent: "system",
    });
    expect(result.extras.latestRun).toMatchObject({
      costCapMicroUsd: 2_500_000,
      provider: "exa_search",
    });
    expect(result.extras.threads.get(ids.strategy)).toEqual({
      newestRunSource: "exa_search",
    });
    expect(String(execute.mock.calls[0]![0].join("?"))).toContain(
      "private.load_sourcing_workspace_v2(",
    );
  });

  it("reads a Role with no thread as empty", async () => {
    const result = await readSourcingWorkspaceExaExtras(
      executor([
        { ...workspaceRow, latestRun: null, turns: [], version: null },
      ]),
      { ...workspaceInput, strategyId: null },
    );
    expect(result).toMatchObject({ outcome: "loaded" });
  });

  it("passes a refusal through and refuses an unknown outcome", async () => {
    expect(
      await readSourcingWorkspaceExaExtras(
        executor([{ ...workspaceRow, outcome: "thread_not_found" }]),
        workspaceInput,
      ),
    ).toEqual({ outcome: "thread_not_found" });
    await expect(
      readSourcingWorkspaceExaExtras(
        executor([{ ...workspaceRow, outcome: "shrugged" }]),
        workspaceInput,
      ),
    ).rejects.toThrow();
  });

  it.each([
    ["a column that is not selected", { surprise: 1 }],
    ["a version missing promptText", { version: { queryPlan: null } }],
    [
      "a turn without its intent",
      {
        turns: [
          {
            components: null,
            costMicroUsd: 0,
            envelopeVersion: null,
            id: ids.turn,
          },
        ],
      },
    ],
    [
      "a turn intent outside the set",
      {
        turns: [
          {
            components: null,
            costMicroUsd: 0,
            envelopeVersion: null,
            id: ids.turn,
            turnIntent: "shout",
          },
        ],
      },
    ],
    [
      "a component without a kind",
      {
        turns: [
          {
            components: [{}],
            costMicroUsd: 0,
            envelopeVersion: null,
            id: ids.turn,
            turnIntent: "answer",
          },
        ],
      },
    ],
    [
      "a negative cost",
      {
        turns: [
          {
            components: null,
            costMicroUsd: -1,
            envelopeVersion: null,
            id: ids.turn,
            turnIntent: "answer",
          },
        ],
      },
    ],
    [
      "a run whose provider differs from its source",
      { latestRun: { ...workspaceRow.latestRun, provider: "crust_search" } },
    ],
    [
      "a run source outside the search set",
      {
        latestRun: {
          ...workspaceRow.latestRun,
          provider: "candidate_csv",
          source: "candidate_csv",
        },
      },
    ],
    ["a thread without newestRunSource", { threads: [{ id: ids.strategy }] }],
  ])("refuses %s", async (_label, override) => {
    await expect(
      readSourcingWorkspaceExaExtras(
        executor([{ ...workspaceRow, ...override }]),
        workspaceInput,
      ),
    ).rejects.toThrow();
  });

  it("refuses a malformed identifier without a query", async () => {
    const execute = executor([]);
    await expect(
      readSourcingWorkspaceExaExtras(execute, {
        ...workspaceInput,
        roleId: "nope",
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});

const statusInput = {
  actorAuthUserId: ids.user,
  actorMemberId: ids.member,
  roleId: ids.role,
  runId: null,
  strategyId: ids.strategy,
};

const statusRow = {
  activeRunSource: "exa_search",
  outcome: "loaded",
  threadRunCostCapMicroUsd: 2_500_000n,
  threadRunCostMicroUsd: 97_000n,
  threadRunId: ids.run,
  threadRunProvider: "exa_search",
  threadRunQueryVariantCap: 3,
  threadRunSource: "exa_search",
};

describe("the v2 status extras", () => {
  it("reads the appended columns, accepting bigint costs", async () => {
    const result = await readSourcingStatusExaExtras(
      executor([statusRow]),
      statusInput,
    );
    expect(result).toEqual({
      extras: {
        activeRunSource: "exa_search",
        threadRun: {
          costCapMicroUsd: 2_500_000,
          costMicroUsd: 97_000,
          provider: "exa_search",
          queryVariantCap: 3,
          source: "exa_search",
        },
      },
      outcome: "loaded",
    });
  });

  it("reads a thread with no search run as null", async () => {
    const result = await readSourcingStatusExaExtras(
      executor([
        {
          ...statusRow,
          activeRunSource: null,
          threadRunCostCapMicroUsd: null,
          threadRunCostMicroUsd: null,
          threadRunId: null,
          threadRunProvider: null,
          threadRunQueryVariantCap: null,
          threadRunSource: null,
        },
      ]),
      statusInput,
    );
    expect(result).toEqual({
      extras: { activeRunSource: null, threadRun: null },
      outcome: "loaded",
    });
  });

  it("passes a refusal through only when it carries nothing", async () => {
    const empty = Object.fromEntries(
      Object.keys(statusRow).map((key) => [key, null]),
    );
    expect(
      await readSourcingStatusExaExtras(
        executor([{ ...empty, outcome: "run_not_found" }]),
        statusInput,
      ),
    ).toEqual({ outcome: "run_not_found" });
    await expect(
      readSourcingStatusExaExtras(
        executor([
          { ...empty, activeRunSource: "exa_search", outcome: "run_not_found" },
        ]),
        statusInput,
      ),
    ).rejects.toThrow();
  });

  it.each([
    ["a missing column", { threadRunQueryVariantCap: undefined }],
    ["a run column without a run", { threadRunId: null }],
    [
      "a provider that differs from the source",
      { threadRunProvider: "crust_search" },
    ],
    ["an unknown active source", { activeRunSource: "linkedin_url_import" }],
  ])("refuses %s", async (_label, override) => {
    const row: Record<string, unknown> = { ...statusRow, ...override };
    for (const key of Object.keys(row)) {
      if (row[key] === undefined) delete row[key];
    }
    await expect(
      readSourcingStatusExaExtras(executor([row]), statusInput),
    ).rejects.toThrow();
  });
});
