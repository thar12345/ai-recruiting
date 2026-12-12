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

import type { AutonomousSourcingRoleReviewQueueRequest } from "@provena/application";
import { autonomousSourcingReviewQueueOutcomes } from "@provena/domain";

import {
  createAutonomousSourcingRoleReviewQueueRepository,
  type AutonomousSourcingRoleReviewQueueQueryExecutor,
} from "../src/autonomous-sourcing/role-review-queue-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (kind: number, n: number) =>
  `${String(kind).repeat(8)}-${String(kind).repeat(4)}-4${String(kind).repeat(3)}-8${String(kind).repeat(3)}-${String(n).padStart(12, "0")}`;
const member = id(1, 1);
const authUser = id(1, 2);
const role = id(2, 1);
const actor = { actorAuthUserId: authUser, actorMemberId: member };
const readAt = "2026-11-30T12:00:00+00:00";
const since = new Date("2026-11-30T11:00:00.000Z");

const request: AutonomousSourcingRoleReviewQueueRequest = {
  droppedSince: since,
  pageOffset: 0,
  pageSize: 25,
  roleId: role,
  sort: "willingness",
};

const SEEDED_NAME = "Zed Quillfeather";
const SEEDED_QUOTE = "Ran the payment ledger for six years";
const SEEDED_URL = "https://www.linkedin.com/in/zed-quillfeather";

const profile = (n: number) => ({
  fullName: `${SEEDED_NAME} ${n}`,
  headline: "Payments lead",
  linkedinUrl: n === 1 ? SEEDED_URL : null,
  location: "London, UK",
  profileJson: {
    collectionEvidence: null,
    currentCompanyName: "Employer",
    currentEmployment: [
      {
        employerName: "Employer",
        providerCompanyId: "exa-1",
        startDate: { precision: "month", value: "2020-03" },
        title: "Payments Lead",
      },
    ],
    currentTitle: "Payments Lead",
    fullName: `${SEEDED_NAME} ${n}`,
    headline: "Payments lead",
    location: "London, UK",
    pastEmployment: [],
    schemaVersion: 5,
    schools: [{ endYear: 2012, name: "Example University", startYear: 2008 }],
  },
  profileSchemaVersion: 5,
});

const seniority = {
  band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
  fit: "within",
  level: "senior",
};

const personaFoundBy = {
  company: {
    domain: "aurora.example.test",
    name: "Aurora Pay",
    targetCompanyId: id(3, 1),
  },
  kind: "role_persona",
  personaId: id(4, 1),
  personaLabel: "Payments engineers at Aurora Pay",
  personaVersionId: id(4, 2),
  scope: "company",
};
const marketFoundBy = {
  ...personaFoundBy,
  company: null,
  personaLabel: "Payments leads in the wider market",
  scope: "market",
};
const searchFoundBy = {
  company: {
    domain: null,
    name: "Old Search Company",
    sourceGroup: "recommended",
    targetCompanyId: id(3, 2),
  },
  kind: "company_search",
  personaVersionId: id(4, 3),
  searchId: id(4, 4),
};

const scoredWillingness = (resultId: string) => ({
  band: "high",
  factors: [
    {
      fact: { id: "t1", kind: "employer_tenure_months", months: 47 },
      factId: "t1",
      direction: "more_likely",
      note: "Long tenure.",
    },
  ],
  notAvailableReason: null,
  resultId,
  score: 90,
  signalsAsOf: "2026-11-30",
  status: "scored",
  summary: "Long tenure makes a move more likely.",
});
const notReadWillingness = (resultId: string) => ({
  band: null,
  factors: [],
  notAvailableReason: "not_read",
  resultId,
  score: null,
  signalsAsOf: null,
  status: null,
  summary: null,
});
const thinWillingness = (resultId: string) => ({
  ...notReadWillingness(resultId),
  notAvailableReason: "not_enough_data",
  signalsAsOf: "2026-11-30",
  status: "not_enough_data",
});

