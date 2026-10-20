import { describe, expect, it, vi } from "vitest";

import {
  readSourcingRunSources,
  type SourcingRunSourceQueryExecutor,
} from "../src/sourcing-run-sources.ts";

const ids = {
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  role: "33333333-3333-4333-8333-333333333333",
  runA: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  runB: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

function read(answer: unknown, runIds: readonly string[] = [ids.runA]) {
  const execute = vi.fn().mockResolvedValue(answer);
  return {
    execute,
    result: readSourcingRunSources(
      execute as unknown as SourcingRunSourceQueryExecutor,
      {
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        roleId: ids.role,
        runIds,
      },
    ),
  };
}

describe("readSourcingRunSources", () => {
  it("keys each run's source and requester by its lower-cased id", async () => {
    const { result, execute } = read(
      [
        {
          outcome: "loaded",
          sourcesJson: [
            {
              requestedByName: "Synthetic Operator",
              runId: ids.runA.toUpperCase(),
              source: "linkedin_url_import",
            },
            { requestedByName: null, runId: ids.runB, source: "crust_search" },
          ],
        },
      ],
      [ids.runA, ids.runB],
    );

    const sources = await result;

    expect(sources.get(ids.runA)).toEqual({
      requestedByName: "Synthetic Operator",
      source: "linkedin_url_import",
    });
    expect(sources.get(ids.runB)).toEqual({
      requestedByName: null,
      source: "crust_search",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMember,
      ids.actorAuth,
      ids.role,
      [ids.runA, ids.runB],
    ]);
  });

  it("leaves a run the door did not name out of the map", async () => {
    const { result } = read([{ outcome: "loaded", sourcesJson: [] }]);
    expect((await result).size).toBe(0);
  });

  it.each([
    ["no run id", []],
    [
      "more than fifty run ids",
      Array.from(
        { length: 51 },
        (_, index) =>
          `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
      ),
    ],
    ["a run id that is not a UUID", ["nope"]],
  ])("refuses %s before it queries", async (_name, runIds) => {
    const { result, execute } = read([], runIds);
    await expect(result).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-array answer", { outcome: "loaded" }],
    [
      "two rows",
      [
        { outcome: "loaded", sourcesJson: [] },
        { outcome: "loaded", sourcesJson: [] },
      ],
    ],
    ["a refusal", [{ outcome: "actor_forbidden", sourcesJson: null }]],
    ["an extra answer key", [{ extra: 1, outcome: "loaded", sourcesJson: [] }]],
    ["a non-list payload", [{ outcome: "loaded", sourcesJson: {} }]],
    [
      "a run id that is not a UUID",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            { requestedByName: null, runId: "x", source: "crust_search" },
          ],
        },
      ],
    ],
    [
      "a requester name that is not text",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            { requestedByName: 7, runId: ids.runA, source: "crust_search" },
          ],
        },
      ],
    ],
  ])("refuses %s", async (_name, answer) => {
    const { result } = read(answer);
    await expect(result).rejects.toThrow();
  });
});
