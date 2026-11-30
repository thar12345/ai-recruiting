import { describe, expect, it, vi } from "vitest";

import { sourcingProfileSnapshotSchema } from "@provena/contracts";
import {
  buildPersonCareerFacts,
  findPersonalDataMatches,
  findUnsafeEventValues,
  personCareerFactsRuleVersion,
  readCareerHistory,
  unreadablePersonCareerFacts,
  type CareerFactsWriteOutcome,
  type PersonCareerFactsDraft,
} from "@provena/domain";

import {
  buildEmployerStints,
  readProfile,
  wasPromotedIntoCurrentRole,
} from "../../src/sourcing-profile-facts.ts";
import {
  advanceCareerFactsWalkCursor,
  personCareerFactsBatchSize,
  personCareerFactsScanLimit,
  readCareerFactsWalkCursor,
  runPersonCareerFactsBatch,
  runPersonEmploymentStintRelink,
  summarizeUnlinkedEmployers,
  type ClaimedCareerFactsPerson,
  type PersonCareerFactsWorkerPort,
  type UnlinkedEmployerGroup,
  type WritePersonCareerFactsCommand,
} from "../../src/index.ts";
import {
  crustJob,
  crustV3Profile,
  crustV4Profile,
  day,
  exaJob,
  exaV5Profile,
  month,
  privateValues,
  projectCareerHistory,
  year,
} from "./fixtures/career-histories.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-29T10:00:00.000Z");
const asOf = "2026-11-01";

type Doors = Pick<
  PersonCareerFactsWorkerPort,
  | "claimPeopleForCareerFacts"
  | "deletePersonCareerFacts"
  | "writePersonCareerFacts"
>;

function noSentinel(value: unknown) {
  const serialized = JSON.stringify(value);
  for (const sentinel of privateValues) {
    expect(serialized).not.toContain(sentinel);
  }
}

function noPersonalData(value: unknown) {
  expect(findUnsafeEventValues(value)).toEqual([]);
  expect(findPersonalDataMatches(JSON.stringify(value))).toEqual([]);
  noSentinel(value);
}

const history = (
  provider: "crust" | "exa",
  profile: Readonly<Record<string, unknown>>,
) => readCareerHistory(projectCareerHistory(provider, profile));

// A profile with three employers, a title change and a promotion at the current one.
const acme = crustV4Profile({
  current: [
    crustJob({
      employerDomain: "acme-career.example",
      startDate: month("2023-01"),
      title: "Staff Engineer",
    }),
  ],
  past: [
    crustJob({
      employerDomain: "acme-career.example",
      endDate: month("2023-01"),
      startDate: month("2018-01"),
      title: "Engineer",
    }),
    crustJob({
      companyId: 424242,
      employerName: "Unlinked Co",
      endDate: year("2017"),
      startDate: day("2015-06-10"),
      title: "Analyst",
    }),
    crustJob({
      companyId: null,
      employerDomain: "beta-career.example",
      employerName: "Domain Only",
      title: "Analyst",
    }),
  ],
});

const fixtures = {
  exaV5: exaV5Profile({
    current: [
      exaJob({
        startDate: month("2021-03"),
        title: "Product Manager",
      }),
    ],
    past: [
      exaJob({
        endDate: month("2021-03"),
        providerCompanyId: "exa-unknown",
        employerName: "Elsewhere Ltd",
        startDate: year("2018"),
        title: "Associate Product Manager",
      }),
    ],
  }),
  overlapping: crustV4Profile({
    current: [
      crustJob({
        companyId: 10,
        employerName: "Founded Co",
        startDate: month("2020-01"),
        title: "Founder",
      }),
      crustJob({
        companyId: 11,
        employerName: "Advised Co",
        startDate: month("2022-01"),
        title: "Advisor",
      }),
    ],
    past: [],
  }),
  oneJob: crustV3Profile({
    current: [
      crustJob({
        companyId: 1002,
        employerName: "Beta Career",
        startDate: day("2022-05-10"),
        title: "Account Executive",
      }),
    ],
    past: [],
  }),
  threeEmployers: acme,
  truncated: crustV4Profile({
    current: [crustJob({ startDate: month("2024-01") })],
    omittedPast: 3,
    past: Array.from({ length: 20 }, (_, index) =>
      crustJob({
        companyId: 2000 + index,
        employerName: `Past Co ${String(index)}`,
        endDate: month("2023-01"),
        startDate: month("2020-01"),
      }),
    ),
  }),
};