const marketSignal = (n: number) => ({
  functionKey: null,
  kind: "layoffs",
  occurredOn: `2026-11-${String(21 - n).padStart(2, "0")}`,
  origin: "news_research",
  publisher: "news.example",
  signalId: id(5, 10 + n),
  sourceUrl: `https://news.example/${n}`,
  strength: "high",
});
// Seven live signals, of which a card lists the five strongest and newest.
const market = {
  liveSignalCount: 7,
  marketCompanyId: id(5, 1),
  score: { opennessScore: 70, scoredOn: "2026-11-30", state: "current" },
  signals: [1, 2, 3, 4, 5].map(marketSignal),
  signalsTruncated: true,
  trackingStatus: "tracked",
};

const fitCard = (position: number, overrides: Record<string, unknown> = {}) => {
  const resultId = id(6, position);
  return {
    antiPatterns: [],
    confidence: "high",
    cycleNumber: 3,
    earlierBrief: false,
    employer: { market, name: "Employer" },
    fitRank: 2,
    foundBy: personaFoundBy,
    group: "strong",
    judgedAt: "2026-11-03T12:41:59.24003+00:00",
    judgementId: id(7, position),
    mustHaves: [
      {
        basis: "stated",
        inference: null,
        key: "must_have:1",
        quotes: [SEEDED_QUOTE],
        reading: "met",
        text: "Six years running payment systems",
      },
      {
        basis: "inferred",
        inference: "Ran the ledger, so owned its pager.",
        key: "must_have:2",
        quotes: ["Ran the ledger on-call"],
        reading: "met",
        text: "Has owned an on-call rotation",
      },
    ],
    niceToHaves: [
      {
        key: "nice_to_have:1",
        quotes: ["Maintainer of a Kafka client library"],
        reading: "met",
        text: "Maintains an open-source library",
      },
    ],
    position,
    profile: profile(position),
    reason: "Judgement reason on the profile.",
    rejectSample: false,
    resultId,
    seniority,
    shownAt: null,
    stillToCheck: "Confirm the notice period.",
    verdict: "strong",
    willingness: scoredWillingness(resultId),
    willingnessReadId: id(8, position),
    ...overrides,
  };
};
const maybeCard = (position: number, overrides: Record<string, unknown> = {}) =>
  fitCard(position, {
    confidence: "medium",
    fitRank: 0,
    foundBy: marketFoundBy,
    group: "maybe",
    niceToHaves: [],
    verdict: "maybe",
    willingness: thinWillingness(id(6, position)),
    ...overrides,
  });
const oldSecondLook = (position: number) =>
  fitCard(position, {
    antiPatterns: [
      {
        key: "anti_pattern:1",
        quotes: ["Contract work for agencies only"],
        text: "Only agency work",
      },
    ],
    confidence: null,
    earlierBrief: true,
    employer: null,
    fitRank: null,
    foundBy: searchFoundBy,
    group: "second_look",
    mustHaves: [
      {
        basis: "stated",
        inference: null,
        key: "must_have:1",
        quotes: ["Led card payment systems."],
        reading: "met",
        text: "Runs payment systems",
      },
      {
        basis: "stated",
        inference: null,
        key: "must_have:2",
        quotes: [],
        reading: "cant_tell",
        text: "Has led engineers",
      },
    ],
    niceToHaves: [],
    rejectSample: true,
    stillToCheck: null,
    verdict: "no",
    willingness: notReadWillingness(id(6, position)),
    willingnessReadId: null,
  });

const decided = (n: number, overrides: Record<string, unknown> = {}) => ({
  candidacyId: id(9, n),
  canUndo: true,
  decidedAt: "2026-11-30T11:30:00+00:00",
  decision: "approved",
  decisionId: id(9, 100 + n),
  fullName: `${SEEDED_NAME} ${n}`,
  note: null,
  quickPicks: [],
  rejectSample: false,
  resultId: id(6, n),
  undoUntil: "2026-12-01T11:30:00+00:00",
  ...overrides,
});

const summary = (overrides: Record<string, unknown> = {}) => ({
  appliedSort: "willingness",
  droppedSince: {
    inPipelineCount: 1,
    since: since.toISOString(),
    suppressedCount: 1,
  },
  inPipelineCount: 2,
  maybeCount: 1,
  pageOffset: 0,
  pageSize: 25,
  readAt,
  secondLookCount: 1,
  strongCount: 1,
  suppressedCount: 2,
  totalCount: 3,
  willingnessEnabled: true,
  ...overrides,
});

