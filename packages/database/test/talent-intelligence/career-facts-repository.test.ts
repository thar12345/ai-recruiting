import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  buildPersonCareerFacts,
  unreadablePersonCareerFacts,
  type CareerHistoryInput,
} from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createPersonCareerFactsRepository,
  type PersonCareerFactsQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  first: "11111111-1111-4111-8111-111111111111",
  other: "44444444-4444-4444-8444-444444444444",
  person: "22222222-2222-4222-8222-222222222222",
  snapshot: "33333333-3333-4333-8333-333333333333",
};

function repository(rows: unknown) {
  const execute = vi
    .fn<PersonCareerFactsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createPersonCareerFactsRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

/** The door a call names, from the template the executor received. */
function door(execute: ReturnType<typeof repository>["execute"]): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}

const entry = (overrides: Record<string, unknown> = {}) => ({
  employerDomain: "acme.example",
  employerName: "Acme",
  endDate: null,
  providerCompanyId: "1001",
  startDate: { precision: "month", value: "2023-01" },
  title: "Engineer",
  ...overrides,
});

const history = (overrides: Record<string, unknown> = {}) => ({
  currentEmployment: [entry()],
  evidence: {
    currentOmittedByLimitCount: null,
    currentReceivedCount: null,
    employmentTruncated: false,
    pastOmittedByLimitCount: null,
    pastReceivedCount: null,
  },
  pastEmployment: [],
  provider: "crust",
  schemaVersion: 4,
  ...overrides,
});

const person = (overrides: Record<string, unknown> = {}) => ({
  action: "build",
  history: history(),
  personId: ids.person,
  profileSnapshotId: ids.snapshot,
  reason: "missing",
  ...overrides,
});

const claimed = (overrides: Record<string, unknown> = {}) => ({
  lastId: ids.person,
  outcome: "claimed",
  people: [person()],
  scannedCount: 5,
  ...overrides,
});

const command = {
  after: ids.first.toUpperCase(),
  figuresAsOf: "2026-11-01",
  limit: 100,
  ruleVersion: 1,
  scanLimit: 10_000,
};

