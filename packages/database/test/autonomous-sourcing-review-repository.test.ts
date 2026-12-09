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

import type {
  ApproveAutonomousSourcingResultCommand,
  RejectAutonomousSourcingResultCommand,
} from "@provena/application";
import {
  createAutonomousSourcingReviewRepository,
  type AutonomousSourcingReviewQueryExecutor,
} from "../src/autonomous-sourcing-review-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  candidacy: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
  company: "dddddddd-dddd-4ddd-8ddd-dddddddddd01",
  correlation: "44444444-4444-4444-8444-444444444444",
  decision: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01",
  decisionTwo: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02",
  key: "33333333-3333-4333-8333-333333333333",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  persona: "99999999-9999-4999-8999-999999999999",
  result: "11111111-1111-4111-8111-111111111101",
  resultTwo: "11111111-1111-4111-8111-111111111102",
  resultThree: "11111111-1111-4111-8111-111111111103",
  resultFour: "11111111-1111-4111-8111-111111111104",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  search: "77777777-7777-4777-8777-777777777777",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const summary = {
  aboveBudgetCount: 0,
  inPipelineCount: 1,
  maybeCount: 0,
  rejectSampleCount: 0,
  strongCount: 1,
  suppressedCount: 2,
  truncated: false,
  waitingCount: 1,
};
const card = {
  compensationPolicy: null,
  antiPatterns: [
    {
      evidence: "Changed employer every year.",
      stableKey: "anti_pattern:1",
      text: "Hops jobs every year",
    },
  ],
  company: {
    domain: "aurora.example.test",
    name: "Aurora Pay",
    sourceGroup: "mentioned",
    targetCompanyId: ids.company,
  },
  cycleNumber: 2,
  judgedAt: "2026-11-20T06:00:00.123456+00:00",
  mustHaves: [
    {
      evidence: "Led card payment systems.",
      reading: "met",
      stableKey: "must_have:1",
      text: "Five years running payment systems",
    },
    {
      evidence: null,
      reading: "cant_tell",
      stableKey: "must_have:2",
      text: "Has led a team of engineers",
    },
  ],
  person: {
    currentCompanyName: "Acme Payments",
    currentTitle: "Staff Engineer",
    fullName: "Zed Quillfeather",
    headline: "Builds payment platforms",
    linkedinUrl: "https://www.linkedin.com/in/zed",
    location: "London, UK",
    photoUrl: "https://images.example.test/zed.jpg",
  },
  reason: "Meets the first must-have and the second is not stated.",
  rejectSample: false,
  resultId: ids.result,
  search: { personaVersionId: ids.persona, searchId: ids.search },
  seniority: { band: null, fit: null, level: null },
  shownAt: null,
  verdict: "strong",
};
const band = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 12,
  yearsMin: 4,
} as const;
const decidedRejection = {
  canApprove: true,
  candidacyId: null,
  decidedAt: "2026-11-20T06:10:00.5+00:00",
  decidedByName: "Active Member",
  decision: "rejected",
  decisionId: ids.decision,
  fullName: "Ada Byron",
  note: null,
  quickPicks: ["wrong_level"],
  rejectSample: false,
  resultId: ids.resultTwo,
};
/** A person the judge turned away, drawn into the reviewer sample. */
const drawnCard = {
  ...card,
  antiPatterns: [],
  judgedAt: "2026-11-20T06:30:00.123456+00:00",
  mustHaves: [card.mustHaves[0]],
  reason: "The profile does not show payment experience.",
  rejectSample: true,
  resultId: ids.resultTwo,
  verdict: "no",
};
const loaded = {
  cardsJson: [card],
  decidedJson: [decidedRejection],
  outcome: "loaded",
  summaryJson: summary,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingReviewQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingReviewRepository(execute, error),
  };
}

