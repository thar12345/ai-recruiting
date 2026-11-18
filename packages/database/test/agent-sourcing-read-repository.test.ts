import { describe, expect, it, vi } from "vitest";

import {
  createAgentPackSuppressionRepository,
  createAgentRoleBriefRepository,
  createAgentSourcingFeedbackRepository,
  createAgentSourcingPacksRepository,
  createAgentSourcingResultsRepository,
  createAgentSourcingThreadRepository,
  type AgentSourcingReadQueryExecutor,
} from "../src/agent-sourcing-read-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  companyId: "33333333-3333-4333-8333-333333333330",
  personId: "44444444-4444-4444-8444-444444444441",
  resultOne: "55555555-5555-4555-8555-555555555551",
  resultTwo: "55555555-5555-4555-8555-555555555552",
  roleId: "33333333-3333-4333-8333-333333333331",
  runId: "66666666-6666-4666-8666-666666666661",
  runOlder: "66666666-6666-4666-8666-666666666660",
  threadId: "77777777-7777-4777-8777-777777777771",
  versionId: "88888888-8888-4888-8888-888888888881",
};
const actor = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
};
const safeError = "The agent sourcing reads are unavailable.";

function executor(rows: unknown) {
  const execute = vi
    .fn<AgentSourcingReadQueryExecutor>()
    .mockResolvedValue(rows);
  return execute;
}

const packJson = (overrides: Record<string, unknown> = {}) => ({
  createdAt: "2026-11-13T08:31:46.93267+00:00",
  matchCount: 2,
  nearMissCount: 1,
  readable: true,
  requirements: null,
  runId: ids.runId,
  runNumber: 3,
  source: "crust_search",
  status: "completed",
  strategyId: ids.threadId,
  strategyVersionId: ids.versionId,
  threadNumber: 2,
  ...overrides,
});
const packsRows = (packs: unknown[], totalCount = packs.length) => [
  { outcome: "loaded", packsJson: packs, totalCount },
];