describe("the fixture profiles", () => {
  it.each(Object.entries(fixtures))(
    "%s parses as a stored profile",
    (_, profile) => {
      expect(sourcingProfileSnapshotSchema.safeParse(profile).success).toBe(
        true,
      );
    },
  );
});

describe("a stored profile read through the claim projection", () => {
  it("builds the stints of a version 4 history", () => {
    const read = history("crust", fixtures.threeEmployers);
    expect(read).not.toBeNull();
    const facts = buildPersonCareerFacts(read!, asOf);
    expect(
      facts.stints.map((stint) => [
        stint.employerName,
        stint.providerCompanyId,
        stint.employerDomain,
        stint.title,
        stint.spanOrdinal,
        stint.titleOrdinal,
        stint.isCurrent,
      ]),
    ).toEqual([
      ["Unlinked Co", "424242", null, "Analyst", 1, 1, false],
      ["Acme Career", "1001", "acme-career.example", "Engineer", 2, 1, false],
      [
        "Acme Career",
        "1001",
        "acme-career.example",
        "Staff Engineer",
        2,
        2,
        true,
      ],
      ["Domain Only", null, "beta-career.example", "Analyst", 3, 1, false],
    ]);
    expect(facts.employerCount).toBe(3);
    expect(facts.historyTruncated).toBe(false);
    expect(facts.monthsAtCurrentEmployer).toBe(105);
    expect(facts.monthsInCurrentTitle).toBe(45);
    expect(facts.titleChangesAtCurrentEmployer).toBe(1);
    expect(facts.monthsSinceLastTitleChange).toBe(45);
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(1);
    expect(facts.promotedIntoCurrentTitleHeuristic).toBe(true);
    expect(facts.stints[0]).toMatchObject({
      endMonth: "2017-01-01",
      endPrecision: "year",
      startMonth: "2015-06-01",
      startPrecision: "month",
    });
    expect(facts.stints[3]).toMatchObject({ startMonth: null, endMonth: null });
  });

  it("reads a version 3 history by its counts and sends no domain", () => {
    const read = history("crust", fixtures.oneJob);
    expect(read?.schemaVersion).toBe(3);
    expect(read?.truncated).toBe(false);
    expect(read?.jobs[0]?.employerDomain).toBeNull();
    const facts = buildPersonCareerFacts(read!, asOf);
    expect(facts.monthsAtCurrentEmployer).toBe(53);
  });

  it("reads a version 5 history and drops each job's location", () => {
    const read = history("exa", fixtures.exaV5);
    expect(read?.provider).toBe("exa");
    expect(read?.truncated).toBe(false);
    const facts = buildPersonCareerFacts(read!, asOf);
    expect(facts.stints.map((stint) => stint.providerCompanyId)).toEqual([
      "exa-unknown",
      "exa-a",
    ]);
    expect(facts.stints[0]?.functionKey).toBe("product");
    expect(facts.currentStintOrdinal).toBe(2);
  });

  it("flags a history the provider cut short", () => {
    const read = history("crust", fixtures.truncated);
    expect(read?.truncated).toBe(true);
    expect(read?.jobs).toHaveLength(21);
    expect(buildPersonCareerFacts(read!, asOf).historyTruncated).toBe(true);
  });

  it("takes the latest-started current job at overlapping employers", () => {
    const facts = buildPersonCareerFacts(
      history("crust", fixtures.overlapping)!,
      asOf,
    );
    const current = facts.stints.find(
      (stint) => stint.ordinal === facts.currentStintOrdinal,
    );
    expect(current?.employerName).toBe("Advised Co");
  });

  it("copies no name, school, location, text, link or contact detail", () => {
    for (const [provider, profile] of [
      ["crust", fixtures.threeEmployers],
      ["crust", fixtures.oneJob],
      ["exa", fixtures.exaV5],
      ["crust", fixtures.truncated],
    ] as const) {
      const projected = projectCareerHistory(provider, profile);
      noSentinel(projected);
      const read = readCareerHistory(projected);
      noSentinel(read);
      noSentinel(buildPersonCareerFacts(read!, asOf));
    }
  });
});

