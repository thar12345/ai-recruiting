import { describe, expect, it, vi } from "vitest";

import type { LoadRoleCandidatesCommand } from "@provena/application";
import { candidatePipelineStates } from "@provena/domain";

import {
  createRoleCandidatesRepository,
  type RoleCandidatesQueryExecutor,
} from "../src/role-candidates-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  firstCandidacyId: "33333333-3333-4333-8333-333333333333",
  firstPersonId: "44444444-4444-4444-8444-444444444444",
  roleId: "66666666-6666-4666-8666-666666666666",
  secondCandidacyId: "55555555-5555-4555-8555-555555555555",
  secondPersonId: "77777777-7777-4777-8777-777777777777",
};
const safeError = "The role candidates are unavailable.";

const command: LoadRoleCandidatesCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  limit: 50,
  offset: 0,
  roleId: ids.roleId,
  state: null,
});

function repository(rows: unknown) {
  const execute = vi.fn<RoleCandidatesQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createRoleCandidatesRepository(execute, () => new Error(safeError)),
  };
}

function counts(overrides: Record<string, number> = {}) {
  return {
    ...Object.fromEntries(candidatePipelineStates.map((state) => [state, 0])),
    ...overrides,
  };
}

function summaryJson(overrides: Record<string, unknown> = {}) {
  return {
    filteredTotal: 2,
    limit: 50,
    offset: 0,
    pageCount: 1,
    roleId: ids.roleId,
    stateCounts: counts({ cpl_approved: 1, surfaced: 1 }),
    total: 2,
    ...overrides,
  };
}

const firstRow = {
  candidacyId: ids.firstCandidacyId,
  currentCompanyName: "Northwind",
  currentState: "cpl_approved",
  currentTitle: "Staff Engineer",
  fullName: "Ada Pipeline",
  linkedinOnly: true,
  lockVersion: "3",
  personId: ids.firstPersonId,
  score: "87.5000",
  stateSince: "2026-09-02T13:00:00+00:00",
  tier: 1,
};
const secondRow = {
  ...firstRow,
  candidacyId: ids.secondCandidacyId,
  currentCompanyName: null,
  currentState: "surfaced",
  currentTitle: null,
  fullName: "Bea Pipeline",
  linkedinOnly: false,
  lockVersion: "0",
  personId: ids.secondPersonId,
  score: null,
  tier: null,
};

const loadedResult = (
  summary: unknown = summaryJson(),
  pageRows: readonly unknown[] = [firstRow, secondRow],
) => [
  { outcome: "loaded", rowJson: null, summaryJson: summary },
  ...pageRows.map((rowJson) => ({
    outcome: "loaded",
    rowJson,
    summaryJson: null,
  })),
];

