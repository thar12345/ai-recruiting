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

import { talentPoolMatchScanCeiling } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createTalentPoolRepository,
  type TalentPoolQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  actor: "11111111-1111-4111-8111-111111111111",
  auth: "11111111-1111-4111-8111-111111111112",
  company: "44444444-4444-4444-8444-444444444441",
  entry1: "55555555-5555-4555-8555-555555555551",
  entry2: "55555555-5555-4555-8555-555555555552",
  entry3: "55555555-5555-4555-8555-555555555553",
  originRole: "33333333-3333-4333-8333-333333333331",
  person1: "66666666-6666-4666-8666-666666666661",
  person2: "66666666-6666-4666-8666-666666666662",
  role: "33333333-3333-4333-8333-333333333333",
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi.fn<TalentPoolQueryExecutor>().mockResolvedValue(rows);
  return { execute, ...createTalentPoolRepository(execute, error) };
}
type Executor = ReturnType<typeof repository>["execute"];

function door(execute: Executor): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}
function sent(execute: Executor): readonly unknown[] {
  return execute.mock.calls[0]!.slice(1);
}
function casts(execute: Executor): readonly string[] {
  return [
    ...execute.mock.calls[0]![0].join("?").matchAll(
      /\?::pg_catalog\.([a-z0-9]+(?:\[\])?)/gu,
    ),
  ].map((match) => match[1]!);
}

const refreshRow = (overrides: Record<string, unknown> = {}) => ({
  awaitingRecordCount: 1,
  closedCount: 2,
  openedCount: 3,
  outcome: "refreshed",
  pageFull: true,
  passComplete: false,
  readCount: 500,
  unchangedCount: 40,
  updatedCount: 4,
  ...overrides,
});

const match = (overrides: Record<string, unknown> = {}) => ({
  endedBy: "client_passed",
  endedOn: "2026-03",
  endedReasonCodes: ["too_senior", "role_brain_item"],
  endedReasonList: "slack_client_pass_reasons",
  entryId: ids.entry1,
  freshness: "fresh",
  furthestStage: "sent_to_client",
  kind: "second_in_line",
  lastJob: {
    functionKey: "sales",
    seniorityMax: "senior",
    seniorityMin: "mid",
  },
  locationText: "Berlin, Germany",
  originKind: {
    functionKey: "sales",
    seniorityMax: "lead",
    seniorityMin: "senior",
  },
  originRoleFilled: true,
  originRoleId: null,
  ownClient: false,
  personId: ids.person1,
  profileFreshAt: "2026-11-20T10:00:00.123456+00:00",
  ...overrides,
});

const matchesJson = (overrides: Record<string, unknown> = {}) => ({
  candidateCount: 5,
  excluded: {
    alreadyInRole: 1,
    beforeRevisit: 0,
    notFound: 0,
    recentlyContacted: 1,
    suppressed: 0,
    worksAtClient: 0,
  },
  matches: [match()],
  policyVersion: 1,
  recentContactDays: 90,
  roleId: ids.role,
  roleKind: {
    functionKey: "sales",
    seniorityMax: "senior",
    seniorityMin: "mid",
  },
  staleAfterDays: 120,
  truncatedCount: 0,
  ...overrides,
});

const entry = (overrides: Record<string, unknown> = {}) => ({
  closedAt: null,
  closedReason: null,
  endedBy: "client_passed",
  endedOn: "2026-03-14",
  endedReasonCodes: ["too_senior"],
  endedReasonList: "slack_client_pass_reasons",
  enteredAt: "2026-11-20T10:00:00.123456+00:00",
  entryId: ids.entry1,
  furthestStage: "interviewed",
  kind: "second_in_line",
  lastJob: {
    functionKey: "sales",
    seniorityMax: "unknown",
    seniorityMin: "unknown",
  },
  originCompanyId: ids.company,
  originKind: null,
  originRoleFilled: false,
  originRoleId: ids.originRole,
  originTrainingUse: "allowed",
  personId: ids.person1,
  revisitAfter: null,
  status: "open",
  updatedAt: "2026-11-20T10:00:00.123456+00:00",
  ...overrides,
});

const pageQuery = {
  afterEntryId: null,
  kind: null,
  limit: 2,
  personId: null,
  status: "all",
} as const;