describe("autonomous sourcing review queue read", () => {
  it("reads the cards, the summary and the current decisions", async () => {
    const { execute, port } = repository([loaded]);

    expect(
      await port.loadAutonomousSourcingReviewQueue(actor, ids.role),
    ).toEqual({
      outcome: "loaded",
      queue: {
        cards: [
          {
            ...card,
            judgedAt: new Date("2026-11-20T06:00:00.123Z"),
            shownAt: null,
          },
        ],
        decided: [
          {
            ...decidedRejection,
            decidedAt: new Date("2026-11-20T06:10:00.500Z"),
          },
        ],
        summary,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      false,
    ]);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_autonomous_sourcing_review_queue_v5(",
    );
    expect(execute.mock.calls[0]?.[0].join("?")).not.toContain(
      "private.load_autonomous_sourcing_review_queue_v3(",
    );
  });

  it("reads the level, the fit and the band of each card, and an older judgement as none", async () => {
    const within = {
      ...card,
      seniority: { band, fit: "within", level: "senior" },
    };
    const above = {
      ...drawnCard,
      seniority: { band, fit: "above", level: "lead" },
    };
    const byYears = {
      ...drawnCard,
      seniority: { band, fit: "below", level: null },
    };
    const unknown = {
      ...card,
      resultId: "11111111-1111-4111-8111-111111111103",
      seniority: { band, fit: "unknown", level: null },
    };
    const { port } = repository([
      {
        ...loaded,
        cardsJson: [card, within, unknown, byYears, above].map(
          (entry, index) => ({
            ...entry,
            resultId: `11111111-1111-4111-8111-11111111110${String(index + 1)}`,
          }),
        ),
        decidedJson: [],
        summaryJson: {
          ...summary,
          rejectSampleCount: 2,
          strongCount: 3,
          waitingCount: 5,
        },
      },
    ]);
    const result = await port.loadAutonomousSourcingReviewQueue(
      actor,
      ids.role,
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.queue.cards.map((entry) => entry.seniority)).toEqual([
      { band: null, fit: null, level: null },
      { band, fit: "within", level: "senior" },
      { band, fit: "unknown", level: null },
      { band, fit: "below", level: null },
      { band, fit: "above", level: "lead" },
    ]);
    expect(Object.isFrozen(result.queue.cards[1]?.seniority)).toBe(true);
    expect(Object.isFrozen(result.queue.cards[1]?.seniority.band)).toBe(true);
  });

  it("leaves out the decisions that take another back and still reads the answers", async () => {
    const approvalUndone = {
      ...decidedRejection,
      canApprove: false,
      candidacyId: ids.candidacy,
      decision: "approval_undone",
      decisionId: ids.candidacy,
      quickPicks: [],
      resultId: ids.resultThree,
    };
    const rejectionUndone = {
      ...decidedRejection,
      canApprove: false,
      decision: "rejection_undone",
      decisionId: ids.decisionTwo,
      quickPicks: [],
      resultId: ids.resultFour,
    };
    const { port } = repository([
      {
        ...loaded,
        decidedJson: [approvalUndone, decidedRejection, rejectionUndone],
      },
    ]);
    const result = await port.loadAutonomousSourcingReviewQueue(
      actor,
      ids.role,
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.queue.decided.map((entry) => entry.decisionId)).toEqual([
      ids.decision,
    ]);
  });

  it("still refuses a decision kind it does not know", async () => {
    const { port } = repository([
      {
        ...loaded,
        decidedJson: [
          { ...decidedRejection, canApprove: false, decision: "withdrawn" },
        ],
      },
    ]);
    await expect(
      port.loadAutonomousSourcingReviewQueue(actor, ids.role),
    ).rejects.toThrow();
  });

  it("reads a drawn judge rejection after the strong card and counts it", async () => {
    const { port } = repository([
      {
        ...loaded,
        cardsJson: [card, drawnCard],
        decidedJson: [{ ...decidedRejection, rejectSample: true }],
        summaryJson: { ...summary, rejectSampleCount: 1, waitingCount: 2 },
      },
    ]);
    const result = await port.loadAutonomousSourcingReviewQueue(
      actor,
      ids.role,
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(
      result.queue.cards.map((entry) => [entry.verdict, entry.rejectSample]),
    ).toEqual([
      ["strong", false],
      ["no", true],
    ]);
    expect(result.queue.summary.rejectSampleCount).toBe(1);
    expect(result.queue.decided[0]?.rejectSample).toBe(true);
  });

  it("reads a link or an image that is not https as absent", async () => {
    const { port } = repository([
      {
        ...loaded,
        cardsJson: [
          {
            ...card,
            person: {
              ...card.person,
              linkedinUrl: "javascript:alert(1)",
              photoUrl: "http://images.example.test/zed.jpg",
            },
          },
        ],
      },
    ]);
    const result = await port.loadAutonomousSourcingReviewQueue(
      actor,
      ids.role,
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.queue.cards[0]?.person.linkedinUrl).toBeNull();
    expect(result.queue.cards[0]?.person.photoUrl).toBeNull();
  });

  it("reads an empty queue", async () => {
    const { port } = repository([
      {
        cardsJson: [],
        decidedJson: [],
        outcome: "loaded",
        summaryJson: { ...summary, strongCount: 0, waitingCount: 0 },
      },
    ]);
    expect(
      await port.loadAutonomousSourcingReviewQueue(actor, ids.role),
    ).toMatchObject({ outcome: "loaded", queue: { cards: [], decided: [] } });
  });

  it.each(["actor_forbidden", "role_not_found"] as const)(
    "returns %s with nothing else",
    async (outcome) => {
      const { port } = repository([
        { cardsJson: null, decidedJson: null, outcome, summaryJson: null },
      ]);
      expect(
        await port.loadAutonomousSourcingReviewQueue(actor, ids.role),
      ).toEqual({ outcome });
    },
  );

  it("normalizes identifiers and refuses a bad one before any query", async () => {
    const { execute, port } = repository([loaded]);
    await port.loadAutonomousSourcingReviewQueue(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      ids.role.toUpperCase(),
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      false,
    ]);
    execute.mockClear();
    await expect(
      port.loadAutonomousSourcingReviewQueue(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingReviewQueue(
        { ...actor, actorMemberId: "nope" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [{ ...loaded, outcome: "reviewing" }]],
    ["no row", []],
    ["two rows", [loaded, loaded]],
    ["an extra key", [{ ...loaded, extra: 1 }]],
    [
      "a refusal that carries a card list",
      [{ ...loaded, outcome: "role_not_found" }],
    ],
    [
      "an extra key on a card",
      [{ ...loaded, cardsJson: [{ ...card, note: "private" }] }],
    ],
    [
      "an extra key on a person",
      [
        {
          ...loaded,
          cardsJson: [{ ...card, person: { ...card.person, age: 41 } }],
        },
      ],
    ],
    [
      "a verdict outside the closed set",
      [{ ...loaded, cardsJson: [{ ...card, verdict: "great" }] }],
    ],
    [
      "a card from the version-3 door, with no seniority",
      [
        {
          ...loaded,
          cardsJson: [
            Object.fromEntries(
              Object.entries(card).filter(([key]) => key !== "seniority"),
            ),
          ],
        },
      ],
    ],
    [
      "an extra key on the seniority",
      [
        {
          ...loaded,
          cardsJson: [{ ...card, seniority: { ...card.seniority, years: 12 } }],
        },
      ],
    ],
    [
      "a level off the ladder",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, seniority: { band, fit: "above", level: "staff" } },
          ],
        },
      ],
    ],
    [
      "a fit outside the closed set",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, seniority: { band, fit: "near", level: null } },
          ],
        },
      ],
    ],
    [
      "a level with no fit to place it",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, seniority: { band, fit: null, level: "senior" } },
          ],
        },
      ],
    ],
    [
      "a level with an unknown fit",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, seniority: { band, fit: "unknown", level: "senior" } },
          ],
        },
      ],
    ],
    [
      "a fit against a band that is not there",
      [
        {
          ...loaded,
          cardsJson: [
            {
              ...card,
              seniority: { band: null, fit: "within", level: null },
            },
          ],
        },
      ],
    ],
    [
      "a band with no fit",
      [
        {
          ...loaded,
          cardsJson: [{ ...card, seniority: { band, fit: null, level: null } }],
        },
      ],
    ],
    [
      "a malformed band",
      [
        {
          ...loaded,
          cardsJson: [
            {
              ...card,
              seniority: {
                band: { ...band, yearsMin: 60 },
                fit: "within",
                level: null,
              },
            },
          ],
        },
      ],
    ],
    [
      "a card outside the band that is not a no",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, seniority: { band, fit: "above", level: "lead" } },
          ],
        },
      ],
    ],
    [
      "a reading outside the closed set",
      [
        {
          ...loaded,
          cardsJson: [
            {
              ...card,
              mustHaves: [{ ...card.mustHaves[0], reading: "maybe" }],
            },
          ],
        },
      ],
    ],
    [
      "a met reading with no evidence",
      [
        {
          ...loaded,
          cardsJson: [
            {
              ...card,
              mustHaves: [{ ...card.mustHaves[0], evidence: null }],
            },
          ],
        },
      ],
    ],
    [
      "a must-have named twice",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, mustHaves: [card.mustHaves[0], card.mustHaves[0]] },
          ],
        },
      ],
    ],
    [
      "a source group outside the closed set",
      [
        {
          ...loaded,
          cardsJson: [
            { ...card, company: { ...card.company, sourceGroup: "guess" } },
          ],
        },
      ],
    ],
    [
      "a card named twice",
      [
        {
          ...loaded,
          cardsJson: [card, card],
          summaryJson: { ...summary, waitingCount: 2, strongCount: 2 },
        },
      ],
    ],
    [
      "fewer cards than wait",
      [
        {
          ...loaded,
          summaryJson: { ...summary, waitingCount: 3, strongCount: 3 },
        },
      ],
    ],
    [
      "a row in the shape of the first queue read",
      [
        {
          ...loaded,
          cardsJson: [{ ...card, rejectSample: undefined }],
          decidedJson: [{ ...decidedRejection, rejectSample: undefined }],
          summaryJson: { ...summary, rejectSampleCount: undefined },
        },
      ],
    ],
    [
      "a summary without the drawn count",
      [
        {
          ...loaded,
          summaryJson: {
            inPipelineCount: 1,
            maybeCount: 0,
            strongCount: 1,
            suppressedCount: 2,
            truncated: false,
            waitingCount: 1,
          },
        },
      ],
    ],
    [
      "a card that is drawn with a verdict other than no",
      [{ ...loaded, cardsJson: [{ ...card, rejectSample: true }] }],
    ],
    [
      "a no card that is not drawn",
      [
        {
          ...loaded,
          cardsJson: [{ ...card, verdict: "no" }],
        },
      ],
    ],
    [
      "a drawn card before a strong one",
      [
        {
          ...loaded,
          cardsJson: [drawnCard, { ...card, resultId: ids.result }],
          summaryJson: { ...summary, rejectSampleCount: 1, waitingCount: 2 },
        },
      ],
    ],
    [
      "a drawn count that does not make up the waiting cards",
      [
        {
          ...loaded,
          cardsJson: [card, drawnCard],
          summaryJson: { ...summary, rejectSampleCount: 0, waitingCount: 2 },
        },
      ],
    ],
    [
      "a drawn count above the waiting cards",
      [{ ...loaded, summaryJson: { ...summary, rejectSampleCount: 1 } }],
    ],
    [
      "a decision with a drawn flag that is not a boolean",
      [
        {
          ...loaded,
          decidedJson: [{ ...decidedRejection, rejectSample: "yes" }],
        },
      ],
    ],
    [
      "more strong and maybe than wait",
      [
        {
          ...loaded,
          summaryJson: {
            ...summary,
            maybeCount: 1,
            strongCount: 1,
            waitingCount: 1,
          },
        },
      ],
    ],
    [
      "a truncated flag that disagrees with the count",
      [{ ...loaded, summaryJson: { ...summary, truncated: true } }],
    ],
    [
      "a negative count",
      [{ ...loaded, summaryJson: { ...summary, suppressedCount: -1 } }],
    ],
    [
      "an approval with no candidacy",
      [
        {
          ...loaded,
          decidedJson: [
            { ...decidedRejection, decision: "approved", canApprove: false },
          ],
        },
      ],
    ],
    [
      "a rejection that opened a candidacy",
      [
        {
          ...loaded,
          decidedJson: [{ ...decidedRejection, candidacyId: ids.candidacy }],
        },
      ],
    ],
    [
      "a pick outside the closed list",
      [
        {
          ...loaded,
          decidedJson: [{ ...decidedRejection, quickPicks: ["too_old"] }],
        },
      ],
    ],
    [
      "a result decided twice",
      [
        {
          ...loaded,
          decidedJson: [
            decidedRejection,
            { ...decidedRejection, decisionId: ids.candidacy },
          ],
        },
      ],
    ],
    [
      "an approval that can be approved",
      [
        {
          ...loaded,
          decidedJson: [
            {
              ...decidedRejection,
              canApprove: true,
              candidacyId: ids.candidacy,
              decision: "approved",
            },
          ],
        },
      ],
    ],
  ])("throws on %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.loadAutonomousSourcingReviewQueue(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing result profile read", () => {
  it("decodes the saved profile and says which schema it was", async () => {
    const { execute, port } = repository([
      {
        outcome: "loaded",
        profileJson: { currentEmployment: [], fullName: "Ada Lovelace" },
        profileSchemaVersion: 2,
      },
    ]);
    const result = await port.loadAutonomousSourcingResultProfile(
      actor,
      ids.role,
      ids.result,
    );
    expect(result).toMatchObject({
      outcome: "loaded",
      profile: { fullName: "Ada Lovelace" },
      profileSchemaVersion: 2,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.result,
    ]);
  });

  it("flags a profile saved by a build this one cannot read", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        profileJson: { currentEmployment: [], fullName: "Ada Lovelace" },
        profileSchemaVersion: 99,
      },
    ]);
    expect(
      await port.loadAutonomousSourcingResultProfile(
        actor,
        ids.role,
        ids.result,
      ),
    ).toEqual({ outcome: "unsupported_profile" });
  });

  it.each([
    "actor_forbidden",
    "not_found",
    "suppressed",
    "profile_redacted",
  ] as const)("returns %s with no profile", async (outcome) => {
    const { port } = repository([
      { outcome, profileJson: null, profileSchemaVersion: null },
    ]);
    expect(
      await port.loadAutonomousSourcingResultProfile(
        actor,
        ids.role,
        ids.result,
      ),
    ).toEqual({ outcome });
  });

  it("refuses a bad identifier before any query and an unknown outcome after one", async () => {
    const { execute, port } = repository([
      { outcome: "hidden", profileJson: null, profileSchemaVersion: null },
    ]);
    await expect(
      port.loadAutonomousSourcingResultProfile(actor, ids.role, "nope"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
    await expect(
      port.loadAutonomousSourcingResultProfile(actor, ids.role, ids.result),
    ).rejects.toThrow("database unavailable");
  });

  it("throws on a refusal that carries a profile", async () => {
    const { port } = repository([
      { outcome: "suppressed", profileJson: {}, profileSchemaVersion: 2 },
    ]);
    await expect(
      port.loadAutonomousSourcingResultProfile(actor, ids.role, ids.result),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing result shown", () => {
  it.each(["recorded", "already_recorded"] as const)(
    "reads %s with its time",
    async (outcome) => {
      const { execute, port } = repository([
        { outcome, shownAt: new Date("2026-11-20T06:00:00Z") },
      ]);
      expect(
        await port.recordAutonomousSourcingResultShown(
          actor,
          ids.role,
          ids.result,
        ),
      ).toEqual({ outcome, shownAt: new Date("2026-11-20T06:00:00Z") });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.member,
        ids.user,
        ids.role,
        ids.result,
      ]);
    },
  );

  it.each(["actor_forbidden", "not_found", "not_reviewable"] as const)(
    "reads %s with no time",
    async (outcome) => {
      const { port } = repository([{ outcome, shownAt: null }]);
      expect(
        await port.recordAutonomousSourcingResultShown(
          actor,
          ids.role,
          ids.result,
        ),
      ).toEqual({ outcome });
    },
  );

  it("throws on an unknown outcome, a time on a refusal and a bad identifier", async () => {
    const unknown = repository([{ outcome: "seen", shownAt: null }]);
    await expect(
      unknown.port.recordAutonomousSourcingResultShown(
        actor,
        ids.role,
        ids.result,
      ),
    ).rejects.toThrow("database unavailable");
    const timed = repository([{ outcome: "not_found", shownAt: new Date() }]);
    await expect(
      timed.port.recordAutonomousSourcingResultShown(
        actor,
        ids.role,
        ids.result,
      ),
    ).rejects.toThrow("database unavailable");
    const bad = repository([]);
    await expect(
      bad.port.recordAutonomousSourcingResultShown(actor, "nope", ids.result),
    ).rejects.toThrow("database unavailable");
    expect(bad.execute).not.toHaveBeenCalled();
  });
});

const approve: ApproveAutonomousSourcingResultCommand = {
  ...actor,
  correlationId: ids.correlation,
  dwellMs: 4_200,
  expectedDecisionId: ids.decision,
  idempotencyKey: ids.key,
  note: "Great trajectory",
  quickPicks: ["great_fit", "strong_company"],
  resultId: ids.result,
  roleId: ids.role,
};
const reject: RejectAutonomousSourcingResultCommand = {
  ...actor,
  correlationId: ids.correlation,
  dwellMs: null,
  idempotencyKey: ids.key,
  note: null,
  quickPicks: ["wrong_level"],
  resultId: ids.result,
  roleId: ids.role,
};

describe("autonomous sourcing approve", () => {
  it("passes every argument in order and reads the decision and candidacy", async () => {
    const { execute, port } = repository([
      {
        candidacyId: ids.candidacy,
        decisionId: ids.decision,
        outcome: "approved",
        wasReplayed: false,
      },
    ]);
    expect(await port.approveAutonomousSourcingResult(approve)).toEqual({
      candidacyId: ids.candidacy,
      decisionId: ids.decision,
      outcome: "approved",
      wasReplayed: false,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.result,
      ids.decision,
      ["great_fit", "strong_company"],
      "Great trajectory",
      4_200,
      ids.key,
      ids.correlation,
    ]);
  });

  it("passes no expected decision, no note and no dwell time as null", async () => {
    const { execute, port } = repository([
      {
        candidacyId: ids.candidacy,
        decisionId: ids.decision,
        outcome: "approved",
        wasReplayed: false,
      },
    ]);
    await port.approveAutonomousSourcingResult({
      ...approve,
      dwellMs: null,
      expectedDecisionId: null,
      note: null,
      quickPicks: [],
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.result,
      null,
      [],
      null,
      null,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay", async () => {
    const { port } = repository([
      {
        candidacyId: ids.candidacy,
        decisionId: ids.decision,
        outcome: "replayed",
        wasReplayed: true,
      },
    ]);
    expect(await port.approveAutonomousSourcingResult(approve)).toEqual({
      candidacyId: ids.candidacy,
      decisionId: ids.decision,
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "idempotency_conflict",
    "not_found",
    "role_inactive",
    "note_too_long",
    "reason_invalid",
    "reason_required",
    "state_conflict",
    "already_approved",
    "not_reviewable",
    "suppressed",
    "already_in_pipeline",
  ] as const)("reads %s as a refusal that wrote nothing", async (outcome) => {
    const { port } = repository([
      { candidacyId: null, decisionId: null, outcome, wasReplayed: false },
    ]);
    expect(await port.approveAutonomousSourcingResult(approve)).toEqual({
      candidacyId: null,
      decisionId: null,
      outcome,
      wasReplayed: false,
    });
  });

  it.each([
    ["an unknown outcome", { outcome: "queued", wasReplayed: false }],
    [
      "an approval with no candidacy",
      {
        candidacyId: null,
        decisionId: ids.decision,
        outcome: "approved",
        wasReplayed: false,
      },
    ],
    [
      "an approval marked replayed",
      {
        candidacyId: ids.candidacy,
        decisionId: ids.decision,
        outcome: "approved",
        wasReplayed: true,
      },
    ],
    [
      "a replay not marked replayed",
      {
        candidacyId: ids.candidacy,
        decisionId: ids.decision,
        outcome: "replayed",
        wasReplayed: false,
      },
    ],
    [
      "a refusal that names a candidacy",
      {
        candidacyId: ids.candidacy,
        decisionId: null,
        outcome: "suppressed",
        wasReplayed: false,
      },
    ],
    [
      "a refusal that names a decision",
      {
        candidacyId: null,
        decisionId: ids.decision,
        outcome: "suppressed",
        wasReplayed: false,
      },
    ],
    [
      "a refusal marked replayed",
      {
        candidacyId: null,
        decisionId: null,
        outcome: "suppressed",
        wasReplayed: true,
      },
    ],
  ])("throws on %s", async (_name, row) => {
    const { port } = repository([
      { candidacyId: null, decisionId: null, ...row },
    ]);
    await expect(port.approveAutonomousSourcingResult(approve)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([]);
    for (const bad of [
      { ...approve, roleId: "nope" },
      { ...approve, resultId: "nope" },
      { ...approve, expectedDecisionId: "nope" },
      { ...approve, idempotencyKey: "nope" },
      { ...approve, correlationId: "nope" },
      { ...approve, actorMemberId: "nope" },
      { ...approve, dwellMs: -1 },
      { ...approve, dwellMs: 3_600_001 },
      { ...approve, dwellMs: 1.5 },
      { ...approve, note: 5 as unknown as string },
      { ...approve, quickPicks: "great_fit" as unknown as string[] },
      { ...approve, quickPicks: [1] as unknown as string[] },
    ]) {
      await expect(
        port.approveAutonomousSourcingResult(
          bad as unknown as ApproveAutonomousSourcingResultCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts a dwell time at both bounds", async () => {
    const { execute, port } = repository([
      {
        candidacyId: null,
        decisionId: null,
        outcome: "not_found",
        wasReplayed: false,
      },
    ]);
    await port.approveAutonomousSourcingResult({ ...approve, dwellMs: 0 });
    await port.approveAutonomousSourcingResult({
      ...approve,
      dwellMs: 3_600_000,
    });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe("autonomous sourcing reject", () => {
  it("passes every argument in order and reads the decision", async () => {
    const { execute, port } = repository([
      { decisionId: ids.decision, outcome: "rejected", wasReplayed: false },
    ]);
    expect(await port.rejectAutonomousSourcingResult(reject)).toEqual({
      decisionId: ids.decision,
      outcome: "rejected",
      wasReplayed: false,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.result,
      ["wrong_level"],
      null,
      null,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay", async () => {
    const { port } = repository([
      { decisionId: ids.decision, outcome: "replayed", wasReplayed: true },
    ]);
    expect(await port.rejectAutonomousSourcingResult(reject)).toEqual({
      decisionId: ids.decision,
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "idempotency_conflict",
    "not_found",
    "role_inactive",
    "note_too_long",
    "reason_invalid",
    "reason_required",
    "already_decided",
    "not_reviewable",
  ] as const)("reads %s as a refusal that wrote nothing", async (outcome) => {
    const { port } = repository([
      { decisionId: null, outcome, wasReplayed: false },
    ]);
    expect(await port.rejectAutonomousSourcingResult(reject)).toEqual({
      decisionId: null,
      outcome,
      wasReplayed: false,
    });
  });

  it.each([
    [
      "an unknown outcome",
      { decisionId: null, outcome: "approved", wasReplayed: false },
    ],
    [
      "a rejection with no decision",
      { decisionId: null, outcome: "rejected", wasReplayed: false },
    ],
    [
      "a refusal that names a decision",
      {
        decisionId: ids.decision,
        outcome: "already_decided",
        wasReplayed: false,
      },
    ],
    [
      "a rejection marked replayed",
      { decisionId: ids.decision, outcome: "rejected", wasReplayed: true },
    ],
  ])("throws on %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(port.rejectAutonomousSourcingResult(reject)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([]);
    for (const bad of [
      { ...reject, roleId: "nope" },
      { ...reject, idempotencyKey: "nope" },
      { ...reject, dwellMs: 3_600_001 },
      { ...reject, quickPicks: null as unknown as string[] },
    ]) {
      await expect(
        port.rejectAutonomousSourcingResult(
          bad as unknown as RejectAutonomousSourcingResultCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing review runtime authority", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the five doors unavailable to workers, readiness handles and closed handles", async () => {
    const url =
      "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingReviewQueue(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadAutonomousSourcingResultProfile(
          actor,
          ids.role,
          ids.result,
        ),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.recordAutonomousSourcingResultShown(
          actor,
          ids.role,
          ids.result,
        ),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.approveAutonomousSourcingResult(approve),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.rejectAutonomousSourcingResult(reject),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingReviewQueue(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.approveAutonomousSourcingResult(approve),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.rejectAutonomousSourcingResult(reject),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
