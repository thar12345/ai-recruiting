import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { ContextBrainPublishPortCommand } from "@provena/application";
import type { GroundedContextBrainItem } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import { createContextBrainRepository } from "../src/context-brain-repository.ts";

const ids = {
  member: "10000000-0000-4000-8000-000000000001",
  user: "10000000-0000-4000-8000-000000000002",
  company: "10000000-0000-4000-8000-000000000003",
  role: "10000000-0000-4000-8000-000000000004",
  run: "10000000-0000-4000-8000-000000000005",
  build: "10000000-0000-4000-8000-000000000006",
  correlation: "10000000-0000-4000-8000-000000000007",
  brain: "10000000-0000-4000-8000-000000000008",
  version: "10000000-0000-4000-8000-000000000009",
  previous: "10000000-0000-4000-8000-00000000000a",
  item: "10000000-0000-4000-8000-00000000000b",
  context: "10000000-0000-4000-8000-00000000000c",
};
const stableKey = "a".repeat(32);
const secondKey = "b".repeat(32);
const secretText = "Synthetic private fact about a client";
const secretQuote = "synthetic private quote";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");

const actor = { actorMemberId: ids.member, actorAuthUserId: ids.user };
const scope = { companyId: ids.company, roleId: ids.role };

const segmentEvidence = {
  position: 1,
  kind: "context_segment",
  contextItemId: ids.context,
  segmentPosition: 2,
  quote: secretQuote,
  webUrl: null,
  webTitle: null,
  webPublisher: null,
  memberId: null,
} as const;
const webEvidence = {
  position: 2,
  kind: "web_source",
  contextItemId: null,
  segmentPosition: null,
  quote: null,
  webUrl: "https://example.test/about",
  webTitle: "About Example",
  webPublisher: "example.test",
  memberId: null,
} as const;
const memberEvidence = {
  position: 1,
  kind: "member_statement",
  contextItemId: null,
  segmentPosition: null,
  quote: null,
  webUrl: null,
  webTitle: null,
  webPublisher: null,
  memberId: ids.member,
} as const;

const groundedItem: GroundedContextBrainItem = {
  sectionKey: "what_they_do",
  position: 1,
  text: secretText,
  origin: "composed",
  stableKey,
  pinned: false,
  evidence: [segmentEvidence, webEvidence],
};
const publishCommand: ContextBrainPublishPortCommand = {
  companyId: ids.company,
  roleId: null,
  expectedLockVersion: 3,
  aiRunId: ids.run,
  buildId: ids.build,
  seniorityBand: null,
  sections: [
    { sectionKey: "what_they_do", coverage: "covered" },
    { sectionKey: "selling_points", coverage: "not_covered" },
  ],
  items: [groundedItem],
  correlationId: ids.correlation,
};

const band = { levelMin: "mid", levelMax: "senior", yearsMin: 3, yearsMax: 8 };
const document = (overrides: Record<string, unknown> = {}) => ({
  id: ids.version,
  versionNumber: 2,
  source: "composed",
  aiRunId: ids.run,
  buildId: ids.build,
  replacesVersionId: ids.previous,
  restoredFromVersionId: null,
  createdByMemberId: null,
  createdAt: "2026-11-29T18:00:00.123456+00:00",
  withdrawn: false,
  seniorityBand: null,
  sections: [
    { sectionKey: "what_they_do", coverage: "covered" },
    { sectionKey: "selling_points", coverage: "not_covered" },
  ],
  items: [
    {
      id: ids.item,
      sectionKey: "what_they_do",
      position: 1,
      text: secretText,
      origin: "composed",
      stableKey,
      pinned: false,
      evidence: [segmentEvidence, webEvidence],
    },
    {
      id: ids.brain,
      sectionKey: "what_they_do",
      position: 2,
      text: "A Member wrote this",
      origin: "member",
      stableKey: secondKey,
      pinned: true,
      evidence: [memberEvidence],
    },
  ],
  ...overrides,
});
const brain = (overrides: Record<string, unknown> = {}) => ({
  id: ids.brain,
  scope: "company",
  companyId: ids.company,
  roleId: null,
  lockVersion: 2,
  ...overrides,
});
const found = (overrides: Record<string, unknown> = {}) => ({
  outcome: "found",
  brain: brain(),
  version: document(),
  comparedWithVersionId: ids.previous,
  newStableKeys: [secondKey],
  ...overrides,
});
const entry = (overrides: Record<string, unknown> = {}) => ({
  id: ids.version,
  versionNumber: 2,
  source: "composed",
  createdAt: "2026-11-29T18:00:00+00:00",
  createdByMemberId: null,
  aiRunId: ids.run,
  buildId: ids.build,
  replacesVersionId: ids.previous,
  restoredFromVersionId: null,
  withdrawn: false,
  current: true,
  itemCount: 2,
  coveredSectionCount: 1,
  ...overrides,
});