describe("parity with the checklist's reading of the same profile", () => {
  const cases = Object.entries(fixtures).filter(
    ([name]) => name !== "truncated",
  );

  it.each(cases)(
    "%s: spans start, end and count as buildEmployerStints",
    (name, profile) => {
      const provider = profile.schemaVersion === 5 ? "exa" : "crust";
      const facts = buildPersonCareerFacts(history(provider, profile)!, asOf);
      const stints = buildEmployerStints(readProfile(profile), {
        precision: "day",
        value: asOf,
      });
      expect(facts.employerCount).toBe(stints.length);
      for (const stint of stints) {
        // A group with no dated job loses its identity in the checklist's reading.
        if (stint.providerCompanyId === null && stint.employerName === null) {
          continue;
        }
        const mine = facts.stints.find((candidate) =>
          stint.providerCompanyId !== null
            ? candidate.providerCompanyId === stint.providerCompanyId
            : candidate.employerName === stint.employerName,
        );
        expect(mine, `${name}: a span for ${stint.employerName}`).toBeDefined();
        expect(mine!.spanIsCurrent).toBe(stint.isCurrent);
        if (stint.earliestStart === null) {
          expect(mine!.spanStartMonth).toBeNull();
        } else {
          expect(mine!.spanStartMonth?.slice(0, 7)).toBe(
            stint.earliestStart.precision === "year"
              ? `${stint.earliestStart.value}-01`
              : stint.earliestStart.value.slice(0, 7),
          );
          expect(mine!.spanStartPrecision).toBe(
            stint.earliestStart.precision === "year" ? "year" : "month",
          );
        }
        if (stint.isCurrent && mine!.ordinal === facts.currentStintOrdinal) {
          expect(facts.monthsAtCurrentEmployer).toBe(stint.knownSpanMonths);
        }
      }
    },
  );

  it.each(cases)(
    "%s: the promotion into the current title is the checklist's",
    (_, profile) => {
      const provider = profile.schemaVersion === 5 ? "exa" : "crust";
      const facts = buildPersonCareerFacts(history(provider, profile)!, asOf);
      expect(facts.promotedIntoCurrentTitleHeuristic).toBe(
        wasPromotedIntoCurrentRole(readProfile(profile)),
      );
    },
  );
});

// ---------------------------------------------------------------------------
// The batch
// ---------------------------------------------------------------------------

function buildPerson(
  n: number,
  profile: Readonly<Record<string, unknown>> = fixtures.threeEmployers,
): ClaimedCareerFactsPerson {
  const provider = profile.schemaVersion === 5 ? "exa" : "crust";
  return {
    action: "build",
    history: history(provider, profile),
    personId: id(n),
    profileSnapshotId: id(1000 + n),
    reason: "missing",
  };
}

/**
 * The database as the claim sees it: people in id order, a cursor, a window of at most `scanLimit` people
 * and the ones in it who are due. A person stays due until a write or a delete lands, as in the database.
 */