const loadedRow = (overrides: Record<string, unknown> = {}) => ({
  cardsJson: [fitCard(1), maybeCard(2), oldSecondLook(3)],
  decidedJson: [
    decided(1),
    decided(4, {
      canUndo: false,
      undoUntil: null,
      decision: "rejected",
      candidacyId: null,
    }),
  ],
  outcome: "loaded",
  summaryJson: summary(),
  ...overrides,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingRoleReviewQueueQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingRoleReviewQueueRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const refused = (rows: unknown, given = request) =>
  expect(
    repository(rows).port.loadAutonomousSourcingRoleReviewQueue(actor, given),
  ).rejects.toThrow("database unavailable");

// A page is edited at a path the type of a door row does not name, so the editor takes it loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mutate = <T>(source: T, change: (copy: any) => void): T => {
  const copy = structuredClone(source);
  change(copy);
  return copy;
};

beforeEach(() => {
  prisma.query.mockReset();
  prisma.disconnect.mockClear();
});

describe("loadAutonomousSourcingRoleReviewQueue", () => {
  it("sends the request in lowercase as the door's seven arguments", async () => {
    const { execute, port } = repository([loadedRow()]);
    await port.loadAutonomousSourcingRoleReviewQueue(
      {
        actorAuthUserId: authUser.toUpperCase(),
        actorMemberId: member.toUpperCase(),
      },
      { ...request, roleId: role.toUpperCase() },
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      member,
      authUser,
      role,
      "willingness",
      25,
      0,
      since.toISOString(),
    ]);
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain(
      "private.load_autonomous_sourcing_role_review_queue(",
    );
    expect(text).toContain("pg_catalog.uuid");
    expect(text).toContain("pg_catalog.timestamptz");
  });

  it("sends no earlier read time as null", async () => {
    const { execute, port } = repository([
      loadedRow({ summaryJson: summary({ droppedSince: null }) }),
    ]);
    await port.loadAutonomousSourcingRoleReviewQueue(actor, {
      ...request,
      droppedSince: null,
    });
    expect(execute.mock.calls[0]!.slice(1)[6]).toBeNull();
  });

  it("maps a fit card, a market card and an older judgement's second look", async () => {
    const { port } = repository([loadedRow()]);
    const result = await port.loadAutonomousSourcingRoleReviewQueue(
      actor,
      request,
    );
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.summary).toMatchObject({
      appliedSort: "willingness",
      droppedSince: { inPipelineCount: 1, suppressedCount: 1 },
      inPipelineCount: 2,
      totalCount: 3,
      willingnessEnabled: true,
    });
    expect(result.summary.readAt).toEqual(new Date(readAt));
    expect(result.summary.droppedSince!.since).toEqual(since);
    const [strong, maybe, second] = result.cards;
    expect(strong).toMatchObject({
      confidence: "high",
      earlierBrief: false,
      fitRank: 2,
      group: "strong",
      judgementId: id(7, 1),
      position: 1,
      rejectSample: false,
      resultId: id(6, 1),
      seniority,
      shownAt: null,
      stillToCheck: "Confirm the notice period.",
      verdict: "strong",
      willingnessReadId: id(8, 1),
    });
    expect(strong!.profile).toMatchObject({
      fullName: `${SEEDED_NAME} 1`,
      headline: "Payments lead",
      linkedinUrl: SEEDED_URL,
      location: "London, UK",
    });
    expect(strong!.profile.history!.currentEmployment[0]).toMatchObject({
      employerName: "Employer",
      title: "Payments Lead",
    });
    expect(strong!.profile.history!.schools[0]).toMatchObject({
      name: "Example University",
    });
    expect(strong!.mustHaves[1]).toEqual({
      basis: "inferred",
      inference: "Ran the ledger, so owned its pager.",
      key: "must_have:2",
      quotes: ["Ran the ledger on-call"],
      reading: "met",
      text: "Has owned an on-call rotation",
    });
    expect(strong!.foundBy).toEqual(personaFoundBy);
    expect(strong!.employer!.market).toMatchObject({
      liveSignalCount: 7,
      signalsTruncated: true,
      trackingStatus: "tracked",
    });
    expect(strong!.willingness).toMatchObject({
      band: "high",
      score: 90,
      status: "scored",
    });
    expect(maybe).toMatchObject({
      group: "maybe",
      verdict: "maybe",
      fitRank: 0,
    });
    expect(maybe!.foundBy).toMatchObject({ company: null, scope: "market" });
    expect(maybe!.willingness).toMatchObject({
      notAvailableReason: "not_enough_data",
    });
    expect(second).toMatchObject({
      confidence: null,
      earlierBrief: true,
      employer: null,
      fitRank: null,
      group: "second_look",
      rejectSample: true,
      stillToCheck: null,
      verdict: "no",
      willingness: { notAvailableReason: "not_read", status: null },
      willingnessReadId: null,
    });
    expect(second!.foundBy).toMatchObject({
      company: { name: "Old Search Company", sourceGroup: "recommended" },
      kind: "company_search",
    });
    expect(second!.antiPatterns[0]).toEqual({
      key: "anti_pattern:1",
      quotes: ["Contract work for agencies only"],
      text: "Only agency work",
    });
    expect(second!.niceToHaves).toEqual([]);
    expect(result.decided[0]).toMatchObject({
      canUndo: true,
      decision: "approved",
      undoUntil: new Date("2026-12-01T11:30:00+00:00"),
    });
    expect(result.decided[1]).toMatchObject({
      canUndo: false,
      decision: "rejected",
      undoUntil: null,
    });
  });

  it("maps a page with the willingness read off: no willingness and no read id on any card", async () => {
    const off = loadedRow({
      cardsJson: [fitCard(1), maybeCard(2), oldSecondLook(3)].map((card) => ({
        ...card,
        willingness: null,
        willingnessReadId: null,
      })),
      summaryJson: summary({ appliedSort: "fit", willingnessEnabled: false }),
    });
    const result = await repository([
      off,
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, request);
    expect(result.outcome).toBe("loaded");
    if (result.outcome === "loaded") {
      expect(result.cards.every((card) => card.willingness === null)).toBe(
        true,
      );
      expect(result.summary.appliedSort).toBe("fit");
    }
  });

  it("keeps only the history of a profile and gives none for one it cannot decode", async () => {
    const result = await repository([
      loadedRow({
        cardsJson: [
          fitCard(1, {
            profile: {
              ...profile(1),
              profileJson: {},
              profileSchemaVersion: 9,
            },
          }),
          maybeCard(2),
          oldSecondLook(3),
        ],
      }),
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, request);
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.cards[0]!.profile.history).toBeNull();
    expect(result.cards[0]!.profile.fullName).toBe(`${SEEDED_NAME} 1`);
    expect(Object.keys(result.cards[1]!.profile).sort()).toEqual([
      "fullName",
      "headline",
      "history",
      "linkedinUrl",
      "location",
    ]);
    expect(JSON.stringify(result.cards[1]!.profile)).not.toMatch(
      /photoUrl|profileText|exaPersonId|firstName/u,
    );
  });

  it("reads a link that is not https as absent", async () => {
    const result = await repository([
      loadedRow({
        cardsJson: [
          fitCard(1, {
            profile: {
              ...profile(1),
              linkedinUrl: "http://www.linkedin.com/in/x",
            },
          }),
          maybeCard(2),
          oldSecondLook(3),
        ],
      }),
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, request);
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.cards[0]!.profile.linkedinUrl).toBeNull();
  });

  it("reads an empty page at an offset beyond the total", async () => {
    const result = await repository([
      loadedRow({
        cardsJson: [],
        summaryJson: summary({ pageOffset: 10 }),
      }),
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, {
      ...request,
      pageOffset: 10,
    });
    expect(result.outcome).toBe("loaded");
    if (result.outcome === "loaded") expect(result.cards).toEqual([]);
  });

  it("reads a later page: positions run on from the offset and the groups follow the counts", async () => {
    const result = await repository([
      loadedRow({
        cardsJson: [maybeCard(2), oldSecondLook(3)],
        summaryJson: summary({ pageOffset: 1 }),
      }),
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, {
      ...request,
      pageOffset: 1,
    });
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.cards.map((card) => card.position)).toEqual([2, 3]);
  });

  it.each(
    autonomousSourcingReviewQueueOutcomes.filter(
      (outcome) => outcome !== "loaded",
    ),
  )("reads the %s answer, which carries no JSON", async (outcome) => {
    const result = await repository([
      { cardsJson: null, decidedJson: null, outcome, summaryJson: null },
    ]).port.loadAutonomousSourcingRoleReviewQueue(actor, request);
    expect(result).toEqual({ outcome });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each([
    ["a summary", { summaryJson: summary() }],
    ["cards", { cardsJson: [] }],
    ["decisions", { decidedJson: [] }],
  ])("refuses a refusal that carries %s", async (_name, extra) => {
    await refused([
      {
        cardsJson: null,
        decidedJson: null,
        outcome: "role_not_found",
        summaryJson: null,
        ...extra,
      },
    ]);
  });

  it("refuses an outcome this build does not know and a row of other keys or rows", async () => {
    await refused([{ ...loadedRow(), outcome: "pending" }]);
    await refused([{ ...loadedRow(), extra: 1 }]);
    await refused([{ cardsJson: [], outcome: "loaded" }]);
    await refused([]);
    await refused([loadedRow(), loadedRow()]);
  });

  describe("fails closed on a page it was not written for", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cases: readonly (readonly [string, (row: any) => void])[] = [
      ["an extra summary key", (row) => (row.summaryJson.extra = 1)],
      ["a missing summary key", (row) => delete row.summaryJson.readAt],
      [
        "groups that do not add up to the total",
        (row) => (row.summaryJson.totalCount = 4),
      ],
      [
        "an unknown applied sort",
        (row) => (row.summaryJson.appliedSort = "newest"),
      ],
      [
        "the willingness sort applied while the read is off",
        (row) => (row.summaryJson.willingnessEnabled = false),
      ],
      [
        "a page size that is not the request's",
        (row) => (row.summaryJson.pageSize = 10),
      ],
      [
        "a page offset that is not the request's",
        (row) => (row.summaryJson.pageOffset = 2),
      ],
      [
        "a dropped time that is not the request's",
        (row) =>
          (row.summaryJson.droppedSince.since = "2026-11-29T00:00:00.000Z"),
      ],
      [
        "more dropped than held back",
        (row) => (row.summaryJson.droppedSince.suppressedCount = 3),
      ],
      [
        "a dropped count with no time asked",
        (row) => (row.summaryJson.droppedSince = null),
      ],
      ["a negative count", (row) => (row.summaryJson.suppressedCount = -1)],
      [
        "a readAt that is not a time",
        (row) => (row.summaryJson.readAt = "yesterday"),
      ],
      [
        "more cards than the page holds",
        (row) => row.cardsJson.push(fitCard(4)),
      ],
      ["fewer cards than the page holds", (row) => row.cardsJson.pop()],
      [
        "positions that are not the page's",
        (row) => (row.cardsJson[1].position = 5),
      ],
      [
        "a duplicate card",
        (row) => (row.cardsJson[1].resultId = row.cardsJson[0].resultId),
      ],
      [
        "cards out of group order",
        (row) => {
          [row.cardsJson[0], row.cardsJson[1]] = [
            row.cardsJson[1],
            row.cardsJson[0],
          ];
          row.cardsJson[0].position = 1;
          row.cardsJson[1].position = 2;
        },
      ],
      [
        "a group that is not the position's",
        (row) => (row.cardsJson[0].group = "maybe"),
      ],
      [
        "a second look that was not drawn",
        (row) => (row.cardsJson[2].rejectSample = false),
      ],
      [
        "a drawn rejection of a plain group",
        (row) => (row.cardsJson[0].rejectSample = true),
      ],
      [
        "a strong group with a maybe verdict",
        (row) => (row.cardsJson[0].verdict = "maybe"),
      ],
      ["an unknown verdict", (row) => (row.cardsJson[0].verdict = "great")],
      [
        "an extra card key",
        (row) => (row.cardsJson[0].photoUrl = "https://photos.example.test/p"),
      ],
      ["a missing card key", (row) => delete row.cardsJson[0].earlierBrief],
      [
        "a confidence outside the list",
        (row) => (row.cardsJson[0].confidence = "certain"),
      ],
      [
        "a fit rank with no confidence",
        (row) => (row.cardsJson[0].confidence = null),
      ],
      ["a fit rank over twenty", (row) => (row.cardsJson[0].fitRank = 21)],
      [
        "a judgement id that is not an id",
        (row) => (row.cardsJson[0].judgementId = "judgement"),
      ],
      [
        "a profile with an extra key",
        (row) => (row.cardsJson[0].profile.profileText = "text"),
      ],
      [
        "a profile JSON that is not an object",
        (row) => (row.cardsJson[0].profile.profileJson = "x"),
      ],
      [
        "a must-have of an unknown reading",
        (row) => (row.cardsJson[0].mustHaves[0].reading = "maybe"),
      ],
      [
        "a must-have of an unknown basis",
        (row) => (row.cardsJson[0].mustHaves[0].basis = "guessed"),
      ],
      [
        "a met reading with no quote",
        (row) => (row.cardsJson[0].mustHaves[0].quotes = []),
      ],
      [
        "more than three quotes",
        (row) => (row.cardsJson[0].mustHaves[0].quotes = ["a", "b", "c", "d"]),
      ],
      [
        "a quote over three hundred characters",
        (row) => (row.cardsJson[0].mustHaves[0].quotes = ["q".repeat(301)]),
      ],
      [
        "a stated reading that says what it inferred",
        (row) => (row.cardsJson[0].mustHaves[0].inference = "x"),
      ],
      [
        "a duplicate must-have key",
        (row) => (row.cardsJson[0].mustHaves[1].key = "must_have:1"),
      ],
      [
        "an extra must-have key",
        (row) => (row.cardsJson[0].mustHaves[0].evidence = "x"),
      ],
      [
        "a nice-to-have with no quote",
        (row) => (row.cardsJson[0].niceToHaves[0].quotes = []),
      ],
      [
        "an anti-pattern with no quote",
        (row) =>
          (row.cardsJson[2].antiPatterns = [
            { key: "anti_pattern:1", quotes: [], text: "x" },
          ]),
      ],
      [
        "a level with no fit",
        (row) =>
          (row.cardsJson[0].seniority = {
            band: null,
            fit: null,
            level: "senior",
          }),
      ],
      [
        "a fit within no band",
        (row) =>
          (row.cardsJson[0].seniority = {
            band: null,
            fit: "within",
            level: "senior",
          }),
      ],
      [
        "a band that is not a band",
        (row) => (row.cardsJson[0].seniority.band = { levelMax: "senior" }),
      ],
      [
        "an unknown found-by kind",
        (row) => (row.cardsJson[0].foundBy.kind = "referral"),
      ],
      [
        "an unknown search scope",
        (row) => (row.cardsJson[0].foundBy.scope = "region"),
      ],
      [
        "a market search that names a company",
        (row) => (row.cardsJson[1].foundBy.company = personaFoundBy.company),
      ],
      [
        "a company search that names none",
        (row) => (row.cardsJson[0].foundBy.company = null),
      ],
      ["an extra found-by key", (row) => (row.cardsJson[0].foundBy.extra = 1)],
      [
        "a company search with an unknown source group",
        (row) => (row.cardsJson[2].foundBy.company.sourceGroup = "other"),
      ],
      [
        "an employer with an extra key",
        (row) => (row.cardsJson[0].employer.extra = 1),
      ],
      [
        "a market part with more signals than a card lists",
        (row) =>
          (row.cardsJson[0].employer.market.signals = Array.from(
            { length: 6 },
            () => row.cardsJson[0].employer.market.signals[0],
          )),
      ],
      [
        "a market part that is not one",
        (row) => (row.cardsJson[0].employer.market = { score: 1 }),
      ],
      [
        "a willingness that is not one",
        (row) => (row.cardsJson[0].willingness.band = "medium"),
      ],
      [
        "a willingness of another result",
        (row) => (row.cardsJson[0].willingness.resultId = id(6, 9)),
      ],
      [
        "a not-read willingness with a score",
        (row) => (row.cardsJson[2].willingness.score = 10),
      ],
      [
        "a read id with a not-read willingness",
        (row) => (row.cardsJson[2].willingnessReadId = id(8, 3)),
      ],
      [
        "no willingness while the read is on",
        (row) => (row.cardsJson[0].willingness = null),
      ],
      [
        "a willingness while the read is off",
        (row) => {
          row.summaryJson.willingnessEnabled = false;
          row.summaryJson.appliedSort = "fit";
        },
      ],
      ["a decision with an extra key", (row) => (row.decidedJson[0].extra = 1)],
      [
        "a decision of an unknown kind",
        (row) => (row.decidedJson[0].decision = "approval_undone"),
      ],
      [
        "an approval with no candidacy",
        (row) => (row.decidedJson[0].candidacyId = null),
      ],
      [
        "a rejection with a candidacy",
        (row) => (row.decidedJson[1].candidacyId = id(9, 1)),
      ],
      [
        "an undo window with no undo",
        (row) => (row.decidedJson[1].undoUntil = "2026-12-01T00:00:00+00:00"),
      ],
      [
        "an undo with no window",
        (row) => (row.decidedJson[0].undoUntil = null),
      ],
      [
        "a window that closed before the read",
        (row) => (row.decidedJson[0].undoUntil = "2026-11-30T11:45:00+00:00"),
      ],
      [
        "decisions oldest first",
        (row) => (row.decidedJson[1].decidedAt = "2026-11-30T11:59:00+00:00"),
      ],
      [
        "a duplicate decision",
        (row) =>
          (row.decidedJson[1].decisionId = row.decidedJson[0].decisionId),
      ],
      [
        "more decisions than the door lists",
        (row) =>
          (row.decidedJson = Array.from({ length: 21 }, (_, n) =>
            decided(n + 1, { decisionId: id(9, 200 + n) }),
          )),
      ],
      [
        "a pick that is not a reason code",
        (row) => (row.decidedJson[0].quickPicks = ["bored"]),
      ],
      [
        "a note over two thousand characters",
        (row) => (row.decidedJson[0].note = "n".repeat(2001)),
      ],
    ];
    it.each(cases)("%s", async (_name, change) => {
      await refused([mutate(loadedRow(), change)]);
    });
  });

  it("refuses a request the door would refuse, without querying", async () => {
    const { execute, port } = repository([loadedRow()]);
    for (const bad of [
      { roleId: "role" },
      { sort: "newest" },
      { pageSize: 0 },
      { pageSize: 51 },
      { pageSize: 1.5 },
      { pageOffset: -1 },
      { pageOffset: 10_001 },
      { droppedSince: new Date(Number.NaN) },
    ]) {
      await expect(
        port.loadAutonomousSourcingRoleReviewQueue(actor, {
          ...request,
          ...bad,
        } as AutonomousSourcingRoleReviewQueueRequest),
      ).rejects.toThrow("database unavailable");
    }
    for (const badActor of [
      { actorAuthUserId: authUser, actorMemberId: "member" },
      { actorAuthUserId: "user", actorMemberId: member },
    ]) {
      await expect(
        port.loadAutonomousSourcingRoleReviewQueue(badActor, request),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("carries nothing of a row in the error it throws", async () => {
    const poisoned = mutate(loadedRow(), (row) => {
      row.cardsJson[0].profile.photoUrl = SEEDED_URL;
      row.cardsJson[0].mustHaves[0].quotes = [SEEDED_QUOTE, ""];
    });
    const failure = await repository([poisoned])
      .port.loadAutonomousSourcingRoleReviewQueue(actor, request)
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(Error);
    const text = `${(failure as Error).message}${(failure as Error).stack ?? ""}${JSON.stringify(failure)}`;
    expect(text).not.toContain(SEEDED_NAME);
    expect(text).not.toContain(SEEDED_QUOTE);
    expect(text).not.toContain(SEEDED_URL);
    expect(text).not.toContain(authUser);
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue([loadedRow()]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingRoleReviewQueue(actor, request),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingRoleReviewQueue(actor, request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockClear();
    await expect(
      worker.loadAutonomousSourcingRoleReviewQueue(actor, request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await worker.close();
  });
});