describe("refreshTalentPoolEntries", () => {
  it("calls the refresh door with the page size and reads every count", async () => {
    const { execute, refreshTalentPoolEntries } = repository([refreshRow()]);
    await expect(refreshTalentPoolEntries({ limit: 500 })).resolves.toEqual({
      awaitingRecordCount: 1,
      closedCount: 2,
      openedCount: 3,
      outcome: "refreshed",
      pageFull: true,
      passComplete: false,
      readCount: 500,
      unchangedCount: 40,
      updatedCount: 4,
    });
    expect(door(execute)).toBe("private.refresh_talent_pool_entries");
    expect(sent(execute)).toEqual([500]);
    expect(casts(execute)).toEqual(["int4"]);
  });

  it("reads a page that reached the last person", async () => {
    const { refreshTalentPoolEntries } = repository([
      refreshRow({ pageFull: false, passComplete: true, readCount: 12 }),
    ]);
    await expect(
      refreshTalentPoolEntries({ limit: 500 }),
    ).resolves.toMatchObject({
      outcome: "refreshed",
      pageFull: false,
      passComplete: true,
    });
  });

  it.each(["busy", "invalid_request"] as const)(
    "reads %s as a refusal that counted nothing",
    async (outcome) => {
      const { refreshTalentPoolEntries } = repository([
        refreshRow({
          awaitingRecordCount: 0,
          closedCount: 0,
          openedCount: 0,
          outcome,
          pageFull: false,
          passComplete: false,
          readCount: 0,
          unchangedCount: 0,
          updatedCount: 0,
        }),
      ]);
      await expect(refreshTalentPoolEntries({ limit: 10 })).resolves.toEqual({
        outcome,
      });
    },
  );

  it.each([
    ["a refusal that counted something", refreshRow({ outcome: "busy" })],
    [
      "a page that is neither full nor complete",
      refreshRow({ pageFull: false }),
    ],
    ["a page that is both", refreshRow({ passComplete: true })],
    ["a full page that read fewer than its size", refreshRow({ readCount: 3 })],
    ["more people than the page holds", refreshRow({ readCount: 501 })],
    ["a negative count", refreshRow({ closedCount: -1 })],
    ["an unknown outcome", refreshRow({ outcome: "done" })],
    ["a key it does not know", { ...refreshRow(), personId: ids.person1 }],
  ])("refuses %s", async (_label, row) => {
    const { refreshTalentPoolEntries } = repository([row]);
    await expect(refreshTalentPoolEntries({ limit: 500 })).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses a page size the door does not take, without a call", async () => {
    const { execute, refreshTalentPoolEntries } = repository([refreshRow()]);
    await expect(refreshTalentPoolEntries({ limit: 0 })).rejects.toThrow(
      "database unavailable",
    );
    await expect(refreshTalentPoolEntries({ limit: 1001 })).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("loadRolePoolMatches", () => {
  it("reads the answer with its counts and its matches", async () => {
    const { execute, loadRolePoolMatches } = repository([
      { matchesJson: matchesJson(), outcome: "loaded" },
    ]);
    const result = await loadRolePoolMatches({ limit: 200, roleId: ids.role });
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error();
    expect(result.answer.candidateCount).toBe(5);
    expect(result.answer.truncatedCount).toBe(0);
    expect(result.answer.excluded).toEqual({
      alreadyInRole: 1,
      beforeRevisit: 0,
      notFound: 0,
      recentlyContacted: 1,
      suppressed: 0,
      worksAtClient: 0,
    });
    expect(result.answer.matches[0]).toMatchObject({
      endedOn: "2026-03",
      endedReasonCodes: ["too_senior", "role_brain_item"],
      freshness: "fresh",
      locationText: "Berlin, Germany",
      ownClient: false,
      originRoleId: null,
      personId: ids.person1,
    });
    expect(result.answer.matches[0]!.profileFreshAt).toEqual(
      new Date("2026-11-20T10:00:00.123456+00:00"),
    );
    expect(door(execute)).toBe("private.load_role_pool_matches");
    expect(sent(execute)).toEqual([ids.role, 200]);
    expect(casts(execute)).toEqual(["uuid", "int4"]);
  });

  it("reads the count of people beyond the scan ceiling", async () => {
    const { loadRolePoolMatches } = repository([
      {
        matchesJson: matchesJson({
          candidateCount: talentPoolMatchScanCeiling,
          truncatedCount: 4_321,
        }),
        outcome: "loaded",
      },
    ]);
    const result = await loadRolePoolMatches({ limit: 200, roleId: ids.role });
    expect(result).toMatchObject({
      answer: {
        candidateCount: talentPoolMatchScanCeiling,
        truncatedCount: 4_321,
      },
      outcome: "loaded",
    });
  });

  it("reads a match of the Role's own client with the origin Role it came from", async () => {
    const { loadRolePoolMatches } = repository([
      {
        matchesJson: matchesJson({
          matches: [match({ originRoleId: ids.originRole, ownClient: true })],
        }),
        outcome: "loaded",
      },
    ]);
    const result = await loadRolePoolMatches({ limit: 200, roleId: ids.role });
    expect(result).toMatchObject({
      answer: { matches: [{ originRoleId: ids.originRole, ownClient: true }] },
      outcome: "loaded",
    });
  });

  it("reads a not-now match with its timing chip and a last job whose level is unknown", async () => {
    const { loadRolePoolMatches } = repository([
      {
        matchesJson: matchesJson({
          matches: [
            match({
              endedBy: "not_now_reply",
              endedReasonCodes: ["bad_timing"],
              endedReasonList: "triage_not_interested_chips",
              kind: "not_now",
              lastJob: {
                functionKey: "sales",
                seniorityMax: "unknown",
                seniorityMin: "unknown",
              },
              locationText: null,
              originKind: null,
              profileFreshAt: null,
            }),
          ],
        }),
        outcome: "loaded",
      },
    ]);
    await expect(
      loadRolePoolMatches({ limit: 200, roleId: ids.role }),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it.each(["role_not_found", "role_not_ready", "invalid_request"] as const)(
    "reads %s as a refusal with no document",
    async (outcome) => {
      const { loadRolePoolMatches } = repository([
        { matchesJson: null, outcome },
      ]);
      await expect(
        loadRolePoolMatches({ limit: 10, roleId: ids.role }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses a refusal that carries a document and the Member outcome from a worker door", async () => {
    await expect(
      repository([
        { matchesJson: matchesJson(), outcome: "role_not_found" },
      ]).loadRolePoolMatches({ limit: 10, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { matchesJson: null, outcome: "actor_forbidden" },
      ]).loadRolePoolMatches({ limit: 10, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a client id key", { ...match(), originCompanyId: ids.company }],
    ["a person name key", { ...match(), fullName: "A Person" }],
    ["another client's Role named", match({ originRoleId: ids.originRole })],
    ["an own client match with no Role", match({ ownClient: true })],
    [
      "a reason code that is a Role Brain item id",
      match({
        endedReasonCodes: ["brain:3f1e2d4c-0000-4000-8000-000000000001"],
      }),
    ],
    [
      "a reason code twice",
      match({ endedReasonCodes: ["too_senior", "too_senior"] }),
    ],
    ["codes without their list", match({ endedReasonList: null })],
    ["a free-text reason", match({ endedReasonCodes: ["too senior for us!"] })],
    ["an unknown freshness", match({ freshness: "ancient" })],
    ["an unknown stage", match({ furthestStage: "hired" })],
    ["a not-now kind that ended another way", match({ kind: "not_now" })],
    ["a month that is a date", match({ endedOn: "2026-03-14" })],
    [
      "a function of no list",
      match({
        lastJob: {
          functionKey: "wizardry",
          seniorityMax: "senior",
          seniorityMin: "mid",
        },
      }),
    ],
    [
      "half an unknown level",
      match({
        lastJob: {
          functionKey: "sales",
          seniorityMax: "senior",
          seniorityMin: "unknown",
        },
      }),
    ],
    [
      "a location longer than 300 characters",
      match({ locationText: "x".repeat(301) }),
    ],
    [
      "a band that runs backwards",
      match({
        originKind: {
          functionKey: "sales",
          seniorityMax: "mid",
          seniorityMin: "lead",
        },
      }),
    ],
    ["a person id that is not one", match({ personId: "p-1" })],
  ])("refuses a match with %s", async (_label, badMatch) => {
    const { loadRolePoolMatches } = repository([
      {
        matchesJson: matchesJson({ matches: [badMatch] }),
        outcome: "loaded",
      },
    ]);
    await expect(
      loadRolePoolMatches({ limit: 200, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    [
      "a key at the top it does not know",
      { ...matchesJson(), clientName: "Acme" },
    ],
    ["another Role's answer", matchesJson({ roleId: ids.originRole })],
    [
      "the same person twice",
      matchesJson({ matches: [match(), match({ entryId: ids.entry2 })] }),
    ],
    [
      "more matches than the limit",
      matchesJson({
        matches: [
          match(),
          match({ entryId: ids.entry2, personId: ids.person2 }),
        ],
      }),
    ],
    [
      "fewer candidates than people returned and left out",
      matchesJson({ candidateCount: 1 }),
    ],
    [
      "more candidates than the scan ceiling",
      matchesJson({ candidateCount: talentPoolMatchScanCeiling + 1 }),
    ],
    [
      "no count of people beyond the ceiling",
      Object.fromEntries(
        Object.entries(matchesJson()).filter(
          ([key]) => key !== "truncatedCount",
        ),
      ),
    ],
    [
      "a negative count beyond the ceiling",
      matchesJson({ truncatedCount: -1 }),
    ],
    [
      "a fractional count beyond the ceiling",
      matchesJson({ truncatedCount: 1.5 }),
    ],
    [
      "a count beyond the ceiling that is not a number",
      matchesJson({ truncatedCount: "7" }),
    ],
    [
      "a count it does not know",
      matchesJson({ excluded: { alreadyInRole: 1 } }),
    ],
    [
      "a negative count",
      matchesJson({
        excluded: {
          alreadyInRole: -1,
          beforeRevisit: 0,
          notFound: 0,
          recentlyContacted: 0,
          suppressed: 0,
          worksAtClient: 0,
        },
      }),
    ],
    [
      "a kind of function other",
      matchesJson({
        roleKind: {
          functionKey: "other",
          seniorityMax: "senior",
          seniorityMin: "mid",
        },
      }),
    ],
    ["a policy version of zero", matchesJson({ policyVersion: 0 })],
  ])("refuses an answer with %s", async (_label, document) => {
    const { loadRolePoolMatches } = repository([
      { matchesJson: document, outcome: "loaded" },
    ]);
    await expect(
      loadRolePoolMatches({ limit: 1, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a Role id or a limit the door does not take, without a call", async () => {
    const { execute, loadRolePoolMatches } = repository([]);
    await expect(
      loadRolePoolMatches({ limit: 10, roleId: "role-1" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      loadRolePoolMatches({ limit: 0, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
    await expect(
      loadRolePoolMatches({ limit: 201, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a result that is not exactly one row", async () => {
    await expect(
      repository([]).loadRolePoolMatches({ limit: 10, roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("loadRolePoolMatchesForMember", () => {
  it("sends the actor first and reads the same answer", async () => {
    const { execute, loadRolePoolMatchesForMember } = repository([
      { matchesJson: matchesJson(), outcome: "loaded" },
    ]);
    await expect(
      loadRolePoolMatchesForMember(actor, { limit: 200, roleId: ids.role }),
    ).resolves.toMatchObject({ outcome: "loaded" });
    expect(door(execute)).toBe("private.load_role_pool_matches_for_member");
    expect(sent(execute)).toEqual([ids.actor, ids.auth, ids.role, 200]);
    expect(casts(execute)).toEqual(["uuid", "uuid", "uuid", "int4"]);
  });

  it("reads an inactive Member as a refusal", async () => {
    const { loadRolePoolMatchesForMember } = repository([
      { matchesJson: null, outcome: "actor_forbidden" },
    ]);
    await expect(
      loadRolePoolMatchesForMember(actor, { limit: 10, roleId: ids.role }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });

  it("refuses an actor id that is not one, without a call", async () => {
    const { execute, loadRolePoolMatchesForMember } = repository([]);
    await expect(
      loadRolePoolMatchesForMember(
        { actorAuthUserId: ids.auth, actorMemberId: "member" },
        { limit: 10, roleId: ids.role },
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("loadTalentPool", () => {
  it("reads a page of entries with the origin Company and Role", async () => {
    const { execute, loadTalentPool } = repository([
      {
        entriesJson: {
          entries: [
            entry(),
            entry({ entryId: ids.entry2, personId: ids.person2 }),
          ],
          nextAfterEntryId: ids.entry2,
        },
        outcome: "loaded",
      },
    ]);
    const result = await loadTalentPool(pageQuery);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error();
    expect(result.page.nextAfterEntryId).toBe(ids.entry2);
    expect(result.page.entries[0]).toMatchObject({
      endedOn: "2026-03-14",
      originCompanyId: ids.company,
      originRoleId: ids.originRole,
      status: "open",
    });
    expect(result.page.entries[0]!.enteredAt).toEqual(
      new Date("2026-11-20T10:00:00.123456+00:00"),
    );
    expect(door(execute)).toBe("private.load_talent_pool");
    expect(sent(execute)).toEqual(["all", null, null, null, 2]);
    expect(casts(execute)).toEqual(["text", "text", "uuid", "uuid", "int4"]);
  });

  it("reads a closed not-now entry on the last page", async () => {
    const { loadTalentPool } = repository([
      {
        entriesJson: {
          entries: [
            entry({
              closedAt: "2026-11-21T10:00:00+00:00",
              closedReason: "complaint",
              endedBy: "not_now_reply",
              endedReasonCodes: ["bad_timing"],
              endedReasonList: "triage_not_interested_chips",
              kind: "not_now",
              revisitAfter: "2026-09-15",
              status: "closed",
            }),
          ],
          nextAfterEntryId: null,
        },
        outcome: "loaded",
      },
    ]);
    await expect(
      loadTalentPool({ ...pageQuery, kind: "not_now", status: "closed" }),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it("sends the filters and the cursor", async () => {
    const { execute, loadTalentPool } = repository([
      {
        entriesJson: { entries: [], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await loadTalentPool({
      afterEntryId: ids.entry1.toUpperCase(),
      kind: "second_in_line",
      limit: 200,
      personId: ids.person1,
      status: "open",
    });
    expect(sent(execute)).toEqual([
      "open",
      "second_in_line",
      ids.person1,
      ids.entry1,
      200,
    ]);
  });

  it("reads an invalid request as a refusal", async () => {
    const { loadTalentPool } = repository([
      { entriesJson: null, outcome: "invalid_request" },
    ]);
    await expect(loadTalentPool(pageQuery)).resolves.toEqual({
      outcome: "invalid_request",
    });
  });

  it.each([
    ["a key it does not know", { ...entry(), fullName: "A Person" }],
    ["an open entry with a closing reason", entry({ closedReason: "hired" })],
    [
      "a closed entry with no reason",
      entry({ closedAt: "2026-11-21T10:00:00+00:00", status: "closed" }),
    ],
    [
      "a revisit date on a second-in-line entry",
      entry({ revisitAfter: "2026-09-15" }),
    ],
    [
      "a not-now entry with no revisit date",
      entry({
        endedBy: "not_now_reply",
        endedReasonCodes: ["bad_timing"],
        endedReasonList: "triage_not_interested_chips",
        kind: "not_now",
      }),
    ],
    [
      "a closing reason of no list",
      entry({
        closedAt: "2026-11-21T10:00:00+00:00",
        closedReason: "bored",
        status: "closed",
      }),
    ],
    ["an unknown stamp", entry({ originTrainingUse: "maybe" })],
    ["a date that is a month", entry({ endedOn: "2026-03" })],
    [
      "a Role Brain item id as a reason",
      entry({
        endedReasonCodes: ["brain:3f1e2d4c-0000-4000-8000-000000000001"],
      }),
    ],
    ["a Company id that is not one", entry({ originCompanyId: "acme" })],
  ])("refuses an entry with %s", async (_label, badEntry) => {
    const { loadTalentPool } = repository([
      {
        entriesJson: { entries: [badEntry], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await expect(loadTalentPool(pageQuery)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    [
      "more entries than the limit",
      {
        entries: [
          entry(),
          entry({ entryId: ids.entry2 }),
          entry({ entryId: ids.entry3 }),
        ],
        nextAfterEntryId: null,
      },
    ],
    [
      "entries out of order",
      {
        entries: [entry({ entryId: ids.entry2 }), entry()],
        nextAfterEntryId: null,
      },
    ],
    [
      "a cursor on a short page",
      { entries: [entry()], nextAfterEntryId: ids.entry1 },
    ],
    [
      "a cursor that is not the last entry",
      {
        entries: [entry(), entry({ entryId: ids.entry2 })],
        nextAfterEntryId: ids.entry1,
      },
    ],
    [
      "a key it does not know",
      { entries: [], nextAfterEntryId: null, total: 0 },
    ],
  ])("refuses a page with %s", async (_label, document) => {
    const { loadTalentPool } = repository([
      { entriesJson: document, outcome: "loaded" },
    ]);
    await expect(loadTalentPool(pageQuery)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses an entry that is not of the kind, status or person asked", async () => {
    const wrongKind = repository([
      {
        entriesJson: { entries: [entry()], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await expect(
      wrongKind.loadTalentPool({ ...pageQuery, kind: "not_now" }),
    ).rejects.toThrow("database unavailable");
    const wrongStatus = repository([
      {
        entriesJson: { entries: [entry()], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await expect(
      wrongStatus.loadTalentPool({ ...pageQuery, status: "closed" }),
    ).rejects.toThrow("database unavailable");
    const wrongPerson = repository([
      {
        entriesJson: { entries: [entry()], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await expect(
      wrongPerson.loadTalentPool({ ...pageQuery, personId: ids.person2 }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a request the door does not take, without a call", async () => {
    const { execute, loadTalentPool } = repository([]);
    await expect(
      loadTalentPool({ ...pageQuery, status: "bogus" as never }),
    ).rejects.toThrow("database unavailable");
    await expect(
      loadTalentPool({ ...pageQuery, kind: "bogus" as never }),
    ).rejects.toThrow("database unavailable");
    await expect(loadTalentPool({ ...pageQuery, limit: 0 })).rejects.toThrow(
      "database unavailable",
    );
    await expect(loadTalentPool({ ...pageQuery, limit: 201 })).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      loadTalentPool({ ...pageQuery, personId: "person" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("loadTalentPoolForMember", () => {
  it("sends the actor first and reads the same page", async () => {
    const { execute, loadTalentPoolForMember } = repository([
      {
        entriesJson: { entries: [entry()], nextAfterEntryId: null },
        outcome: "loaded",
      },
    ]);
    await expect(
      loadTalentPoolForMember(actor, pageQuery),
    ).resolves.toMatchObject({ outcome: "loaded" });
    expect(door(execute)).toBe("private.load_talent_pool_for_member");
    expect(sent(execute)).toEqual([
      ids.actor,
      ids.auth,
      "all",
      null,
      null,
      null,
      2,
    ]);
    expect(casts(execute)).toEqual([
      "uuid",
      "uuid",
      "text",
      "text",
      "uuid",
      "uuid",
      "int4",
    ]);
  });

  it("reads an inactive Member as a refusal", async () => {
    const { loadTalentPoolForMember } = repository([
      { entriesJson: null, outcome: "actor_forbidden" },
    ]);
    await expect(loadTalentPoolForMember(actor, pageQuery)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
  });
});

describe("the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  it("answers the worker doors to the worker runtime only", async () => {
    prisma.query.mockResolvedValue([refreshRow()]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      worker.refreshTalentPoolEntries({ limit: 500 }),
    ).resolves.toMatchObject({ outcome: "refreshed" });
    await expect(
      web.refreshTalentPoolEntries({ limit: 500 }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadRolePoolMatches({ limit: 10, roleId: ids.role }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(web.loadTalentPool(pageQuery)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await worker.close();
    await web.close();
  });

  it("answers the Member doors to the web runtime only", async () => {
    prisma.query.mockResolvedValue([
      { matchesJson: null, outcome: "actor_forbidden" },
    ]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadRolePoolMatchesForMember(actor, { limit: 10, roleId: ids.role }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      worker.loadRolePoolMatchesForMember(actor, {
        limit: 10,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadTalentPoolForMember(actor, pageQuery),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await web.close();
  });
});