function doors(
  people: readonly ClaimedCareerFactsPerson[],
  answers: {
    deleted?: "deleted" | "kept" | "not_found";
    written?: (
      command: WritePersonCareerFactsCommand,
    ) => CareerFactsWriteOutcome;
  } = {},
) {
  const settled = new Set<string>();
  const ordered = [...people].sort((a, b) =>
    a.personId < b.personId ? -1 : 1,
  );
  const claim = vi.fn<Doors["claimPeopleForCareerFacts"]>(async (command) => {
    const window = ordered
      .filter(
        (person) => command.after === null || person.personId > command.after,
      )
      .slice(0, command.scanLimit);
    if (window.length === 0) {
      return { lastId: null, outcome: "done", people: [], scannedCount: 0 };
    }
    const due = window
      .filter((person) => !settled.has(person.personId))
      .slice(0, command.limit);
    const lastScanned = window.at(-1)!.personId;
    if (due.length === 0) {
      return {
        lastId: lastScanned,
        outcome: "none_due",
        people: [],
        scannedCount: window.length,
      };
    }
    return {
      lastId: due.length === command.limit ? due.at(-1)!.personId : lastScanned,
      outcome: "claimed",
      people: due,
      scannedCount: window.length,
    };
  });
  const write = vi.fn<Doors["writePersonCareerFacts"]>(async (command) => {
    const outcome = answers.written?.(command) ?? "written";
    if (outcome === "written") settled.add(command.personId);
    return {
      linkedCount: 0,
      outcome,
      stintCount: command.facts.stints.length,
    };
  });
  const remove = vi.fn<Doors["deletePersonCareerFacts"]>(async (personId) => {
    const outcome = answers.deleted ?? "deleted";
    if (outcome === "deleted") settled.add(personId);
    return { outcome };
  });
  return {
    claim,
    doors: {
      claimPeopleForCareerFacts: claim,
      deletePersonCareerFacts: remove,
      writePersonCareerFacts: write,
    } satisfies Doors,
    remove,
    write,
  };
}