describe("loadRoleCandidates", () => {
  it("passes the command to the door and returns the summary and rows", async () => {
    const { execute, port } = repository(loadedResult());

    const result = await port.loadRoleCandidates(command);

    expect(result).toEqual({
      outcome: "loaded",
      rows: [
        {
          candidacyId: ids.firstCandidacyId,
          currentCompanyName: "Northwind",
          currentState: "cpl_approved",
          currentTitle: "Staff Engineer",
          fullName: "Ada Pipeline",
          linkedinOnly: true,
          lockVersion: "3",
          personId: ids.firstPersonId,
          score: "87.5000",
          stateSince: new Date("2026-09-02T13:00:00Z"),
          tier: 1,
        },
        {
          candidacyId: ids.secondCandidacyId,
          currentCompanyName: null,
          currentState: "surfaced",
          currentTitle: null,
          fullName: "Bea Pipeline",
          linkedinOnly: false,
          lockVersion: "0",
          personId: ids.secondPersonId,
          score: null,
          stateSince: new Date("2026-09-02T13:00:00Z"),
          tier: null,
        },
      ],
      summary: {
        filteredTotal: 2,
        limit: 50,
        offset: 0,
        pageCount: 1,
        roleId: ids.roleId,
        stateCounts: counts({ cpl_approved: 1, surfaced: 1 }),
        total: 2,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      null,
      0,
      50,
    ]);
  });

  it("returns the summary alone for a Role with no candidacies", async () => {
    const { port } = repository(
      loadedResult(
        summaryJson({
          filteredTotal: 0,
          pageCount: 0,
          stateCounts: counts(),
          total: 0,
        }),
        [],
      ),
    );

    await expect(port.loadRoleCandidates(command)).resolves.toMatchObject({
      outcome: "loaded",
      rows: [],
      summary: { filteredTotal: 0, pageCount: 0, total: 0 },
    });
  });

  it("sends a state filter and expects only that state back", async () => {
    const filtered = { ...command, state: "surfaced" } as const;
    const { execute, port } = repository(
      loadedResult(
        summaryJson({
          filteredTotal: 1,
          pageCount: 1,
        }),
        [secondRow],
      ),
    );

    const result = await port.loadRoleCandidates(filtered);

    expect(result).toMatchObject({
      outcome: "loaded",
      summary: { filteredTotal: 1, total: 2 },
    });
    expect(execute.mock.calls[0]?.slice(4, 6)).toEqual(["surfaced", 0]);
  });

  it("accepts a page past the end that holds no rows", async () => {
    const { port } = repository(loadedResult(summaryJson({ offset: 100 }), []));

    await expect(
      port.loadRoleCandidates({ ...command, offset: 100 }),
    ).resolves.toMatchObject({ outcome: "loaded", rows: [] });
  });

  it.each(["actor_forbidden", "invalid_request", "role_not_found"] as const)(
    "returns the %s refusal",
    async (outcome) => {
      const { port } = repository([
        { outcome, rowJson: null, summaryJson: null },
      ]);

      await expect(port.loadRoleCandidates(command)).resolves.toEqual({
        outcome,
      });
    },
  );

  it.each([
    ["an unknown role", { roleId: "not-a-uuid" }],
    ["an unknown member", { actorMemberId: "not-a-uuid" }],
    ["an unknown auth user", { actorAuthUserId: "not-a-uuid" }],
    ["an unknown state", { state: "paused" }],
    ["a negative offset", { offset: -1 }],
    ["a fractional offset", { offset: 1.5 }],
    ["a zero limit", { limit: 0 }],
    ["an oversized limit", { limit: 101 }],
  ])("refuses %s without calling the database", async (_name, overrides) => {
    const { execute, port } = repository(loadedResult());

    await expect(
      port.loadRoleCandidates({
        ...command,
        ...overrides,
      } as LoadRoleCandidatesCommand),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["a non-array result", { outcome: "loaded" }],
    [
      "an unknown outcome",
      [{ outcome: "paused", rowJson: null, summaryJson: null }],
    ],
    [
      "a refusal with rows after it",
      [
        { outcome: "role_not_found", rowJson: null, summaryJson: null },
        { outcome: "loaded", rowJson: firstRow, summaryJson: null },
      ],
    ],
    [
      "a refusal with a payload",
      [
        {
          outcome: "actor_forbidden",
          rowJson: null,
          summaryJson: summaryJson(),
        },
      ],
    ],
    ["an extra column", [{ ...loadedResult()[0], extra: 1 }]],
    [
      "a summary that is not first",
      [
        { outcome: "loaded", rowJson: firstRow, summaryJson: null },
        ...loadedResult(summaryJson(), []),
      ],
    ],
    [
      "a second summary",
      [
        ...loadedResult(),
        { outcome: "loaded", rowJson: null, summaryJson: summaryJson() },
      ],
    ],
    [
      "a row with a summary",
      [
        ...loadedResult(summaryJson(), [firstRow]).slice(0, 1),
        { outcome: "loaded", rowJson: secondRow, summaryJson: summaryJson() },
      ],
    ],
  ])("refuses a malformed result: %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });

  it.each([
    ["a missing state count", summaryJson({ stateCounts: { surfaced: 1 } })],
    [
      "an unknown state count",
      summaryJson({
        stateCounts: { ...counts({ cpl_approved: 1, surfaced: 1 }), paused: 0 },
      }),
    ],
    [
      "a fractional count",
      summaryJson({
        stateCounts: counts({ cpl_approved: 1.5, surfaced: 0.5 }),
      }),
    ],
    [
      "a negative count",
      summaryJson({ stateCounts: counts({ cpl_approved: 3, surfaced: -1 }) }),
    ],
    ["a total that is not the sum", summaryJson({ total: 3 })],
    [
      "a filtered total that is not the total",
      summaryJson({ filteredTotal: 1 }),
    ],
    ["a page count that does not follow", summaryJson({ pageCount: 2 })],
    ["another Role", summaryJson({ roleId: ids.firstPersonId })],
    ["another offset", summaryJson({ offset: 50 })],
    ["another limit", summaryJson({ limit: 25, pageCount: 1 })],
    ["an extra key", summaryJson({ extra: true })],
    ["no summary object", null],
  ])("refuses a summary with %s", async (_name, summary) => {
    const { port } = repository(loadedResult(summary));

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });

  it.each([
    ["an unknown state", { currentState: "paused" }],
    ["a bad candidacy id", { candidacyId: "not-a-uuid" }],
    ["a bad person id", { personId: "not-a-uuid" }],
    ["an empty name", { fullName: "" }],
    ["an empty title", { currentTitle: "" }],
    ["a non-string company", { currentCompanyName: 7 }],
    ["a tier of four", { tier: 4 }],
    ["a text tier", { tier: "1" }],
    ["a numeric score", { score: 87.5 }],
    ["a score of 100.5", { score: "100.5000" }],
    ["a score without decimals", { score: "87" }],
    ["a bad version", { lockVersion: "-1" }],
    ["a version beyond bigint", { lockVersion: "9223372036854775808" }],
    ["a bad time", { stateSince: "yesterday" }],
    ["a text linkedin flag", { linkedinOnly: "false" }],
    ["an extra key", { extra: true }],
  ])("refuses a row with %s", async (_name, overrides) => {
    const { port } = repository(
      loadedResult(
        summaryJson({
          filteredTotal: 1,
          pageCount: 1,
          stateCounts: counts({ cpl_approved: 1 }),
          total: 1,
        }),
        [{ ...firstRow, ...overrides }],
      ),
    );

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });

  it("refuses a page whose rows do not match the summary", async () => {
    const { port } = repository(loadedResult(summaryJson(), [firstRow]));

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });

  it("refuses a row outside the requested state", async () => {
    const { port } = repository(
      loadedResult(summaryJson({ filteredTotal: 1, pageCount: 1 }), [firstRow]),
    );

    await expect(
      port.loadRoleCandidates({ ...command, state: "surfaced" }),
    ).rejects.toThrow(safeError);
  });

  it("refuses a repeated candidacy", async () => {
    const { port } = repository(
      loadedResult(summaryJson(), [firstRow, firstRow]),
    );

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });

  it("refuses more rows than the limit", async () => {
    const { port } = repository(
      loadedResult(summaryJson({ limit: 1, pageCount: 2 }), [
        firstRow,
        secondRow,
      ]),
    );

    await expect(
      port.loadRoleCandidates({ ...command, limit: 1 }),
    ).rejects.toThrow(safeError);
  });

  it("raises the safe error when the query fails", async () => {
    const execute = vi
      .fn<RoleCandidatesQueryExecutor>()
      .mockRejectedValue(new Error("connection string leaked"));
    const port = createRoleCandidatesRepository(
      execute,
      () => new Error(safeError),
    );

    await expect(port.loadRoleCandidates(command)).rejects.toThrow(safeError);
  });
});