function repository(
  execute: Parameters<typeof createContextBrainRepository>[0],
) {
  return createContextBrainRepository(execute, error);
}

function without(value: Record<string, unknown>, key: string) {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

describe("publish_context_brain_version", () => {
  it("sends the Brain, the lock, the build, the band and the payload as bound values, in the door's order", async () => {
    const execute = rows({
      outcome: "published",
      brainId: ids.brain,
      versionId: ids.version,
      versionNumber: 4,
      lockVersion: 4,
    });

    await repository(execute).publishContextBrainVersion({
      ...publishCommand,
      roleId: ids.role,
      seniorityBand: band as ContextBrainPublishPortCommand["seniorityBand"],
    });

    expect(execute).toHaveBeenCalledOnce();
    const values = callValues(execute);
    expect(values.slice(0, 5)).toStrictEqual([
      ids.company,
      ids.role,
      3,
      ids.run,
      ids.build,
    ]);
    expect(JSON.parse(values[5] as string)).toStrictEqual(band);
    expect(JSON.parse(values[6] as string)).toStrictEqual([
      { sectionKey: "what_they_do", coverage: "covered" },
      { sectionKey: "selling_points", coverage: "not_covered" },
    ]);
    expect(JSON.parse(values[7] as string)).toStrictEqual([
      {
        sectionKey: "what_they_do",
        position: 1,
        text: secretText,
        origin: "composed",
        stableKey,
        pinned: false,
        evidence: [segmentEvidence, webEvidence],
      },
    ]);
    expect(values[8]).toBe(ids.correlation);
    const statement = statementOf(execute);
    expect(statement).toContain("private.publish_context_brain_version(");
    expect(statement).toContain("::jsonb");
    expect(statement).not.toContain(secretText);
    expect(statement).not.toContain(secretQuote);
  });

  it("sends nulls for a Company Brain with no run and no band", async () => {
    const execute = rows({ outcome: "not_found" });

    await repository(execute).publishContextBrainVersion({
      ...publishCommand,
      aiRunId: null,
    });

    const values = callValues(execute);
    expect(values[1]).toBeNull();
    expect(values[3]).toBeNull();
    expect(values[5]).toBeNull();
  });

  it("sends only the keys the door takes, whatever else the caller's objects hold", async () => {
    const execute = rows({ outcome: "not_found" });

    await repository(execute).publishContextBrainVersion({
      ...publishCommand,
      items: [{ ...groundedItem, extra: "x" } as GroundedContextBrainItem],
      sections: [
        { sectionKey: "what_they_do", coverage: "covered", extra: 1 },
      ] as unknown as ContextBrainPublishPortCommand["sections"],
    });

    const values = callValues(execute);
    expect(
      Object.keys(JSON.parse(values[7] as string)[0]).sort(),
    ).toStrictEqual([
      "evidence",
      "origin",
      "pinned",
      "position",
      "sectionKey",
      "stableKey",
      "text",
    ]);
    expect(
      Object.keys(JSON.parse(values[6] as string)[0]).sort(),
    ).toStrictEqual(["coverage", "sectionKey"]);
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "not_found" });

    await repository(execute).publishContextBrainVersion({
      ...publishCommand,
      companyId: ids.company.toUpperCase(),
      buildId: ids.build.toUpperCase(),
      correlationId: ids.correlation.toUpperCase(),
    });

    const values = callValues(execute);
    expect(values[0]).toBe(ids.company);
    expect(values[4]).toBe(ids.build);
    expect(values[8]).toBe(ids.correlation);
  });

  it.each([
    [
      "published",
      {
        outcome: "published",
        brainId: ids.brain,
        versionId: ids.version,
        versionNumber: 4,
        lockVersion: 4,
      },
    ],
    [
      "unchanged",
      {
        outcome: "unchanged",
        versionId: ids.version,
        versionNumber: 3,
        lockVersion: 3,
      },
    ],
    [
      "replayed",
      { outcome: "replayed", versionId: ids.version, versionNumber: 2 },
    ],
    ["stale", { outcome: "stale", lockVersion: 7 }],
    [
      "an invalid version naming an item",
      { outcome: "invalid_version", reason: "evidence_missing", itemIndex: 4 },
    ],
  ])("parses %s", async (_name, answer) => {
    expect(
      await repository(rows(answer)).publishContextBrainVersion(publishCommand),
    ).toStrictEqual(answer);
  });

  it("parses an invalid version that names no item", async () => {
    expect(
      await repository(
        rows({ outcome: "invalid_version", reason: "sections_incomplete" }),
      ).publishContextBrainVersion(publishCommand),
    ).toStrictEqual({
      outcome: "invalid_version",
      reason: "sections_incomplete",
      itemIndex: null,
    });
  });

  it.each([
    "sections_incomplete",
    "coverage_mismatch",
    "item_invalid",
    "refused_content",
    "evidence_missing",
    "evidence_unresolved",
    "band_invalid",
    "restored_from_invalid",
  ])("parses the %s reason", async (reason) => {
    expect(
      await repository(
        rows({ outcome: "invalid_version", reason }),
      ).publishContextBrainVersion(publishCommand),
    ).toMatchObject({ outcome: "invalid_version", reason });
  });

  it.each([
    "not_found",
    "company_archived",
    "role_archived",
    "invalid_request",
  ])("parses the bare %s outcome", async (outcome) => {
    expect(
      await repository(rows({ outcome })).publishContextBrainVersion(
        publishCommand,
      ),
    ).toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "approved" }],
    ["an actor outcome the door never gives", { outcome: "actor_forbidden" }],
    ["a bare outcome with an extra key", { outcome: "not_found", extra: 1 }],
    [
      "a published answer with an extra key",
      {
        outcome: "published",
        brainId: ids.brain,
        versionId: ids.version,
        versionNumber: 1,
        lockVersion: 1,
        extra: true,
      },
    ],
    [
      "a published answer without its lock version",
      {
        outcome: "published",
        brainId: ids.brain,
        versionId: ids.version,
        versionNumber: 1,
      },
    ],
    [
      "a published answer at lock 0",
      {
        outcome: "published",
        brainId: ids.brain,
        versionId: ids.version,
        versionNumber: 1,
        lockVersion: 0,
      },
    ],
    [
      "a version number of 0",
      { outcome: "replayed", versionId: ids.version, versionNumber: 0 },
    ],
    [
      "an identifier that is not one",
      { outcome: "replayed", versionId: "nope", versionNumber: 1 },
    ],
    ["a stale lock below zero", { outcome: "stale", lockVersion: -1 }],
    [
      "an unknown reason",
      { outcome: "invalid_version", reason: "cosmic_rays", itemIndex: 0 },
    ],
    [
      "an item index out of range",
      { outcome: "invalid_version", reason: "item_invalid", itemIndex: 225 },
    ],
    [
      "an item index below zero",
      { outcome: "invalid_version", reason: "item_invalid", itemIndex: -1 },
    ],
    [
      "an invalid version with an extra key",
      { outcome: "invalid_version", reason: "item_invalid", detail: "x" },
    ],
    ["no outcome", { reason: "item_invalid" }],
    ["a string", "published"],
    ["null", null],
    ["a list", []],
  ])("rejects %s", async (_name, answer) => {
    await expect(
      repository(rows(answer)).publishContextBrainVersion(publishCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["not an array of rows", vi.fn().mockResolvedValue({ value: {} })],
    ["no row", vi.fn().mockResolvedValue([])],
    ["two rows", vi.fn().mockResolvedValue([{ value: {} }, { value: {} }])],
    [
      "a row with another column",
      vi
        .fn()
        .mockResolvedValue([{ value: { outcome: "not_found" }, extra: 1 }]),
    ],
  ])("rejects a result that is %s", async (_name, execute) => {
    await expect(
      repository(execute).publishContextBrainVersion(publishCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["a company that is not an id", { companyId: "acme" }],
    ["a build that is not an id", { buildId: "build" }],
    ["a correlation that is not an id", { correlationId: "x" }],
    ["a Role that is not an id", { roleId: "role" }],
    ["an AI run that is not an id", { aiRunId: "run" }],
    ["a lock version below zero", { expectedLockVersion: -1 }],
    ["a lock version that is not an integer", { expectedLockVersion: 1.5 }],
  ])("sends nothing for %s", async (_name, overrides) => {
    const execute = rows({ outcome: "not_found" });

    await expect(
      repository(execute).publishContextBrainVersion({
        ...publishCommand,
        ...overrides,
      } as ContextBrainPublishPortCommand),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("throws the fixed error with no cause when the database fails, whatever it says", async () => {
    const failure = Object.assign(
      new Error(`duplicate key value violates "${secretText}"`),
      { code: "23505", detail: secretQuote },
    );

    const thrown = await repository(vi.fn().mockRejectedValue(failure))
      .publishContextBrainVersion(publishCommand)
      .catch((caught: unknown) => caught);

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe(fixedMessage);
    expect((thrown as Error).cause).toBeUndefined();
    expect(JSON.stringify(thrown)).not.toContain(secretText);
  });
});

describe("load_context_brain", () => {
  it("sends the Member, the Company and the Role as bound values, in the door's order", async () => {
    const execute = rows({ outcome: "not_built" });

    await repository(execute).loadContextBrain(actor, scope);

    expect(callValues(execute)).toStrictEqual([
      ids.member,
      ids.user,
      ids.company,
      ids.role,
    ]);
    expect(statementOf(execute)).toContain("private.load_context_brain(");
  });

  it("sends a null Role for the Company Brain and lowercases identifiers", async () => {
    const execute = rows({ outcome: "not_built" });

    await repository(execute).loadContextBrain(
      {
        actorMemberId: ids.member.toUpperCase(),
        actorAuthUserId: ids.user.toUpperCase(),
      },
      { companyId: ids.company.toUpperCase(), roleId: null },
    );

    expect(callValues(execute)).toStrictEqual([
      ids.member,
      ids.user,
      ids.company,
      null,
    ]);
  });

  it("parses the current version with its sections, items and evidence", async () => {
    const result = await repository(rows(found())).loadContextBrain(
      actor,
      scope,
    );

    expect(result).toStrictEqual({
      outcome: "found",
      brain: {
        id: ids.brain,
        scope: "company",
        companyId: ids.company,
        roleId: null,
        lockVersion: 2,
      },
      version: document(),
      comparedWithVersionId: ids.previous,
      newStableKeys: [secondKey],
    });
  });

  it("parses a Role Brain with a seniority band and no comparison", async () => {
    const result = await repository(
      rows(
        found({
          brain: brain({ scope: "role", roleId: ids.role }),
          version: document({ seniorityBand: band, replacesVersionId: null }),
          comparedWithVersionId: null,
          newStableKeys: [],
        }),
      ),
    ).loadContextBrain(actor, scope);

    expect(result).toMatchObject({
      outcome: "found",
      brain: { scope: "role", roleId: ids.role },
      version: { seniorityBand: band },
      comparedWithVersionId: null,
      newStableKeys: [],
    });
  });

  it.each(["not_built", "not_found", "invalid_request", "actor_forbidden"])(
    "parses the bare %s outcome",
    async (outcome) => {
      expect(
        await repository(rows({ outcome })).loadContextBrain(actor, scope),
      ).toStrictEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "listed" }],
    ["a bare outcome with an extra key", { outcome: "not_built", extra: 1 }],
    ["an answer with an extra key", found({ extra: 1 })],
    ["an answer missing a key", without(found(), "newStableKeys")],
    ["a Brain with an extra key", found({ brain: brain({ extra: 1 }) })],
    ["a Brain with an unknown scope", found({ brain: brain({ scope: "x" }) })],
    ["a negative lock version", found({ brain: brain({ lockVersion: -1 }) })],
    ["a version with an extra key", found({ version: document({ extra: 1 }) })],
    [
      "a version missing a key",
      found({ version: without(document(), "withdrawn") }),
    ],
    ["an unknown source", found({ version: document({ source: "imported" }) })],
    [
      "a timestamp that is not one",
      found({ version: document({ createdAt: "yesterday" }) }),
    ],
    [
      "a withdrawn flag that is a string",
      found({ version: document({ withdrawn: "no" }) }),
    ],
    [
      "a band with an extra key",
      found({ version: document({ seniorityBand: { ...band, extra: 1 } }) }),
    ],
    [
      "a band that is out of order",
      found({
        version: document({
          seniorityBand: { ...band, levelMin: "director", levelMax: "mid" },
        }),
      }),
    ],
    [
      "a section with an unknown key",
      found({
        version: document({
          sections: [{ sectionKey: "talent_sources", coverage: "covered" }],
        }),
      }),
    ],
    [
      "a section with an unknown coverage",
      found({
        version: document({
          sections: [{ sectionKey: "what_they_do", coverage: "supported" }],
        }),
      }),
    ],
    [
      "a section with an extra key",
      found({
        version: document({
          sections: [
            { sectionKey: "what_they_do", coverage: "covered", extra: 1 },
          ],
        }),
      }),
    ],
    ["a stable key of the wrong form", found({ newStableKeys: ["XYZ"] })],
    [
      "an item stable key of the wrong form",
      found({
        version: document({
          items: [{ ...document().items[0]!, stableKey: "XYZ" }],
        }),
      }),
    ],
    [
      "an item with an extra key",
      found({
        version: document({ items: [{ ...document().items[0]!, extra: 1 }] }),
      }),
    ],
    [
      "an item missing a key",
      found({
        version: document({
          items: [without(document().items[0]!, "pinned")],
        }),
      }),
    ],
    [
      "an item with no evidence",
      found({
        version: document({
          items: [{ ...document().items[0]!, evidence: [] }],
        }),
      }),
    ],
    [
      "an item with more than ten evidence rows",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: Array.from({ length: 11 }, (_, index) => ({
                ...segmentEvidence,
                position: index + 1,
              })),
            },
          ],
        }),
      }),
    ],
    [
      "an item at position 26",
      found({
        version: document({
          items: [{ ...document().items[0]!, position: 26 }],
        }),
      }),
    ],
    [
      "an item with an unknown origin",
      found({
        version: document({
          items: [{ ...document().items[0]!, origin: "model" }],
        }),
      }),
    ],
    [
      "an item with empty text",
      found({
        version: document({ items: [{ ...document().items[0]!, text: "" }] }),
      }),
    ],
    [
      "an evidence row missing a key",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [without(segmentEvidence, "webTitle")],
            },
          ],
        }),
      }),
    ],
    [
      "an evidence row with an extra key",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...segmentEvidence, extra: 1 }],
            },
          ],
        }),
      }),
    ],
    [
      "an evidence row of an unknown kind",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...segmentEvidence, kind: "email" }],
            },
          ],
        }),
      }),
    ],
    [
      "a segment row that carries a web address",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [
                { ...segmentEvidence, webUrl: "https://example.test/" },
              ],
            },
          ],
        }),
      }),
    ],
    [
      "a segment row with no quote",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...segmentEvidence, quote: null }],
            },
          ],
        }),
      }),
    ],
    [
      "a web row that carries a quote",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...webEvidence, position: 1, quote: "x" }],
            },
          ],
        }),
      }),
    ],
    [
      "a Member row with no Member",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...memberEvidence, memberId: null }],
            },
          ],
        }),
      }),
    ],
    [
      "an evidence position of 0",
      found({
        version: document({
          items: [
            {
              ...document().items[0]!,
              evidence: [{ ...segmentEvidence, position: 0 }],
            },
          ],
        }),
      }),
    ],
    ["a string", "found"],
    ["null", null],
  ])("rejects %s", async (_name, answer) => {
    await expect(
      repository(rows(answer)).loadContextBrain(actor, scope),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["a Member that is not an id", { ...actor, actorMemberId: "me" }, scope],
    [
      "an auth user that is not an id",
      { ...actor, actorAuthUserId: "" },
      scope,
    ],
    ["a Company that is not an id", actor, { ...scope, companyId: "acme" }],
    ["a Role that is not an id", actor, { ...scope, roleId: "role" }],
  ])("sends nothing for %s", async (_name, who, where) => {
    const execute = rows({ outcome: "not_built" });

    await expect(
      repository(execute).loadContextBrain(who, where),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("throws the fixed error with no cause when the database fails", async () => {
    const thrown = await repository(
      vi.fn().mockRejectedValue(new Error(secretText)),
    )
      .loadContextBrain(actor, scope)
      .catch((caught: unknown) => caught);

    expect((thrown as Error).message).toBe(fixedMessage);
    expect((thrown as Error).cause).toBeUndefined();
  });
});

describe("list_context_brain_versions", () => {
  const listCommand = { ...scope, limit: 20, beforeVersionNumber: 9 };

  it("sends the Member, the scope, the limit and the page cursor as bound values", async () => {
    const execute = rows({ outcome: "not_built" });

    await repository(execute).listContextBrainVersions(actor, listCommand);

    expect(callValues(execute)).toStrictEqual([
      ids.member,
      ids.user,
      ids.company,
      ids.role,
      20,
      9,
    ]);
    expect(statementOf(execute)).toContain(
      "private.list_context_brain_versions(",
    );
  });

  it("sends the largest cursor the integer column holds", async () => {
    const execute = rows({ outcome: "not_built" });

    await repository(execute).listContextBrainVersions(actor, {
      ...listCommand,
      beforeVersionNumber: 2_147_483_647,
    });

    expect(callValues(execute)[5]).toBe(2_147_483_647);
  });

  it("answers invalid_request, without asking the database, for a cursor past the integer column", async () => {
    const execute = rows({ outcome: "not_built" });

    expect(
      await repository(execute).listContextBrainVersions(actor, {
        ...listCommand,
        beforeVersionNumber: 2_147_483_648,
      }),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends a null cursor and a null Role", async () => {
    const execute = rows({ outcome: "not_built" });

    await repository(execute).listContextBrainVersions(actor, {
      companyId: ids.company,
      roleId: null,
      limit: 50,
      beforeVersionNumber: null,
    });

    expect(callValues(execute).slice(3)).toStrictEqual([null, 50, null]);
  });

  it("parses a page of versions", async () => {
    const result = await repository(
      rows({
        outcome: "listed",
        versions: [
          entry(),
          entry({
            id: ids.previous,
            versionNumber: 1,
            current: false,
            withdrawn: true,
            source: "rollback",
            createdByMemberId: ids.member,
            aiRunId: null,
            buildId: null,
            replacesVersionId: null,
            restoredFromVersionId: ids.item,
          }),
        ],
        hasMore: true,
      }),
    ).listContextBrainVersions(actor, listCommand);

    expect(result).toStrictEqual({
      outcome: "listed",
      versions: [
        entry(),
        entry({
          id: ids.previous,
          versionNumber: 1,
          current: false,
          withdrawn: true,
          source: "rollback",
          createdByMemberId: ids.member,
          aiRunId: null,
          buildId: null,
          replacesVersionId: null,
          restoredFromVersionId: ids.item,
        }),
      ],
      hasMore: true,
    });
  });

  it("parses an empty page", async () => {
    expect(
      await repository(
        rows({ outcome: "listed", versions: [], hasMore: false }),
      ).listContextBrainVersions(actor, listCommand),
    ).toStrictEqual({ outcome: "listed", versions: [], hasMore: false });
  });

  it.each(["not_built", "not_found", "invalid_request", "actor_forbidden"])(
    "parses the bare %s outcome",
    async (outcome) => {
      expect(
        await repository(rows({ outcome })).listContextBrainVersions(
          actor,
          listCommand,
        ),
      ).toStrictEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "found" }],
    [
      "a page with an extra key",
      { outcome: "listed", versions: [], hasMore: false, extra: 1 },
    ],
    ["a page without hasMore", { outcome: "listed", versions: [] }],
    [
      "a hasMore that is a string",
      { outcome: "listed", versions: [], hasMore: "no" },
    ],
    [
      "an entry with an extra key",
      { outcome: "listed", versions: [entry({ extra: 1 })], hasMore: false },
    ],
    [
      "an entry missing a key",
      {
        outcome: "listed",
        versions: [without(entry(), "current")],
        hasMore: false,
      },
    ],
    [
      "an entry with an unknown source",
      {
        outcome: "listed",
        versions: [entry({ source: "import" })],
        hasMore: false,
      },
    ],
    [
      "an entry with no items",
      {
        outcome: "listed",
        versions: [entry({ itemCount: 0 })],
        hasMore: false,
      },
    ],
    [
      "an entry with more covered sections than exist",
      {
        outcome: "listed",
        versions: [entry({ coveredSectionCount: 18 })],
        hasMore: false,
      },
    ],
    [
      "more than fifty entries",
      {
        outcome: "listed",
        versions: Array.from({ length: 51 }, () => entry()),
        hasMore: true,
      },
    ],
    [
      "versions that are not a list",
      { outcome: "listed", versions: {}, hasMore: false },
    ],
  ])("rejects %s", async (_name, answer) => {
    await expect(
      repository(rows(answer)).listContextBrainVersions(actor, listCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["a limit of 0", { limit: 0 }],
    ["a limit over 50", { limit: 51 }],
    ["a limit that is not an integer", { limit: 1.5 }],
    ["a cursor below 1", { beforeVersionNumber: 0 }],
    ["a cursor that is not an integer", { beforeVersionNumber: 1.5 }],
    ["a Company that is not an id", { companyId: "acme" }],
  ])("sends nothing for %s", async (_name, overrides) => {
    const execute = rows({ outcome: "not_built" });

    await expect(
      repository(execute).listContextBrainVersions(actor, {
        ...listCommand,
        ...overrides,
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("load_context_brain_for_build", () => {
  it("sends the Company and the Role as bound values", async () => {
    const execute = rows({ outcome: "not_built", lockVersion: 0 });

    await repository(execute).loadContextBrainForBuild(scope);

    expect(callValues(execute)).toStrictEqual([ids.company, ids.role]);
    expect(statementOf(execute)).toContain(
      "private.load_context_brain_for_build(",
    );
  });

  it("sends a null Role for the Company Brain", async () => {
    const execute = rows({ outcome: "not_found" });

    await repository(execute).loadContextBrainForBuild({
      companyId: ids.company.toUpperCase(),
      roleId: null,
    });

    expect(callValues(execute)).toStrictEqual([ids.company, null]);
  });

  it("parses the current version and the lock to publish against", async () => {
    const result = await repository(
      rows({ outcome: "found", brain: brain(), version: document() }),
    ).loadContextBrainForBuild(scope);

    expect(result).toStrictEqual({
      outcome: "found",
      brain: {
        id: ids.brain,
        scope: "company",
        companyId: ids.company,
        roleId: null,
        lockVersion: 2,
      },
      version: document(),
    });
  });

  it("parses not_built with its lock version", async () => {
    expect(
      await repository(
        rows({ outcome: "not_built", lockVersion: 6 }),
      ).loadContextBrainForBuild(scope),
    ).toStrictEqual({ outcome: "not_built", lockVersion: 6 });
  });

  it.each(["not_found", "invalid_request"])(
    "parses the bare %s outcome",
    async (outcome) => {
      expect(
        await repository(rows({ outcome })).loadContextBrainForBuild(scope),
      ).toStrictEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "actor_forbidden" }],
    ["a not_built answer without a lock", { outcome: "not_built" }],
    [
      "a not_built answer with a negative lock",
      { outcome: "not_built", lockVersion: -1 },
    ],
    [
      "a not_built answer with an extra key",
      { outcome: "not_built", lockVersion: 0, extra: 1 },
    ],
    [
      "a found answer with an extra key",
      { outcome: "found", brain: brain(), version: document(), extra: 1 },
    ],
    ["a found answer carrying the Member read's keys", found()],
    [
      "a found answer with a bad version",
      { outcome: "found", brain: brain(), version: document({ items: [{}] }) },
    ],
    [
      "a bare outcome with an extra key",
      { outcome: "not_found", lockVersion: 0 },
    ],
  ])("rejects %s", async (_name, answer) => {
    await expect(
      repository(rows(answer)).loadContextBrainForBuild(scope),
    ).rejects.toThrow(fixedMessage);
  });

  it("sends nothing for a Company that is not an id", async () => {
    const execute = rows({ outcome: "not_found" });

    await expect(
      repository(execute).loadContextBrainForBuild({
        companyId: "acme",
        roleId: null,
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the runtime gates", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const workerDoors = (database: ReturnType<typeof createDatabase>) => [
    database.publishContextBrainVersion(publishCommand),
    database.loadContextBrainForBuild(scope),
  ];
  const webDoors = (database: ReturnType<typeof createDatabase>) => [
    database.loadContextBrain(actor, scope),
    database.listContextBrainVersions(actor, {
      ...scope,
      limit: 10,
      beforeVersionNumber: null,
    }),
  ];

  it("keeps the publish door and the build read to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of workerDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the two Member reads to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of webDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses every door on a closed handle", async () => {
    const closedWorker = createDatabase(url, { runtime: "worker" });
    await closedWorker.close();
    for (const door of workerDoors(closedWorker))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const closedWeb = createDatabase(url, { runtime: "web" });
    await closedWeb.close();
    for (const door of webDoors(closedWeb))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