describe("runPersonCareerFactsBatch", () => {
  it("claims with the rule version, this month and the cursor, then builds and writes each person", async () => {
    const fake = doors([buildPerson(1), buildPerson(2, fixtures.exaV5)]);
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: id(0) },
    );
    expect(fake.claim).toHaveBeenCalledWith({
      after: id(0),
      figuresAsOf: asOf,
      limit: personCareerFactsBatchSize,
      ruleVersion: personCareerFactsRuleVersion,
      scanLimit: personCareerFactsScanLimit,
    });
    expect(fake.write).toHaveBeenCalledTimes(2);
    const first = fake.write.mock.calls[0]![0];
    expect(first).toMatchObject({
      figuresAsOf: asOf,
      personId: id(1),
      profileSnapshotId: id(1001),
      ruleVersion: personCareerFactsRuleVersion,
    });
    expect(first.facts.stints).toHaveLength(4);
    expect(first.facts.buildStatus).toBe("built");
    expect(result.outcome).toBe("continue");
    expect(result.counts).toMatchObject({ claimed: 2, scanned: 2, written: 2 });
    expect(result.nextAfter).toBe(id(2));
  });

  it("claims at most the batch size and looks at most at the scan limit it is given", async () => {
    const fake = doors(
      Array.from({ length: 30 }, (_, index) => buildPerson(index + 1)),
    );
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: null, batchSize: 7, scanLimit: 12 },
    );
    expect(fake.claim.mock.calls[0]![0]).toMatchObject({
      limit: 7,
      scanLimit: 12,
    });
    expect(result.counts).toMatchObject({
      claimed: 7,
      scanned: 12,
      written: 7,
    });
    expect(result.nextAfter).toBe(id(7));
  });

  it("resumes from the cursor it answered and reads the whole table in bounded steps", async () => {
    const fake = doors(
      Array.from({ length: 25 }, (_, index) => buildPerson(index + 1)),
    );
    let after: string | null = null;
    let scanned = 0;
    let rounds = 0;
    for (; rounds < 20; rounds += 1) {
      const result = await runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after, batchSize: 4, scanLimit: 10 },
      );
      if (result.outcome === "done") break;
      scanned += result.counts.scanned;
      expect(result.counts.scanned).toBeLessThanOrEqual(10);
      after = result.nextAfter;
    }
    expect(fake.write).toHaveBeenCalledTimes(25);
    expect(new Set(fake.write.mock.calls.map(([c]) => c.personId)).size).toBe(
      25,
    );
    expect(rounds).toBeGreaterThan(3);
    expect(scanned).toBeGreaterThanOrEqual(25);
  });

  it("is done when the claim finds nobody after the cursor", async () => {
    const fake = doors([buildPerson(1)]);
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: id(5) },
    );
    expect(result.outcome).toBe("done");
    expect(result.nextAfter).toBe(id(5));
    expect(fake.write).not.toHaveBeenCalled();
  });

  it("moves the cursor past people who are not due", async () => {
    const fake = doors([buildPerson(1), buildPerson(2)]);
    await fake.doors.writePersonCareerFacts({
      facts: unreadablePersonCareerFacts(),
      figuresAsOf: asOf,
      personId: id(1),
      profileSnapshotId: id(1001),
      ruleVersion: 1,
    });
    await fake.doors.writePersonCareerFacts({
      facts: unreadablePersonCareerFacts(),
      figuresAsOf: asOf,
      personId: id(2),
      profileSnapshotId: id(1002),
      ruleVersion: 1,
    });
    fake.write.mockClear();
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: null },
    );
    expect(result.outcome).toBe("continue");
    expect(result.counts).toMatchObject({ claimed: 0, scanned: 2, written: 0 });
    expect(result.nextAfter).toBe(id(2));
    expect(fake.write).not.toHaveBeenCalled();
  });

  it("stores a person whose history could not be read as unreadable", async () => {
    const unreadable: ClaimedCareerFactsPerson = {
      action: "build",
      history: null,
      personId: id(1),
      profileSnapshotId: id(1001),
      reason: "missing",
    };
    const fake = doors([unreadable]);
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: null },
    );
    const draft: PersonCareerFactsDraft = fake.write.mock.calls[0]![0].facts;
    expect(draft.buildStatus).toBe("unreadable");
    expect(draft.stints).toEqual([]);
    expect(result.counts).toMatchObject({ unreadable: 1, written: 1 });
  });

  it("deletes the facts of a person who can no longer have them", async () => {
    const fake = doors([
      { action: "delete", personId: id(1), reason: "merged" },
      { action: "delete", personId: id(2), reason: "snapshot_unusable" },
    ]);
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: null },
    );
    expect(fake.remove.mock.calls.map(([personId]) => personId)).toEqual([
      id(1),
      id(2),
    ]);
    expect(fake.write).not.toHaveBeenCalled();
    expect(result.counts).toMatchObject({ claimed: 2, deleted: 2 });
  });

  it.each([
    ["kept", "kept"],
    ["not_found", "notFound"],
  ] as const)(
    "counts a delete answered %s and goes on past the person",
    async (answer, key) => {
      const fake = doors(
        [{ action: "delete", personId: id(1), reason: "merged" }],
        { deleted: answer },
      );
      const result = await runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after: null },
      );
      expect(result.counts[key]).toBe(1);
      expect(result.nextAfter).toBe(id(1));
    },
  );

  it.each([
    ["unchanged", "unchanged"],
    ["stale_snapshot", "staleSnapshot"],
    ["merged", "merged"],
    ["snapshot_redacted", "snapshotRedacted"],
    ["older_rule", "olderRule"],
    ["not_found", "notFound"],
    ["invalid_request", "invalidRequest"],
  ] as const)(
    "counts a write answered %s and goes on past the person",
    async (outcome, key) => {
      const fake = doors([buildPerson(1)], { written: () => outcome });
      const result = await runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after: id(0) },
      );
      expect(result.counts[key]).toBe(1);
      expect(result.counts.written).toBe(0);
      expect(result.nextAfter).toBe(id(1));
    },
  );

  it("ends a run in which a person keeps answering stale_snapshot", async () => {
    const fake = doors([buildPerson(1), buildPerson(2)], {
      written: (command) =>
        command.personId === id(1) ? "stale_snapshot" : "written",
    });
    let after: string | null = null;
    const outcomes: string[] = [];
    for (let round = 0; round < 5; round += 1) {
      const result = await runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after },
      );
      outcomes.push(result.outcome);
      after = result.nextAfter;
      if (result.outcome === "done") break;
    }
    expect(outcomes).toEqual(["continue", "done"]);
    expect(
      fake.write.mock.calls.filter(([command]) => command.personId === id(1)),
    ).toHaveLength(1);
  });

  it("refuses a claim the database refused", async () => {
    const fake = doors([]);
    fake.claim.mockResolvedValueOnce({ outcome: "invalid_request" });
    await expect(
      runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after: null },
      ),
    ).rejects.toThrow("The career facts claim was refused.");
  });

  it("lets a throwing door propagate", async () => {
    const fake = doors([buildPerson(1)]);
    fake.write.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(
      runPersonCareerFactsBatch(
        { doors: fake.doors, now: () => now },
        { after: null },
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("answers ids and counts only, whatever the profiles carried", async () => {
    const people = [
      buildPerson(1),
      buildPerson(2, fixtures.exaV5),
      buildPerson(3, fixtures.oneJob),
      { action: "delete", personId: id(4), reason: "merged" } as const,
    ];
    const fake = doors(people, {
      written: (command) =>
        command.personId === id(3) ? "invalid_request" : "written",
    });
    const result = await runPersonCareerFactsBatch(
      { doors: fake.doors, now: () => now },
      { after: null },
    );
    noPersonalData(result);
    expect(Object.keys(result).sort()).toEqual([
      "counts",
      "nextAfter",
      "outcome",
    ]);
  });
});

describe("runPersonEmploymentStintRelink", () => {
  it("answers how many stints were looked at and relinked, and where to go on", async () => {
    const relink = vi.fn(async () => ({
      lastId: id(77),
      outcome: "relinked" as const,
      relinkedCount: 12,
      scannedCount: 500,
      skippedCount: 3,
    }));
    await expect(
      runPersonEmploymentStintRelink(
        { doors: { relinkPersonEmploymentStints: relink } },
        { after: id(5), limit: 500 },
      ),
    ).resolves.toEqual({
      lastId: id(77),
      outcome: "relinked",
      relinkedCount: 12,
      scannedCount: 500,
      skippedCount: 3,
    });
    expect(relink).toHaveBeenCalledWith({ after: id(5), limit: 500 });
  });

  it("answers unchanged, and how many were held, when none of the stints looked at was updated", async () => {
    await expect(
      runPersonEmploymentStintRelink(
        {
          doors: {
            relinkPersonEmploymentStints: async () => ({
              lastId: id(9),
              outcome: "unchanged",
              relinkedCount: 0,
              scannedCount: 40,
              skippedCount: 2,
            }),
          },
        },
        { after: null, limit: 500 },
      ),
    ).resolves.toMatchObject({
      lastId: id(9),
      outcome: "unchanged",
      skippedCount: 2,
    });
  });

  it("answers empty when no stint is left after the cursor", async () => {
    await expect(
      runPersonEmploymentStintRelink(
        {
          doors: {
            relinkPersonEmploymentStints: async () => ({
              lastId: null,
              outcome: "empty",
              relinkedCount: 0,
              scannedCount: 0,
              skippedCount: 0,
            }),
          },
        },
        { after: id(9), limit: 500 },
      ),
    ).resolves.toEqual({
      lastId: null,
      outcome: "empty",
      relinkedCount: 0,
      scannedCount: 0,
      skippedCount: 0,
    });
  });

  it("refuses a relink the database refused", async () => {
    await expect(
      runPersonEmploymentStintRelink(
        {
          doors: {
            relinkPersonEmploymentStints: async () => ({
              outcome: "invalid_request",
            }),
          },
        },
        { after: null, limit: 0 },
      ),
    ).rejects.toThrow("The employment stint relink was refused.");
  });
});

describe("the walk cursors", () => {
  it("reads where a walk stopped", async () => {
    const readCareerFactsWalk = vi.fn(async () => ({
      after: id(8),
      outcome: "read" as const,
    }));
    await expect(
      readCareerFactsWalkCursor(
        { doors: { readCareerFactsWalk } },
        { walk: "stint_relink" },
      ),
    ).resolves.toBe(id(8));
    expect(readCareerFactsWalk).toHaveBeenCalledWith({ walk: "stint_relink" });
  });

  it("reads the start of a walk as null", async () => {
    await expect(
      readCareerFactsWalkCursor(
        {
          doors: {
            readCareerFactsWalk: async () => ({
              after: null,
              outcome: "read" as const,
            }),
          },
        },
        { walk: "career_facts_derive" },
      ),
    ).resolves.toBeNull();
  });

  it("refuses a cursor read the database refused", async () => {
    await expect(
      readCareerFactsWalkCursor(
        {
          doors: {
            readCareerFactsWalk: async () => ({
              outcome: "invalid_request" as const,
            }),
          },
        },
        { walk: "career_facts_derive" },
      ),
    ).rejects.toThrow("The career facts walk cursor was refused.");
  });

  it("advances from the cursor a round started at to the id its door answered", async () => {
    const advanceCareerFactsWalk = vi.fn(async () => ({
      after: id(9),
      outcome: "advanced" as const,
    }));
    await expect(
      advanceCareerFactsWalkCursor(
        { doors: { advanceCareerFactsWalk } },
        { from: id(3), to: id(9), walk: "career_facts_derive" },
      ),
    ).resolves.toEqual({ after: id(9), outcome: "advanced" });
    expect(advanceCareerFactsWalk).toHaveBeenCalledWith({
      from: id(3),
      to: id(9),
      walk: "career_facts_derive",
    });
  });

  it("resets a walk that found nothing left", async () => {
    const advanceCareerFactsWalk = vi.fn(async () => ({
      after: null,
      outcome: "finished" as const,
    }));
    await expect(
      advanceCareerFactsWalkCursor(
        { doors: { advanceCareerFactsWalk } },
        { from: id(9), to: null, walk: "stint_relink" },
      ),
    ).resolves.toEqual({ after: null, outcome: "finished" });
    expect(advanceCareerFactsWalk).toHaveBeenCalledWith({
      from: id(9),
      to: null,
      walk: "stint_relink",
    });
  });

  it("answers the cursor the database holds when a retried round finds it moved", async () => {
    await expect(
      advanceCareerFactsWalkCursor(
        {
          doors: {
            advanceCareerFactsWalk: async () => ({
              after: id(9),
              outcome: "stale" as const,
            }),
          },
        },
        { from: id(3), to: id(7), walk: "career_facts_derive" },
      ),
    ).resolves.toEqual({ after: id(9), outcome: "stale" });
  });

  it("refuses an advance the database refused", async () => {
    await expect(
      advanceCareerFactsWalkCursor(
        {
          doors: {
            advanceCareerFactsWalk: async () => ({
              outcome: "invalid_request" as const,
            }),
          },
        },
        { from: id(7), to: id(3), walk: "career_facts_derive" },
      ),
    ).rejects.toThrow("The career facts walk advance was refused.");
  });
});

describe("summarizeUnlinkedEmployers", () => {
  const group = (
    employerKey: string,
    personCount: number,
    hasConflict = false,
  ): UnlinkedEmployerGroup => ({
    employerDomain: null,
    employerKey,
    employerName: "Canary Employer",
    hasConflict,
    personCount,
    provider: "exa",
    providerCompanyId: employerKey,
  });

  it("counts the groups and says how big the largest is", async () => {
    const read = vi.fn(async () => [
      group("a", 40),
      group("b", 12, true),
      group("c", 10),
    ]);
    const summary = await summarizeUnlinkedEmployers(
      { doors: { readUnlinkedEmployerCounts: read } },
      { limit: 200, minimumPeople: 10 },
    );
    expect(summary).toEqual({
      conflictGroups: 1,
      groups: 3,
      topGroupPeople: 40,
    });
    expect(read).toHaveBeenCalledWith({ limit: 200, minimumPeople: 10 });
    noPersonalData(summary);
  });

  it("summarizes no employers as zero", async () => {
    await expect(
      summarizeUnlinkedEmployers(
        { doors: { readUnlinkedEmployerCounts: async () => [] } },
        { limit: 200, minimumPeople: 10 },
      ),
    ).resolves.toEqual({ conflictGroups: 0, groups: 0, topGroupPeople: 0 });
  });
});