describe("claiming people", () => {
  it("calls the door with the limit, the scan limit, the rule, the month and the cursor", async () => {
    const { execute, port } = repository([claimed()]);
    const result = await port.claimPeopleForCareerFacts(command);
    expect(door(execute)).toBe("private.claim_people_for_career_facts");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      100,
      10_000,
      1,
      "2026-11-01",
      ids.first,
    ]);
    expect(result.outcome).toBe("claimed");
  });

  it("reads a person to build with the history the reader makes of the projection", async () => {
    const { port } = repository([claimed()]);
    const result = await port.claimPeopleForCareerFacts(command);
    expect(result).toEqual({
      lastId: ids.person,
      outcome: "claimed",
      scannedCount: 5,
      people: [
        {
          action: "build",
          history: {
            jobs: [
              {
                employerDomain: "acme.example",
                employerName: "Acme",
                endDate: null,
                providerCompanyId: "1001",
                source: "current",
                sourceIndex: 0,
                startDate: { precision: "month", value: "2023-01" },
                title: "Engineer",
              },
            ],
            provider: "crust",
            schemaVersion: 4,
            truncated: false,
          },
          personId: ids.person,
          profileSnapshotId: ids.snapshot,
          reason: "missing",
        },
      ],
    });
  });

  it("hands a history that does not read as the projection on as null", async () => {
    const { port } = repository([
      claimed({
        people: [
          person({ history: history({ extra: "PRIVATE" }) }),
          person({
            history: history({ provider: "exa" }),
            personId: ids.other,
          }),
        ],
      }),
    ]);
    const result = await port.claimPeopleForCareerFacts(command);
    expect(result.outcome === "claimed" && result.people).toEqual([
      expect.objectContaining({ action: "build", history: null }),
      expect.objectContaining({ action: "build", history: null }),
    ]);
  });

  it("reads a person to delete, who has no snapshot and no history", async () => {
    const { port } = repository([
      claimed({
        people: [
          {
            action: "delete",
            history: null,
            personId: ids.person,
            profileSnapshotId: null,
            reason: "snapshot_unusable",
          },
          {
            action: "delete",
            history: null,
            personId: ids.other,
            profileSnapshotId: null,
            reason: "merged",
          },
        ],
      }),
    ]);
    expect(await port.claimPeopleForCareerFacts(command)).toEqual({
      lastId: ids.person,
      outcome: "claimed",
      scannedCount: 5,
      people: [
        { action: "delete", personId: ids.person, reason: "snapshot_unusable" },
        { action: "delete", personId: ids.other, reason: "merged" },
      ],
    });
  });

  it("passes no cursor to start at the beginning", async () => {
    const { execute, port } = repository([claimed()]);
    await port.claimPeopleForCareerFacts({ ...command, after: null });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      100,
      10_000,
      1,
      "2026-11-01",
      null,
    ]);
  });

  it("reads a claim of nobody due, a finished one and a refused one", async () => {
    expect(
      await repository([
        {
          lastId: ids.person,
          outcome: "none_due",
          people: [],
          scannedCount: 40,
        },
      ]).port.claimPeopleForCareerFacts(command),
    ).toEqual({
      lastId: ids.person,
      outcome: "none_due",
      people: [],
      scannedCount: 40,
    });
    expect(
      await repository([
        { lastId: null, outcome: "done", people: [], scannedCount: 0 },
      ]).port.claimPeopleForCareerFacts(command),
    ).toEqual({ lastId: null, outcome: "done", people: [], scannedCount: 0 });
    expect(
      await repository([
        {
          lastId: null,
          outcome: "invalid_request",
          people: null,
          scannedCount: null,
        },
      ]).port.claimPeopleForCareerFacts(command),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([0, 201, 1.5, -1])(
    "refuses a limit of %s before it asks",
    async (limit) => {
      const { execute, port } = repository([claimed()]);
      await expect(
        port.claimPeopleForCareerFacts({ ...command, limit }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a rule version of zero", { ruleVersion: 0 }],
    ["a rule version above 32767", { ruleVersion: 32768 }],
    ["a figures date that is not a month start", { figuresAsOf: "2026-11-02" }],
    ["a figures date that is not a date", { figuresAsOf: "November" }],
    ["a cursor that is not a uuid", { after: "nope" }],
    ["a scan limit of zero", { scanLimit: 0 }],
    ["a scan limit above 10000", { scanLimit: 10_001 }],
    ["a scan limit that is not whole", { scanLimit: 1.5 }],
  ])("refuses %s before it asks", async (_, overrides) => {
    const { execute, port } = repository([claimed()]);
    await expect(
      port.claimPeopleForCareerFacts({ ...command, ...overrides }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an outcome the door does not give", claimed({ outcome: "busy" })],
    ["an extra key", { ...claimed(), extra: 1 }],
    ["no row", []],
    ["two rows", [claimed(), claimed()]],
    ["claimed with nobody", claimed({ people: [] })],
    [
      "done with somebody",
      { lastId: null, outcome: "done", people: [person()], scannedCount: 0 },
    ],
    [
      "done with a cursor",
      { lastId: ids.person, outcome: "done", people: [], scannedCount: 0 },
    ],
    [
      "done having looked at people",
      { lastId: null, outcome: "done", people: [], scannedCount: 3 },
    ],
    [
      "none_due with somebody",
      {
        lastId: ids.person,
        outcome: "none_due",
        people: [person()],
        scannedCount: 5,
      },
    ],
    [
      "none_due with no cursor",
      { lastId: null, outcome: "none_due", people: [], scannedCount: 5 },
    ],
    ["claimed with no cursor", claimed({ lastId: null })],
    ["a cursor that is the one it began at", claimed({ lastId: ids.first })],
    [
      "a cursor behind the one it began at",
      claimed({ lastId: "00000000-0000-4000-8000-000000000000" }),
    ],
    ["a cursor that is not a uuid", claimed({ lastId: "x" })],
    [
      "more people looked at than the scan limit",
      claimed({ scannedCount: 10_001 }),
    ],
    ["fewer people looked at than named", claimed({ scannedCount: 0 })],
    ["no count of people looked at", claimed({ scannedCount: null })],
    [
      "a refusal that names people",
      {
        lastId: null,
        outcome: "invalid_request",
        people: [],
        scannedCount: null,
      },
    ],
    [
      "a person with an extra key",
      claimed({ people: [person({ fullName: "PRIVATE" })] }),
    ],
    ["the same person twice", claimed({ people: [person(), person()] })],
    [
      "a person id that is not a uuid",
      claimed({ people: [person({ personId: "x" })] }),
    ],
    [
      "an action that does not exist",
      claimed({ people: [person({ action: "keep" })] }),
    ],
    [
      "a build reason of a delete",
      claimed({ people: [person({ reason: "merged" })] }),
    ],
    [
      "a build with no snapshot",
      claimed({ people: [person({ profileSnapshotId: null })] }),
    ],
    [
      "a delete reason of a build",
      claimed({
        people: [
          person({
            action: "delete",
            history: null,
            profileSnapshotId: null,
            reason: "missing",
          }),
        ],
      }),
    ],
    [
      "a delete that carries a history",
      claimed({
        people: [
          person({
            action: "delete",
            profileSnapshotId: null,
            reason: "merged",
          }),
        ],
      }),
    ],
    [
      "a delete that carries a snapshot",
      claimed({
        people: [person({ action: "delete", history: null, reason: "merged" })],
      }),
    ],
    [
      "more than 200 people",
      claimed({
        people: Array.from({ length: 201 }, (_, index) =>
          person({
            personId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          }),
        ),
      }),
    ],
  ])("refuses %s", async (_, rows) => {
    const { port } = repository(Array.isArray(rows) ? rows : [rows]);
    await expect(port.claimPeopleForCareerFacts(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("writing facts", () => {
  const input: CareerHistoryInput = {
    jobs: [
      {
        employerDomain: null,
        employerName: "Acme",
        endDate: null,
        providerCompanyId: "1001",
        source: "current",
        sourceIndex: 0,
        startDate: { precision: "month", value: "2023-01" },
        title: "Staff Engineer",
      },
    ],
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
  };
  const facts = buildPersonCareerFacts(input, "2026-11-01");
  const write = {
    facts,
    figuresAsOf: "2026-11-01",
    personId: ids.person.toUpperCase(),
    profileSnapshotId: ids.snapshot,
    ruleVersion: 1,
  };

  it("sends the exact payload the door checks, in the door's argument order", async () => {
    const { execute, port } = repository([
      { linkedCount: 1, outcome: "written", stintCount: 1 },
    ]);
    const result = await port.writePersonCareerFacts(write);
    expect(door(execute)).toBe("private.write_person_career_facts");
    const values = execute.mock.calls[0]!.slice(1);
    expect(values.slice(0, 4)).toEqual([
      ids.person,
      ids.snapshot,
      1,
      "2026-11-01",
    ]);
    const payload = JSON.parse(values[4] as string) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual([
      "buildStatus",
      "currentStintOrdinal",
      "employerCount",
      "historyTruncated",
      "monthsAtCurrentEmployer",
      "monthsInCurrentTitle",
      "monthsSinceLastTitleChange",
      "promotedIntoCurrentTitleHeuristic",
      "promotionsAtCurrentEmployerHeuristic",
      "stints",
      "titleChangesAtCurrentEmployer",
    ]);
    expect(
      Object.keys((payload.stints as Record<string, unknown>[])[0]!).sort(),
    ).toEqual([
      "employerDomain",
      "employerName",
      "endMonth",
      "endPrecision",
      "functionKey",
      "isCurrent",
      "ordinal",
      "providerCompanyId",
      "seniorityMax",
      "seniorityMin",
      "source",
      "sourceIndex",
      "spanEndMonth",
      "spanEndPrecision",
      "spanIsCurrent",
      "spanOrdinal",
      "spanStartMonth",
      "spanStartPrecision",
      "startMonth",
      "startPrecision",
      "title",
      "titleOrdinal",
    ]);
    expect(result).toEqual({
      linkedCount: 1,
      outcome: "written",
      stintCount: 1,
    });
  });

  it("sends only the keys the door expects, whatever the draft carried", async () => {
    const { execute, port } = repository([
      { linkedCount: 0, outcome: "written", stintCount: 0 },
    ]);
    const polluted = {
      ...unreadablePersonCareerFacts(),
      fullName: "PRIVATE_FULL_NAME",
    } as never;
    await port.writePersonCareerFacts({ ...write, facts: polluted });
    expect(execute.mock.calls[0]![5]).not.toContain("PRIVATE");
  });

  it.each([
    "unchanged",
    "stale_snapshot",
    "merged",
    "snapshot_redacted",
    "older_rule",
    "not_found",
    "invalid_request",
  ])("reads %s with no counts", async (outcome) => {
    const { port } = repository([
      { linkedCount: null, outcome, stintCount: null },
    ]);
    expect(await port.writePersonCareerFacts(write)).toEqual({
      linkedCount: null,
      outcome,
      stintCount: null,
    });
  });

  it.each([
    [
      "an outcome the door does not give",
      { linkedCount: null, outcome: "busy", stintCount: null },
    ],
    [
      "written with no counts",
      { linkedCount: null, outcome: "written", stintCount: null },
    ],
    [
      "written with more links than stints",
      { linkedCount: 3, outcome: "written", stintCount: 2 },
    ],
    [
      "written with more than 40 stints",
      { linkedCount: 0, outcome: "written", stintCount: 41 },
    ],
    [
      "a refusal that carries counts",
      { linkedCount: 0, outcome: "merged", stintCount: 0 },
    ],
    [
      "an extra key",
      { extra: 1, linkedCount: 0, outcome: "written", stintCount: 0 },
    ],
  ])("refuses %s", async (_, row) => {
    const { port } = repository([row]);
    await expect(port.writePersonCareerFacts(write)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["a person id that is not a uuid", { personId: "x" }],
    ["a snapshot id that is not a uuid", { profileSnapshotId: "x" }],
    ["a rule version of zero", { ruleVersion: 0 }],
    ["a month that is not a month start", { figuresAsOf: "2026-11-15" }],
    [
      "more than 40 stints",
      {
        facts: {
          ...facts,
          stints: Array.from({ length: 41 }, () => facts.stints[0]!),
        },
      },
    ],
  ])("refuses %s before it asks", async (_, overrides) => {
    const { execute, port } = repository([
      { linkedCount: 0, outcome: "written", stintCount: 0 },
    ]);
    await expect(
      port.writePersonCareerFacts({ ...write, ...overrides }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("deleting facts", () => {
  it.each(["deleted", "kept", "not_found"])("reads %s", async (outcome) => {
    const { execute, port } = repository([{ outcome }]);
    expect(
      await port.deletePersonCareerFacts(ids.person.toUpperCase()),
    ).toEqual({
      outcome,
    });
    expect(door(execute)).toBe("private.delete_person_career_facts");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.person]);
  });

  it("refuses an outcome the door does not give, an extra key and a bad id", async () => {
    await expect(
      repository([{ outcome: "busy" }]).port.deletePersonCareerFacts(
        ids.person,
      ),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { extra: 1, outcome: "deleted" },
      ]).port.deletePersonCareerFacts(ids.person),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([{ outcome: "deleted" }]);
    await expect(port.deletePersonCareerFacts("x")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("relinking stints", () => {
  it("reads relinked, unchanged, empty and a refusal, and passes the limit and the cursor", async () => {
    const relinked = repository([
      {
        lastId: ids.person,
        outcome: "relinked",
        relinkedCount: 12,
        scannedCount: 500,
        skippedCount: 3,
      },
    ]);
    expect(
      await relinked.port.relinkPersonEmploymentStints({
        after: ids.first.toUpperCase(),
        limit: 500,
      }),
    ).toEqual({
      lastId: ids.person,
      outcome: "relinked",
      relinkedCount: 12,
      scannedCount: 500,
      skippedCount: 3,
    });
    expect(door(relinked.execute)).toBe(
      "private.relink_person_employment_stints",
    );
    expect(relinked.execute.mock.calls[0]!.slice(1)).toEqual([500, ids.first]);
    expect(
      await repository([
        {
          lastId: ids.person,
          outcome: "unchanged",
          relinkedCount: 0,
          scannedCount: 40,
          skippedCount: 2,
        },
      ]).port.relinkPersonEmploymentStints({ after: null, limit: 500 }),
    ).toEqual({
      lastId: ids.person,
      outcome: "unchanged",
      relinkedCount: 0,
      scannedCount: 40,
      skippedCount: 2,
    });
    expect(
      await repository([
        {
          lastId: null,
          outcome: "empty",
          relinkedCount: 0,
          scannedCount: 0,
          skippedCount: 0,
        },
      ]).port.relinkPersonEmploymentStints({ after: null, limit: 500 }),
    ).toEqual({
      lastId: null,
      outcome: "empty",
      relinkedCount: 0,
      scannedCount: 0,
      skippedCount: 0,
    });
    expect(
      await repository([
        {
          lastId: null,
          outcome: "invalid_request",
          relinkedCount: null,
          scannedCount: null,
          skippedCount: null,
        },
      ]).port.relinkPersonEmploymentStints({ after: null, limit: 500 }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([
    [
      "relinked with none",
      {
        lastId: ids.person,
        outcome: "relinked",
        relinkedCount: 0,
        scannedCount: 5,
        skippedCount: 0,
      },
    ],
    [
      "relinked more than it looked at",
      {
        lastId: ids.person,
        outcome: "relinked",
        relinkedCount: 6,
        scannedCount: 5,
        skippedCount: 0,
      },
    ],
    [
      "looked at more than the limit",
      {
        lastId: ids.person,
        outcome: "relinked",
        relinkedCount: 1,
        scannedCount: 501,
        skippedCount: 0,
      },
    ],
    [
      "unchanged with some relinked",
      {
        lastId: ids.person,
        outcome: "unchanged",
        relinkedCount: 1,
        scannedCount: 5,
        skippedCount: 0,
      },
    ],
    [
      "unchanged with nothing looked at",
      {
        lastId: ids.person,
        outcome: "unchanged",
        relinkedCount: 0,
        scannedCount: 0,
        skippedCount: 0,
      },
    ],
    [
      "relinked with no cursor",
      {
        lastId: null,
        outcome: "relinked",
        relinkedCount: 1,
        scannedCount: 5,
        skippedCount: 0,
      },
    ],
    [
      "empty with some looked at",
      {
        lastId: null,
        outcome: "empty",
        relinkedCount: 0,
        scannedCount: 1,
        skippedCount: 0,
      },
    ],
    [
      "empty with a cursor",
      {
        lastId: ids.person,
        outcome: "empty",
        relinkedCount: 0,
        scannedCount: 0,
        skippedCount: 0,
      },
    ],
    [
      "a refusal with a count",
      {
        lastId: null,
        outcome: "invalid_request",
        relinkedCount: 0,
        scannedCount: null,
        skippedCount: 0,
      },
    ],
    [
      "an outcome the door does not give",
      {
        lastId: null,
        outcome: "busy",
        relinkedCount: 0,
        scannedCount: 0,
        skippedCount: 0,
      },
    ],
    [
      "an extra key",
      {
        extra: 1,
        lastId: null,
        outcome: "empty",
        relinkedCount: 0,
        scannedCount: 0,
        skippedCount: 0,
      },
    ],
    [
      "more skipped than were looked at and not updated",
      {
        lastId: ids.person,
        outcome: "relinked",
        relinkedCount: 3,
        scannedCount: 5,
        skippedCount: 3,
      },
    ],
    [
      "empty with a skipped stint",
      {
        lastId: null,
        outcome: "empty",
        relinkedCount: 0,
        scannedCount: 0,
        skippedCount: 1,
      },
    ],
    [
      "no count of skipped stints",
      {
        lastId: ids.person,
        outcome: "unchanged",
        relinkedCount: 0,
        scannedCount: 5,
        skippedCount: null,
      },
    ],
  ])("refuses %s", async (_, row) => {
    await expect(
      repository([row]).port.relinkPersonEmploymentStints({
        after: null,
        limit: 500,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a window that does not end after the cursor it began at", async () => {
    for (const lastId of [ids.person, ids.first]) {
      await expect(
        repository([
          {
            lastId,
            outcome: "unchanged",
            relinkedCount: 0,
            scannedCount: 5,
            skippedCount: 0,
          },
        ]).port.relinkPersonEmploymentStints({ after: ids.person, limit: 500 }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reports the stints another transaction held", async () => {
    expect(
      await repository([
        {
          lastId: ids.person,
          outcome: "unchanged",
          relinkedCount: 0,
          scannedCount: 5,
          skippedCount: 2,
        },
      ]).port.relinkPersonEmploymentStints({ after: null, limit: 500 }),
    ).toMatchObject({ outcome: "unchanged", skippedCount: 2 });
  });

  it.each([
    [0, null],
    [10_001, null],
    [1.5, null],
    [500, "nope"],
  ])(
    "refuses a limit of %s and a cursor of %s before it asks",
    async (limit, after) => {
      const { execute, port } = repository([
        {
          lastId: null,
          outcome: "empty",
          relinkedCount: 0,
          scannedCount: 0,
          skippedCount: 0,
        },
      ]);
      await expect(
        port.relinkPersonEmploymentStints({ after, limit }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("the walk cursors", () => {
  it("reads where a walk stopped, and the start of one", async () => {
    const read = repository([{ afterId: ids.person, outcome: "read" }]);
    expect(
      await read.port.readCareerFactsWalk({ walk: "career_facts_derive" }),
    ).toEqual({ after: ids.person, outcome: "read" });
    expect(door(read.execute)).toBe("private.read_career_facts_walk");
    expect(read.execute.mock.calls[0]!.slice(1)).toEqual([
      "career_facts_derive",
    ]);
    expect(
      await repository([
        { afterId: null, outcome: "read" },
      ]).port.readCareerFactsWalk({
        walk: "stint_relink",
      }),
    ).toEqual({ after: null, outcome: "read" });
    expect(
      await repository([
        { afterId: null, outcome: "invalid_request" },
      ]).port.readCareerFactsWalk({ walk: "stint_relink" }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([
    ["an outcome the door does not give", { afterId: null, outcome: "found" }],
    ["a cursor that is not a uuid", { afterId: "x", outcome: "read" }],
    [
      "a refusal with a cursor",
      { afterId: ids.person, outcome: "invalid_request" },
    ],
    ["an extra key", { afterId: null, extra: 1, outcome: "read" }],
  ])("refuses a cursor read with %s", async (_, row) => {
    await expect(
      repository([row]).port.readCareerFactsWalk({ walk: "stint_relink" }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a walk it does not know before it asks", async () => {
    const { execute, port } = repository([{ afterId: null, outcome: "read" }]);
    await expect(
      port.readCareerFactsWalk({ walk: "other" as "stint_relink" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.advanceCareerFactsWalk({
        from: null,
        to: ids.person,
        walk: "other" as "stint_relink",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("advances a walk from the cursor a step started at and passes the cursors", async () => {
    const advanced = repository([{ afterId: ids.person, outcome: "advanced" }]);
    expect(
      await advanced.port.advanceCareerFactsWalk({
        from: ids.first.toUpperCase(),
        to: ids.person,
        walk: "career_facts_derive",
      }),
    ).toEqual({ after: ids.person, outcome: "advanced" });
    expect(door(advanced.execute)).toBe("private.advance_career_facts_walk");
    expect(advanced.execute.mock.calls[0]!.slice(1)).toEqual([
      "career_facts_derive",
      ids.first,
      ids.person,
    ]);
  });

  it("reads a reset, a stale answer and a refusal", async () => {
    expect(
      await repository([
        { afterId: null, outcome: "finished" },
      ]).port.advanceCareerFactsWalk({
        from: ids.person,
        to: null,
        walk: "stint_relink",
      }),
    ).toEqual({ after: null, outcome: "finished" });
    expect(
      await repository([
        { afterId: ids.other, outcome: "stale" },
      ]).port.advanceCareerFactsWalk({
        from: ids.first,
        to: ids.person,
        walk: "stint_relink",
      }),
    ).toEqual({ after: ids.other, outcome: "stale" });
    expect(
      await repository([
        { afterId: null, outcome: "invalid_request" },
      ]).port.advanceCareerFactsWalk({
        from: ids.person,
        to: ids.first,
        walk: "stint_relink",
      }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([
    [
      "advanced to a cursor that is not the one asked for",
      { afterId: ids.other, outcome: "advanced" },
    ],
    ["advanced with no cursor", { afterId: null, outcome: "advanced" }],
    ["finished with a cursor", { afterId: ids.person, outcome: "finished" }],
    [
      "stale at the cursor the step started from",
      { afterId: ids.first, outcome: "stale" },
    ],
    [
      "an outcome the door does not give",
      { afterId: ids.person, outcome: "moved" },
    ],
    ["an extra key", { afterId: ids.person, extra: 1, outcome: "advanced" }],
  ])("refuses an advance answered with %s", async (_, row) => {
    await expect(
      repository([row]).port.advanceCareerFactsWalk({
        from: ids.first,
        to: ids.person,
        walk: "career_facts_derive",
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a cursor that is not a uuid before it asks", async () => {
    const { execute, port } = repository([
      { afterId: null, outcome: "advanced" },
    ]);
    await expect(
      port.advanceCareerFactsWalk({
        from: "nope",
        to: ids.person,
        walk: "career_facts_derive",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("reading the unlinked employers", () => {
  const group = (overrides: Record<string, unknown> = {}) => ({
    employerDomain: null,
    employerKey: "exa:popular-co",
    employerName: "Popular Co",
    hasConflict: false,
    personCount: 12,
    provider: "exa",
    providerCompanyId: "popular-co",
    ...overrides,
  });

  it("reads the groups with their counts and passes the limit and the minimum", async () => {
    const { execute, port } = repository([
      group(),
      group({
        employerDomain: "beta.example",
        employerKey: "domain:beta.example",
        hasConflict: true,
        personCount: 10,
        provider: null,
        providerCompanyId: null,
      }),
    ]);
    const result = await port.readUnlinkedEmployerCounts({
      limit: 200,
      minimumPeople: 10,
    });
    expect(door(execute)).toBe("private.read_unlinked_employer_counts");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([200, 10]);
    expect(result).toHaveLength(2);
    expect(result[1]).toMatchObject({ hasConflict: true, provider: null });
  });

  it("reads no groups", async () => {
    expect(
      await repository([]).port.readUnlinkedEmployerCounts({
        limit: 200,
        minimumPeople: 10,
      }),
    ).toEqual([]);
  });

  it.each([
    ["an extra key", [group({ extra: 1 })]],
    ["an empty key", [group({ employerKey: "" })]],
    ["a provider that does not exist", [group({ provider: "heyreach" })]],
    ["a count of zero", [group({ personCount: 0 })]],
    ["a conflict flag that is not a boolean", [group({ hasConflict: "no" })]],
    ["the same employer twice", [group(), group()]],
    [
      "more groups than the limit",
      [group(), group({ employerKey: "exa:other" })],
    ],
  ])("refuses %s", async (_, rows) => {
    await expect(
      repository(rows).port.readUnlinkedEmployerCounts({
        limit: 1,
        minimumPeople: 10,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    [0, 10],
    [201, 10],
    [10, 0],
    [10, 1001],
  ])(
    "refuses a limit of %s and a minimum of %s before it asks",
    async (limit, minimumPeople) => {
      const { execute, port } = repository([]);
      await expect(
        port.readUnlinkedEmployerCounts({ limit, minimumPeople }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("the seven doors", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("are served to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce([
      { lastId: null, outcome: "done", people: [], scannedCount: 0 },
    ]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.claimPeopleForCareerFacts(command),
    ).resolves.toMatchObject({ outcome: "done" });
    await worker.close();
    const calls = (database: typeof worker) => [
      () => database.claimPeopleForCareerFacts(command),
      () =>
        database.writePersonCareerFacts({
          facts: unreadablePersonCareerFacts(),
          figuresAsOf: "2026-11-01",
          personId: ids.person,
          profileSnapshotId: ids.snapshot,
          ruleVersion: 1,
        }),
      () => database.deletePersonCareerFacts(ids.person),
      () => database.relinkPersonEmploymentStints({ after: null, limit: 500 }),
      () =>
        database.readUnlinkedEmployerCounts({ limit: 200, minimumPeople: 10 }),
      () => database.readCareerFactsWalk({ walk: "stint_relink" }),
      () =>
        database.advanceCareerFactsWalk({
          from: null,
          to: ids.person,
          walk: "stint_relink",
        }),
    ];
    for (const call of calls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(web as unknown as typeof worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(1);
  });
});