describe("the agent sourcing packs repository", () => {
  const listCommand = { ...actor, limit: 5, roleId: ids.roleId, runId: null };
  const oneCommand = { ...listCommand, limit: 1, runId: ids.runId };
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentSourcingPacksRepository(execute, () => new Error(safeError));

  it("reads the list with the command's values", async () => {
    const execute = executor(
      packsRows(
        [
          packJson(),
          packJson({
            runId: ids.runOlder,
            runNumber: 1,
            status: "failed",
            readable: false,
          }),
        ],
        4,
      ),
    );

    const result = await create(execute).loadAgentSourcingPacks(listCommand);

    expect(result).toEqual({
      outcome: "loaded",
      packs: [
        {
          createdAt: new Date("2026-11-13T08:31:46.932Z"),
          matchCount: 2,
          nearMissCount: 1,
          readable: true,
          requirements: null,
          runId: ids.runId,
          runNumber: 3,
          source: "crust_search",
          status: "completed",
          strategyId: ids.threadId,
          strategyVersionId: ids.versionId,
          threadNumber: 2,
        },
        expect.objectContaining({ readable: false, runNumber: 1 }),
      ],
      totalCount: 4,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      null,
      5,
    ]);
  });

  it("reads one run with its requirements in order", async () => {
    const requirements = [
      { id: "held-the-role", label: "Held the role", protected: false },
      { id: "early-career", label: "Early career", protected: true },
    ];
    const execute = executor(packsRows([packJson({ requirements })]));

    const result = await create(execute).loadAgentSourcingPacks(oneCommand);

    expect(result).toMatchObject({
      outcome: "loaded",
      packs: [{ requirements }],
    });
    expect(execute.mock.calls[0]?.slice(4, 5)).toEqual([ids.runId]);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "run_not_found",
  ])("returns the %s refusal", async (outcome) => {
    const result = await create(
      executor([{ outcome, packsJson: null, totalCount: null }]),
    ).loadAgentSourcingPacks(listCommand);

    expect(result).toEqual({ outcome });
  });

  it("refuses a malformed command without querying", async () => {
    const execute = executor([]);
    const repository = create(execute);

    for (const command of [
      { ...listCommand, limit: 0 },
      { ...listCommand, limit: 21 },
      { ...listCommand, limit: 1.5 },
      { ...listCommand, roleId: "not-a-role" },
      { ...listCommand, runId: "not-a-run" },
      { ...listCommand, actorMemberId: "nope" },
    ]) {
      await expect(repository.loadAgentSourcingPacks(command)).resolves.toEqual(
        {
          outcome: "invalid_request",
        },
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown key", [{ ...packJson(), extra: 1 }]],
    [
      "a missing key",
      [
        Object.fromEntries(
          Object.entries(packJson()).filter(([key]) => key !== "readable"),
        ),
      ],
    ],
    ["an unknown source", [packJson({ source: "candidate_csv" })]],
    ["an unknown status", [packJson({ status: "cancelled" })]],
    ["a bad date", [packJson({ createdAt: "yesterday" })]],
    ["a bad run id", [packJson({ runId: "run" })]],
    ["a zero run number", [packJson({ runNumber: 0 })]],
    ["a negative count", [packJson({ matchCount: -1 })]],
    ["requirements on a list", [packJson({ requirements: [] })]],
    [
      "more packs than asked",
      Array.from({ length: 6 }, (_, index) =>
        packJson({
          runId: `66666666-6666-4666-8666-66666666660${String(index)}`,
          runNumber: 9 - index,
        }),
      ),
    ],
    ["a repeated pack", [packJson(), packJson()]],
    [
      "packs out of order",
      [
        packJson({ runNumber: 1 }),
        packJson({ runId: ids.runOlder, runNumber: 2 }),
      ],
    ],
  ])("refuses a result with %s", async (_name, packs) => {
    await expect(
      create(executor(packsRows(packs, 10))).loadAgentSourcingPacks(
        listCommand,
      ),
    ).rejects.toThrow(safeError);
  });

  it("refuses requirements that are malformed, repeated or too many", async () => {
    const bad = [
      [{ id: "a", label: "A", protected: "no" }],
      [{ id: "a", label: "A" }],
      [
        { id: "a", label: "A", protected: false },
        { id: "a", label: "B", protected: false },
      ],
      [{ id: "", label: "A", protected: false }],
      [{ id: "a", label: "x".repeat(201), protected: false }],
      Array.from({ length: 13 }, (_, index) => ({
        id: `r${String(index)}`,
        label: "R",
        protected: false,
      })),
    ];
    for (const requirements of bad) {
      await expect(
        create(
          executor(packsRows([packJson({ requirements })])),
        ).loadAgentSourcingPacks(oneCommand),
      ).rejects.toThrow(safeError);
    }
  });

  it("refuses a run the command did not ask for, and a list for a run", async () => {
    await expect(
      create(
        executor(
          packsRows([packJson({ runId: ids.runOlder, requirements: [] })]),
        ),
      ).loadAgentSourcingPacks(oneCommand),
    ).rejects.toThrow(safeError);
    await expect(
      create(executor(packsRows([packJson()]))).loadAgentSourcingPacks(
        oneCommand,
      ),
    ).rejects.toThrow(safeError);
  });

  it.each([
    ["no row", []],
    ["two rows", [packsRows([])[0], packsRows([])[0]]],
    [
      "an unknown outcome",
      [{ outcome: "elsewhere", packsJson: null, totalCount: null }],
    ],
    [
      "a refusal that carries data",
      [{ outcome: "actor_forbidden", packsJson: [], totalCount: 0 }],
    ],
    [
      "a loaded row without a total",
      [{ outcome: "loaded", packsJson: [], totalCount: null }],
    ],
    [
      "an extra column",
      [{ outcome: "loaded", packsJson: [], totalCount: 0, extra: 1 }],
    ],
    ["a non-array", "no rows"],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      create(executor(rows)).loadAgentSourcingPacks(listCommand),
    ).rejects.toThrow(safeError);
  });

  it("raises the injected error when the query fails", async () => {
    const execute = vi
      .fn<AgentSourcingReadQueryExecutor>()
      .mockRejectedValue(
        new Error("connection lost for synthetic.candidate@example.com"),
      );

    await expect(
      create(execute).loadAgentSourcingPacks(listCommand),
    ).rejects.toThrow(safeError);
  });
});

const evidenceJson = {
  closeness: 1,
  evaluatorVersion: 2,
  judgement: { state: "none" },
  profileSchemaVersion: 2,
  provider: "exa",
  requirements: [
    {
      closeness: 1,
      evidence: {},
      id: "held-the-role",
      judgement: null,
      status: "pass",
    },
  ],
  schemaVersion: 7,
};
const resultRow = (overrides: Record<string, unknown> = {}) => ({
  band: "match",
  checklistEvidence: evidenceJson,
  outcome: "loaded",
  personId: ids.personId,
  resultId: ids.resultOne,
  ...overrides,
});
const marker = {
  band: null,
  checklistEvidence: null,
  outcome: "loaded",
  personId: null,
  resultId: null,
};

describe("the agent sourcing results repository", () => {
  const command = {
    ...actor,
    resultIds: [ids.resultOne, ids.resultTwo],
    roleId: ids.roleId,
    runId: ids.runId,
  };
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentSourcingResultsRepository(execute, () => new Error(safeError));

  it("reads the people and evidence after the marker", async () => {
    const execute = executor([
      marker,
      resultRow(),
      resultRow({
        band: "near_miss",
        checklistEvidence: null,
        personId: ids.companyId,
        resultId: ids.resultTwo,
      }),
    ]);

    const result = await create(execute).loadAgentSourcingResults(command);

    expect(result).toMatchObject({
      outcome: "loaded",
      rows: [
        { band: "match", personId: ids.personId, resultId: ids.resultOne },
        { band: "near_miss", checklistEvidence: null, resultId: ids.resultTwo },
      ],
    });
    expect(
      result.outcome === "loaded" && result.rows[0]?.checklistEvidence,
    ).toMatchObject({
      schemaVersion: 7,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      ids.runId,
      [ids.resultOne, ids.resultTwo],
    ]);
  });

  it("answers the marker alone as a read that matched nothing", async () => {
    await expect(
      create(executor([marker])).loadAgentSourcingResults(command),
    ).resolves.toEqual({ outcome: "loaded", rows: [] });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "run_not_found",
  ])("returns the %s refusal", async (outcome) => {
    await expect(
      create(executor([{ ...marker, outcome }])).loadAgentSourcingResults(
        command,
      ),
    ).resolves.toEqual({ outcome });
  });

  it("refuses a malformed command without querying", async () => {
    const execute = executor([]);
    const repository = create(execute);

    for (const bad of [
      { ...command, resultIds: [] },
      {
        ...command,
        resultIds: Array.from({ length: 101 }, () => ids.resultOne),
      },
      { ...command, resultIds: ["nope"] },
      { ...command, runId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, actorAuthUserId: "nope" },
    ]) {
      await expect(repository.loadAgentSourcingResults(bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no row", []],
    [
      "a marker that carries a result",
      [{ ...marker, resultId: ids.resultOne }],
    ],
    [
      "a refusal that carries a result",
      [{ ...marker, outcome: "run_not_found", band: "match" }],
    ],
    [
      "a refusal with rows after it",
      [{ ...marker, outcome: "run_not_found" }, resultRow()],
    ],
    ["an unknown outcome", [{ ...marker, outcome: "elsewhere" }]],
    [
      "a row after a non-loaded envelope",
      [marker, { ...resultRow(), outcome: "run_not_found" }],
    ],
    [
      "a result nobody asked for",
      [marker, resultRow({ resultId: ids.companyId })],
    ],
    ["a hidden band", [marker, resultRow({ band: "hidden" })]],
    ["a repeated result", [marker, resultRow(), resultRow()]],
    ["a bad person id", [marker, resultRow({ personId: "someone" })]],
    [
      "malformed evidence",
      [marker, resultRow({ checklistEvidence: { schemaVersion: 99 } })],
    ],
    ["an extra column", [{ ...marker, extra: 1 }]],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      create(executor(rows)).loadAgentSourcingResults(command),
    ).rejects.toThrow(safeError);
  });
});

const item = (
  section: string,
  ordinal: number,
  text = "An item",
  truncated = false,
) => ({
  ordinal,
  section,
  text,
  truncated,
});
const rocket = "\u{1F680}";
const briefJson = (overrides: Record<string, unknown> = {}) => ({
  companyBrain: {
    itemCount: 1,
    items: [item("what_they_do", 0)],
    versionId: ids.versionId,
    versionNumber: 1,
  },
  companyId: ids.companyId,
  companyName: "Northwind Synthetic",
  companySlug: "northwind-synthetic",
  jobDescription: {
    characterCount: 12,
    fetchStatus: "succeeded",
    sourceKind: "url",
    text: "Staff role.",
    truncated: false,
    versionId: ids.versionId,
  },
  roleBrain: {
    itemCount: 2,
    items: [item("must_have", 0), item("anti_pattern", 0)],
    state: "approved",
    versionId: ids.versionId,
    versionNumber: 1,
  },
  roleId: ids.roleId,
  roleStatus: "active",
  roleTitle: "Staff Engineer",
  ...overrides,
});

describe("the agent Role brief repository", () => {
  const command = { ...actor, roleId: ids.roleId };
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentRoleBriefRepository(execute, () => new Error(safeError));

  it("reads the brief", async () => {
    const execute = executor([{ briefJson: briefJson(), outcome: "loaded" }]);

    const result = await create(execute).loadAgentRoleBrief(command);

    expect(result).toEqual({
      brief: briefJson(),
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
    ]);
  });

  it("reads a Role with no Brain and no job description", async () => {
    const bare = briefJson({
      companyBrain: {
        itemCount: 0,
        items: [],
        versionId: null,
        versionNumber: null,
      },
      jobDescription: null,
      roleBrain: {
        itemCount: 0,
        items: [],
        state: "absent",
        versionId: null,
        versionNumber: null,
      },
    });

    await expect(
      create(
        executor([{ briefJson: bare, outcome: "loaded" }]),
      ).loadAgentRoleBrief(command),
    ).resolves.toEqual({ brief: bare, outcome: "loaded" });
  });

  it("reads texts made of astral characters, counted as the database counts them", async () => {
    // left(…, 856) keeps 856 code points, which are 1,712 UTF-16 units.
    const brief = briefJson({
      companyBrain: {
        itemCount: 2,
        items: [
          item("what_they_do", 0, rocket.repeat(856), true),
          item("what_they_do", 1, rocket.repeat(300)),
        ],
        versionId: ids.versionId,
        versionNumber: 1,
      },
      jobDescription: {
        characterCount: 9000,
        fetchStatus: "succeeded",
        sourceKind: "url",
        text: rocket.repeat(8256),
        truncated: true,
        versionId: ids.versionId,
      },
    });

    await expect(
      create(
        executor([{ briefJson: brief, outcome: "loaded" }]),
      ).loadAgentRoleBrief(command),
    ).resolves.toEqual({ brief, outcome: "loaded" });
  });

  it("reads items and a job description cut at the margin and just inside it", async () => {
    const brief = briefJson({
      companyBrain: {
        itemCount: 3,
        items: [
          item("what_they_do", 0, "x".repeat(856), true),
          item("what_they_do", 1, "y".repeat(855)),
          item("what_they_do", 2, "z".repeat(856)),
        ],
        versionId: ids.versionId,
        versionNumber: 1,
      },
      jobDescription: {
        characterCount: 8256,
        fetchStatus: "succeeded",
        sourceKind: "url",
        text: "j".repeat(8256),
        truncated: false,
        versionId: ids.versionId,
      },
    });

    await expect(
      create(
        executor([{ briefJson: brief, outcome: "loaded" }]),
      ).loadAgentRoleBrief(command),
    ).resolves.toEqual({ brief, outcome: "loaded" });
  });

  it.each(["actor_forbidden", "invalid_request", "role_not_found"])(
    "returns the %s refusal",
    async (outcome) => {
      await expect(
        create(executor([{ briefJson: null, outcome }])).loadAgentRoleBrief(
          command,
        ),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses a malformed command without querying", async () => {
    const execute = executor([]);

    await expect(
      create(execute).loadAgentRoleBrief({ ...command, roleId: "nope" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      create(execute).loadAgentRoleBrief({ ...command, actorMemberId: "nope" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown key", briefJson({ hiringManager: "x" })],
    ["another Role", briefJson({ roleId: ids.companyId })],
    ["an unknown role status", briefJson({ roleStatus: "deleted" })],
    [
      "an unknown brain state",
      briefJson({
        roleBrain: {
          itemCount: 0,
          items: [],
          state: "stale",
          versionId: null,
          versionNumber: null,
        },
      }),
    ],
    [
      "a transcript key on the Role Brain",
      briefJson({
        roleBrain: {
          itemCount: 0,
          items: [],
          lines: [],
          state: "absent",
          versionId: null,
          versionNumber: null,
        },
      }),
    ],
    [
      "an item over 856 characters",
      briefJson({
        roleBrain: {
          itemCount: 1,
          items: [item("must_have", 0, "x".repeat(857), true)],
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "an item of 857 astral characters, which is 857 and not 1,714",
      briefJson({
        roleBrain: {
          itemCount: 1,
          items: [item("must_have", 0, rocket.repeat(857), true)],
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "an item that says it was cut but is shorter than the cut",
      briefJson({
        roleBrain: {
          itemCount: 1,
          items: [item("must_have", 0, "x".repeat(600), true)],
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "an item without its truncated flag",
      briefJson({
        roleBrain: {
          itemCount: 1,
          items: [{ ordinal: 0, section: "must_have", text: "x" }],
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "an item over 856 characters that does not say it was cut",
      briefJson({
        roleBrain: {
          itemCount: 1,
          items: [item("must_have", 0, "x".repeat(857))],
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "more than 80 items",
      briefJson({
        roleBrain: {
          itemCount: 81,
          items: Array.from({ length: 81 }, (_, index) =>
            item("must_have", index),
          ),
          state: "approved",
          versionId: ids.versionId,
          versionNumber: 1,
        },
      }),
    ],
    [
      "more items than it counts",
      briefJson({
        companyBrain: {
          itemCount: 0,
          items: [item("what_they_do", 0)],
          versionId: null,
          versionNumber: null,
        },
      }),
    ],
    [
      "an item with a speaker",
      briefJson({
        companyBrain: {
          itemCount: 1,
          items: [{ ...item("what_they_do", 0), speaker: "x" }],
          versionId: null,
          versionNumber: null,
        },
      }),
    ],
    [
      "a source URL on the job description",
      briefJson({
        jobDescription: {
          characterCount: 1,
          fetchStatus: "succeeded",
          sourceKind: "url",
          sourceUrl: "https://x",
          text: "a",
          truncated: false,
          versionId: ids.versionId,
        },
      }),
    ],
    [
      "an unknown source kind",
      briefJson({
        jobDescription: {
          characterCount: 1,
          fetchStatus: "succeeded",
          sourceKind: "email",
          text: "a",
          truncated: false,
          versionId: ids.versionId,
        },
      }),
    ],
    [
      "a job description over 8,256 characters",
      briefJson({
        jobDescription: {
          characterCount: 9000,
          fetchStatus: "succeeded",
          sourceKind: "url",
          text: "x".repeat(8257),
          truncated: true,
          versionId: ids.versionId,
        },
      }),
    ],
    [
      "a job description of 8,257 astral characters",
      briefJson({
        jobDescription: {
          characterCount: 9000,
          fetchStatus: "succeeded",
          sourceKind: "url",
          text: rocket.repeat(8257),
          truncated: true,
          versionId: ids.versionId,
        },
      }),
    ],
    [
      "a job description cut inside the margin",
      briefJson({
        jobDescription: {
          characterCount: 8100,
          fetchStatus: "succeeded",
          sourceKind: "url",
          text: "x".repeat(8000),
          truncated: true,
          versionId: ids.versionId,
        },
      }),
    ],
    [
      "a truncation flag that disagrees with the length",
      briefJson({
        jobDescription: {
          characterCount: 9000,
          fetchStatus: "succeeded",
          sourceKind: "url",
          text: "x",
          truncated: false,
          versionId: ids.versionId,
        },
      }),
    ],
  ])("refuses a brief with %s", async (_name, brief) => {
    await expect(
      create(
        executor([{ briefJson: brief, outcome: "loaded" }]),
      ).loadAgentRoleBrief(command),
    ).rejects.toThrow(safeError);
  });

  it.each([
    ["no row", []],
    [
      "two rows",
      [
        { briefJson: null, outcome: "role_not_found" },
        { briefJson: null, outcome: "role_not_found" },
      ],
    ],
    [
      "a refusal that carries a brief",
      [{ briefJson: briefJson(), outcome: "role_not_found" }],
    ],
    ["an unknown outcome", [{ briefJson: null, outcome: "run_not_found" }]],
    [
      "an extra column",
      [{ briefJson: null, extra: 1, outcome: "role_not_found" }],
    ],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      create(executor(rows)).loadAgentRoleBrief(command),
    ).rejects.toThrow(safeError);
  });
});

describe("the agent pack suppression repository", () => {
  const command = {
    ...actor,
    resultIds: [ids.resultOne, ids.resultTwo],
    roleId: ids.roleId,
    runId: ids.runId,
  };
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentPackSuppressionRepository(execute, () => new Error(safeError));
  const loaded = (overrides: Record<string, unknown> = {}) => [
    {
      approvedCount: 3,
      approvedSuppressedCount: 1,
      outcome: "loaded",
      suppressedResultIds: [ids.resultTwo],
      ...overrides,
    },
  ];

  it("reads the suppressed results and the approved counts with the command's values", async () => {
    const execute = executor(loaded());

    await expect(
      create(execute).loadAgentPackSuppression(command),
    ).resolves.toEqual({
      approvedCount: 3,
      approvedSuppressedCount: 1,
      outcome: "loaded",
      suppressedResultIds: [ids.resultTwo],
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      ids.runId,
      [ids.resultOne, ids.resultTwo],
    ]);
  });

  it("reads the counts for no shown results", async () => {
    await expect(
      create(
        executor(loaded({ suppressedResultIds: [] })),
      ).loadAgentPackSuppression({ ...command, resultIds: [] }),
    ).resolves.toMatchObject({ outcome: "loaded", suppressedResultIds: [] });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "run_not_found",
  ])("passes a %s refusal through", async (outcome) => {
    await expect(
      create(
        executor([
          {
            approvedCount: null,
            approvedSuppressedCount: null,
            outcome,
            suppressedResultIds: null,
          },
        ]),
      ).loadAgentPackSuppression(command),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["a malformed actor", { actorMemberId: "invalid" }],
    ["a malformed Role", { roleId: "invalid" }],
    ["a malformed run", { runId: "invalid" }],
    ["a malformed result id", { resultIds: ["invalid"] }],
    [
      "more than 100 results",
      { resultIds: Array.from({ length: 101 }, () => ids.resultOne) },
    ],
  ])("refuses %s without a database call", async (_label, overrides) => {
    const execute = executor(loaded());
    await expect(
      create(execute).loadAgentPackSuppression({ ...command, ...overrides }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no row", []],
    ["two rows", [...loaded(), ...loaded()]],
    ["an extra key", loaded({ personId: ids.personId })],
    [
      "a result nobody asked about",
      loaded({ suppressedResultIds: [ids.personId] }),
    ],
    [
      "a result named twice",
      loaded({ suppressedResultIds: [ids.resultOne, ids.resultOne] }),
    ],
    ["more suppressed than approved", loaded({ approvedSuppressedCount: 4 })],
    ["a negative count", loaded({ approvedCount: -1 })],
    ["a fractional count", loaded({ approvedCount: 1.5 })],
    ["ids that are not a list", loaded({ suppressedResultIds: null })],
    [
      "a refusal that carries a count",
      [
        {
          approvedCount: 1,
          approvedSuppressedCount: null,
          outcome: "run_not_found",
          suppressedResultIds: null,
        },
      ],
    ],
    ["an outcome outside the vocabulary", loaded({ outcome: "ok" })],
  ])("throws the safe error for %s", async (_label, rows) => {
    await expect(
      create(executor(rows)).loadAgentPackSuppression(command),
    ).rejects.toThrow(safeError);
  });

  it("throws the safe error when the database fails", async () => {
    const execute = vi
      .fn<AgentSourcingReadQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    await expect(
      create(execute).loadAgentPackSuppression(command),
    ).rejects.toThrow(safeError);
  });
});

describe("the agent sourcing thread repository", () => {
  const command = {
    ...actor,
    conversationId: ids.threadId,
    roleId: ids.roleId,
  };
  const briefId = "99999999-9999-4999-8999-999999999991";
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentSourcingThreadRepository(execute, () => new Error(safeError));
  const loaded = (overrides: Record<string, unknown> = {}) => [
    {
      currentVersionBriefId: briefId,
      currentVersionId: ids.versionId,
      outcome: "loaded",
      strategyId: ids.threadId,
      ...overrides,
    },
  ];
  const refusal = (outcome: string) => [
    {
      currentVersionBriefId: null,
      currentVersionId: null,
      outcome,
      strategyId: null,
    },
  ];

  it("reads the thread, its current version and the brief that version was built from", async () => {
    const execute = executor(loaded());
    expect(await create(execute).loadAgentSourcingThread(command)).toEqual({
      currentVersionBriefId: briefId,
      currentVersionId: ids.versionId,
      outcome: "loaded",
      strategyId: ids.threadId,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_agent_sourcing_thread(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.threadId,
      ids.roleId,
    ]);
  });

  it("reads a version with no brief link, and a thread with no version", async () => {
    expect(
      await create(
        executor(
          loaded({ currentVersionBriefId: null, currentVersionId: null }),
        ),
      ).loadAgentSourcingThread(command),
    ).toMatchObject({ currentVersionBriefId: null, currentVersionId: null });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "no_thread",
    "not_found",
    "role_not_found",
  ])("passes the door's %s through", async (outcome) => {
    expect(
      await create(executor(refusal(outcome))).loadAgentSourcingThread(command),
    ).toEqual({ outcome });
  });

  it("refuses a malformed request without asking the database", async () => {
    const execute = executor(loaded());
    for (const bad of [
      { ...command, conversationId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, actorMemberId: "nope" },
    ]) {
      expect(await create(execute).loadAgentSourcingThread(bad)).toEqual({
        outcome: "invalid_request",
      });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", refusal("teapot")],
    [
      "a refusal that carries a thread",
      [{ ...refusal("no_thread")[0], strategyId: ids.threadId }],
    ],
    ["no row", []],
    ["two rows", [...loaded(), ...loaded()]],
    ["a malformed thread id", loaded({ strategyId: "nope" })],
    ["a malformed brief id", loaded({ currentVersionBriefId: "nope" })],
    ["a thread with no id", loaded({ strategyId: null })],
    ["an extra key", loaded({ extra: 1 })],
    ["a missing key", [{ outcome: "loaded", strategyId: ids.threadId }]],
    ["a non-array answer", { outcome: "loaded" }],
  ])("throws the safe error for %s", async (_name, rows) => {
    await expect(
      create(executor(rows)).loadAgentSourcingThread(command),
    ).rejects.toThrow(safeError);
  });

  it("throws the safe error when the database fails", async () => {
    const execute = vi
      .fn<AgentSourcingReadQueryExecutor>()
      .mockRejectedValue(new Error("connection string leaked"));
    await expect(
      create(execute).loadAgentSourcingThread(command),
    ).rejects.toThrow(safeError);
  });
});

describe("the agent sourcing feedback repository", () => {
  const command = {
    ...actor,
    conversationId: ids.threadId,
    roleId: ids.roleId,
    runId: null,
  };
  const itemId = "99999999-9999-4999-8999-999999999992";
  const counts = (oneByOne: number, agentBatch = 0) => ({
    agentBatch,
    oneByOne,
  });
  const feedbackJson = (overrides: Record<string, unknown> = {}) => ({
    brainReasons: [{ counts: counts(1), itemId, text: "Agency recruiters" }],
    customCounts: counts(1),
    decided: { approved: counts(2, 1), rejected: counts(5, 3) },
    packId: ids.runId,
    runCount: 2,
    standardReasons: [
      { code: "too_senior", counts: counts(3, 2) },
      { code: "too_junior", counts: counts(0, 1) },
    ],
    ...overrides,
  });
  const loaded = (feedback: unknown = feedbackJson()) => [
    { feedbackJson: feedback, outcome: "loaded" },
  ];
  const create = (execute: AgentSourcingReadQueryExecutor) =>
    createAgentSourcingFeedbackRepository(execute, () => new Error(safeError));

  it("reads the counts, bulk decisions apart from one-by-one ones", async () => {
    const execute = executor(loaded());
    const outcome = await create(execute).loadAgentSourcingFeedback(command);
    expect(outcome).toEqual({
      feedback: feedbackJson(),
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_agent_sourcing_feedback(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.threadId,
      ids.roleId,
      null,
    ]);
  });

  it("accepts reasons that total more than the rejections, because a rejection can cite several", async () => {
    const multi = feedbackJson({
      brainReasons: [{ counts: counts(2), itemId, text: "Agency recruiters" }],
      customCounts: counts(1),
      decided: { approved: counts(0), rejected: counts(3, 1) },
      standardReasons: [
        { code: "too_senior", counts: counts(3, 1) },
        { code: "too_junior", counts: counts(2, 1) },
        { code: "wrong_industry", counts: counts(1, 1) },
      ],
    });
    expect(
      await create(executor(loaded(multi))).loadAgentSourcingFeedback(command),
    ).toEqual({ feedback: multi, outcome: "loaded" });
  });

  it("sends the run asked for and expects that run back", async () => {
    const execute = executor(loaded());
    await create(execute).loadAgentSourcingFeedback({
      ...command,
      runId: ids.runId,
    });
    expect(execute.mock.calls[0]?.slice(1).at(-1)).toBe(ids.runId);
    await expect(
      create(
        executor(loaded(feedbackJson({ packId: ids.runOlder }))),
      ).loadAgentSourcingFeedback({
        ...command,
        runId: ids.runId,
      }),
    ).rejects.toThrow(safeError);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "no_search",
    "not_found",
    "role_not_found",
    "run_not_found",
  ])("passes the door's %s through", async (outcome) => {
    expect(
      await create(
        executor([{ feedbackJson: null, outcome }]),
      ).loadAgentSourcingFeedback(command),
    ).toEqual({ outcome });
  });

  it("refuses a malformed request without asking the database", async () => {
    const execute = executor(loaded());
    for (const bad of [
      { ...command, conversationId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, runId: "nope" },
    ]) {
      expect(await create(execute).loadAgentSourcingFeedback(bad)).toEqual({
        outcome: "invalid_request",
      });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "no_thread, which this door never says",
      [{ feedbackJson: null, outcome: "no_thread" }],
    ],
    [
      "a refusal that carries counts",
      [{ feedbackJson: feedbackJson(), outcome: "no_search" }],
    ],
    ["no row", []],
    ["two rows", [...loaded(), ...loaded()]],
    ["an extra key on the answer", loaded(feedbackJson({ extra: 1 }))],
    [
      "a missing key on the answer",
      loaded({ ...feedbackJson(), runCount: undefined }),
    ],
    [
      "a free-text key beside a count",
      loaded(feedbackJson({ customCounts: { ...counts(1), text: "x" } })),
    ],
    [
      "a note on a standard reason",
      loaded(
        feedbackJson({
          standardReasons: [
            { code: "too_senior", counts: counts(1), note: "x" },
          ],
        }),
      ),
    ],
    [
      "an unknown standard code",
      loaded(
        feedbackJson({
          standardReasons: [{ code: "too_loud", counts: counts(1) }],
        }),
      ),
    ],
    [
      "a standard code twice",
      loaded(
        feedbackJson({
          standardReasons: [
            { code: "too_senior", counts: counts(1) },
            { code: "too_senior", counts: counts(1) },
          ],
        }),
      ),
    ],
    [
      "a Role Brain item twice",
      loaded(
        feedbackJson({
          brainReasons: [
            { counts: counts(1), itemId, text: "a" },
            { counts: counts(1), itemId, text: "b" },
          ],
        }),
      ),
    ],
    [
      "Role Brain text over 200 characters",
      loaded(
        feedbackJson({
          brainReasons: [{ counts: counts(1), itemId, text: "x".repeat(201) }],
        }),
      ),
    ],
    [
      "blank Role Brain text",
      loaded(
        feedbackJson({
          brainReasons: [{ counts: counts(1), itemId, text: "  " }],
        }),
      ),
    ],
    [
      "a malformed item id",
      loaded(
        feedbackJson({
          brainReasons: [{ counts: counts(1), itemId: "nope", text: "a" }],
        }),
      ),
    ],
    [
      "more than ten Role Brain items",
      loaded(
        feedbackJson({
          brainReasons: Array.from({ length: 11 }, (_, index) => ({
            counts: counts(1),
            itemId: `99999999-9999-4999-8999-9999999999${String(10 + index)}`,
            text: "a",
          })),
          decided: { approved: counts(0), rejected: counts(20) },
          customCounts: counts(0),
        }),
      ),
    ],
    ["a negative count", loaded(feedbackJson({ customCounts: counts(-1) }))],
    ["a fractional count", loaded(feedbackJson({ customCounts: counts(1.5) }))],
    ["no search covered", loaded(feedbackJson({ runCount: 0 }))],
    [
      "a standard reason cited more often than there are rejections",
      loaded(
        feedbackJson({
          decided: { approved: counts(0), rejected: counts(2, 2) },
          standardReasons: [{ code: "too_senior", counts: counts(3, 0) }],
          brainReasons: [],
          customCounts: counts(0),
        }),
      ),
    ],
    [
      "a standard reason cited more often in bulk than there are bulk rejections",
      loaded(
        feedbackJson({
          decided: { approved: counts(0), rejected: counts(4, 1) },
          standardReasons: [{ code: "too_senior", counts: counts(1, 2) }],
          brainReasons: [],
          customCounts: counts(0),
        }),
      ),
    ],
    [
      "a Role Brain reason cited more often than there are rejections",
      loaded(
        feedbackJson({
          decided: { approved: counts(0), rejected: counts(1, 0) },
          standardReasons: [],
          brainReasons: [{ counts: counts(2), itemId, text: "a" }],
          customCounts: counts(0),
        }),
      ),
    ],
    [
      "more reasons than rejections",
      loaded(
        feedbackJson({ decided: { approved: counts(0), rejected: counts(2) } }),
      ),
    ],
    [
      "more custom batch rejections than batch rejections",
      loaded(
        feedbackJson({
          decided: { approved: counts(0), rejected: counts(9, 0) },
          customCounts: counts(0, 1),
        }),
      ),
    ],
    ["a malformed pack id", loaded(feedbackJson({ packId: "nope" }))],
  ])("throws the safe error for %s", async (_name, rows) => {
    await expect(
      create(executor(rows)).loadAgentSourcingFeedback(command),
    ).rejects.toThrow(safeError);
  });

  it("throws the safe error when the database fails", async () => {
    const execute = vi
      .fn<AgentSourcingReadQueryExecutor>()
      .mockRejectedValue(new Error("connection string leaked"));
    await expect(
      create(execute).loadAgentSourcingFeedback(command),
    ).rejects.toThrow(safeError);
  });
});
