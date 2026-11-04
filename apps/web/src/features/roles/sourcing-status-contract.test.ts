import { describe, expect, it } from "vitest";

import {
  sourcingStatusCountsSignature,
  sourcingStatusLive,
  sourcingStatusLiveSignature,
  sourcingStatusResponseSchema,
  sourcingStatusTransitionSignature,
  type SourcingStatusResponse,
} from "./sourcing-status-contract";

const ids = {
  active: "11111111-1111-4111-8111-111111111111",
  job: "22222222-2222-4222-8222-222222222222",
  run: "33333333-3333-4333-8333-333333333333",
  turn: "44444444-4444-4444-8444-444444444444",
  version: "55555555-5555-4555-8555-555555555555",
};

const idle: SourcingStatusResponse = {
  activeImport: null,
  activeRun: null,
  otherThreadTurnActive: false,
  run: null,
  threadRun: null,
  viewedThreadCurrentVersionId: null,
  viewedThreadRun: null,
  viewedTurn: null,
};
const busy: SourcingStatusResponse = {
  activeImport: {
    id: ids.job,
    rowCount: 12,
    runId: ids.run,
    settledRowCount: 4,
    status: "running",
  },
  activeRun: { id: ids.active, source: "exa_search", status: "running" },
  otherThreadTurnActive: true,
  run: {
    completedAt: "2026-10-14T11:00:00.000Z",
    evaluationJobId: ids.job,
    id: ids.run,
    pendingJudgementCount: 3,
    persistedRescoreBatches: 1,
    scoring: {
      eligibleCount: 10,
      hiddenCount: 2,
      matchCount: 5,
      nearMissCount: 3,
      scoredCount: 7,
    },
    status: "evaluating",
  },
  threadRun: {
    id: ids.active,
    matchCount: 7,
    nearMissCount: 3,
    notRecheckedCount: null,
    pendingJudgementCount: 0,
    persistedPages: 2,
    poolTotalCount: 900,
    recheckedCount: null,
    scannedCount: 40,
    status: "running",
  },
  viewedThreadCurrentVersionId: ids.version,
  viewedThreadRun: {
    cardCount: 8,
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 97_000,
    id: ids.active,
    source: "exa_search",
    status: "running",
  },
  viewedTurn: {
    id: ids.turn,
    progressDetail: "ramp",
    progressLabel: "looking_up",
    status: "processing",
    updatedAt: "2026-10-14T12:00:00.000Z",
  },
};

describe("sourcing status response schema", () => {
  it("accepts an idle and a busy status", () => {
    expect(sourcingStatusResponseSchema.parse(idle)).toEqual(idle);
    expect(sourcingStatusResponseSchema.parse(busy)).toEqual(busy);
  });

  it.each([
    ["an extra key", { ...idle, personName: "Pat" }],
    ["a missing key", { ...idle, run: undefined }],
    [
      "a bad identifier",
      {
        ...idle,
        activeRun: { id: "x", source: "exa_search", status: "running" },
      },
    ],
    [
      "a status that is not a Role's turn status",
      {
        ...busy,
        viewedTurn: { ...busy.viewedTurn, status: "succeeded" },
      },
    ],
    [
      "a negative count",
      { ...busy, run: { ...busy.run, pendingJudgementCount: -1 } },
    ],
    [
      "a timestamp that is not a date",
      { ...busy, viewedTurn: { ...busy.viewedTurn, updatedAt: "soon" } },
    ],
    [
      "a run source outside the search set",
      {
        ...busy,
        viewedThreadRun: {
          ...busy.viewedThreadRun,
          source: "linkedin_url_import",
        },
      },
    ],
    [
      "a negative cost",
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun, costMicroUsd: -1 },
      },
    ],
    [
      "an extra key inside the viewed chat's run",
      { ...busy, viewedThreadRun: { ...busy.viewedThreadRun, cardNames: [] } },
    ],
    [
      "a negative card count",
      { ...busy, viewedThreadRun: { ...busy.viewedThreadRun, cardCount: -1 } },
    ],
    ["a missing viewed chat run", { ...idle, viewedThreadRun: undefined }],
    [
      "an extra key inside a search",
      { ...busy, threadRun: { ...busy.threadRun, candidateNames: [] } },
    ],
    [
      "a negative search count",
      { ...busy, threadRun: { ...busy.threadRun, scannedCount: -1 } },
    ],
    [
      "an extra key inside scoring",
      {
        ...busy,
        run: { ...busy.run, scoring: { ...busy.run!.scoring, names: [] } },
      },
    ],
    [
      "an extra key inside an import",
      { ...busy, activeImport: { ...busy.activeImport, rows: [] } },
    ],
    [
      "a negative settled count in an import",
      { ...busy, activeImport: { ...busy.activeImport, settledRowCount: -1 } },
    ],
    [
      "an import with a bad identifier",
      { ...busy, activeImport: { ...busy.activeImport, id: "x" } },
    ],
    ["a missing import key", { ...idle, activeImport: undefined }],
    [
      "an extra key inside a run",
      { ...busy, run: { ...busy.run, candidateNames: [] } },
    ],
  ])("refuses %s", (_name, value) => {
    expect(sourcingStatusResponseSchema.safeParse(value).success).toBe(false);
  });
});

/** Every field of the status, as the group of signatures that names it. */
const transitionVariants: [string, SourcingStatusResponse][] = [
  ["no import", { ...busy, activeImport: null }],
  [
    "an import's status",
    { ...busy, activeImport: { ...busy.activeImport!, status: "evaluating" } },
  ],
  [
    "an import's id",
    { ...busy, activeImport: { ...busy.activeImport!, id: ids.active } },
  ],
  [
    "an import's run",
    { ...busy, activeImport: { ...busy.activeImport!, runId: ids.active } },
  ],
  ["no active run", { ...busy, activeRun: null }],
  [
    "the active run's status",
    {
      ...busy,
      activeRun: { id: ids.active, source: "exa_search", status: "evaluating" },
    },
  ],
  [
    "the active run's provider",
    {
      ...busy,
      activeRun: { id: ids.active, source: "crust_search", status: "running" },
    },
  ],
  ["no viewed run", { ...busy, viewedThreadRun: null }],
  [
    "the viewed run's status",
    {
      ...busy,
      viewedThreadRun: { ...busy.viewedThreadRun!, status: "completed" },
    },
  ],
  [
    "the viewed run's provider",
    {
      ...busy,
      viewedThreadRun: { ...busy.viewedThreadRun!, source: "crust_search" },
    },
  ],
  [
    "cards becoming unavailable",
    { ...busy, viewedThreadRun: { ...busy.viewedThreadRun!, cardCount: null } },
  ],
  [
    "the viewed run's id",
    { ...busy, viewedThreadRun: { ...busy.viewedThreadRun!, id: ids.run } },
  ],
  ["the other chat finishing", { ...busy, otherThreadTurnActive: false }],
  ["a new version", { ...busy, viewedThreadCurrentVersionId: null }],
  ["no viewed turn", { ...busy, viewedTurn: null }],
  [
    "the viewed turn's status",
    { ...busy, viewedTurn: { ...busy.viewedTurn!, status: "pending" } },
  ],
  ["a new turn", { ...busy, viewedTurn: { ...busy.viewedTurn!, id: ids.run } }],
  ["no run", { ...busy, run: null }],
  ["the run's status", { ...busy, run: { ...busy.run!, status: "completed" } }],
  ["the run finishing", { ...busy, run: { ...busy.run!, completedAt: null } }],
  [
    "the run's scoring job",
    { ...busy, run: { ...busy.run!, evaluationJobId: null } },
  ],
  [
    "the run's last pending judgement settling",
    { ...busy, run: { ...busy.run!, pendingJudgementCount: 0 } },
  ],
  [
    "the run's scoring ending",
    { ...busy, run: { ...busy.run!, scoring: null } },
  ],
  ["no search progress", { ...busy, threadRun: null }],
  [
    "the search progress' status",
    { ...busy, threadRun: { ...busy.threadRun!, status: "evaluating" } },
  ],
];
const countsVariants: [string, SourcingStatusResponse][] = [
  [
    "an import's settled rows",
    { ...busy, activeImport: { ...busy.activeImport!, settledRowCount: 5 } },
  ],
  [
    "an import's rows",
    { ...busy, activeImport: { ...busy.activeImport!, rowCount: 13 } },
  ],
  [
    "the run's pending judgements",
    { ...busy, run: { ...busy.run!, pendingJudgementCount: 2 } },
  ],
  [
    "the run's rescore batches",
    { ...busy, run: { ...busy.run!, persistedRescoreBatches: 2 } },
  ],
  [
    "the number of cards",
    { ...busy, viewedThreadRun: { ...busy.viewedThreadRun!, cardCount: 9 } },
  ],
  [
    "the profiles scored",
    {
      ...busy,
      run: { ...busy.run!, scoring: { ...busy.run!.scoring!, scoredCount: 8 } },
    },
  ],
  [
    "the profiles hidden",
    {
      ...busy,
      run: {
        ...busy.run!,
        scoring: { ...busy.run!.scoring!, hiddenCount: 3 },
      },
    },
  ],
  [
    "the profiles scanned",
    { ...busy, threadRun: { ...busy.threadRun!, scannedCount: 41 } },
  ],
  [
    "the matches found",
    { ...busy, threadRun: { ...busy.threadRun!, matchCount: 8 } },
  ],
  [
    "the near misses found",
    { ...busy, threadRun: { ...busy.threadRun!, nearMissCount: 4 } },
  ],
  [
    "the pool size",
    { ...busy, threadRun: { ...busy.threadRun!, poolTotalCount: 901 } },
  ],
  [
    "the pages stored",
    { ...busy, threadRun: { ...busy.threadRun!, persistedPages: 3 } },
  ],
  [
    "the profiles rechecked",
    { ...busy, threadRun: { ...busy.threadRun!, recheckedCount: 1 } },
  ],
  [
    "the profiles not rechecked",
    { ...busy, threadRun: { ...busy.threadRun!, notRecheckedCount: 1 } },
  ],
  [
    "the pending judgements",
    { ...busy, threadRun: { ...busy.threadRun!, pendingJudgementCount: 1 } },
  ],
];
const liveVariants: [string, SourcingStatusResponse][] = [
  [
    "the spend",
    {
      ...busy,
      viewedThreadRun: { ...busy.viewedThreadRun!, costMicroUsd: 98_000 },
    },
  ],
  [
    "the cap",
    {
      ...busy,
      viewedThreadRun: { ...busy.viewedThreadRun!, costCapMicroUsd: null },
    },
  ],
  [
    "the progress label",
    { ...busy, viewedTurn: { ...busy.viewedTurn!, progressLabel: "queued" } },
  ],
  [
    "the progress detail",
    { ...busy, viewedTurn: { ...busy.viewedTurn!, progressDetail: "brex" } },
  ],
  [
    "the turn's update time",
    {
      ...busy,
      viewedTurn: {
        ...busy.viewedTurn!,
        updatedAt: "2026-10-14T12:00:02.000Z",
      },
    },
  ],
];

describe("the status signatures", () => {
  it.each(transitionVariants)("refreshes at once for %s", (_name, variant) => {
    expect(sourcingStatusTransitionSignature(variant)).not.toBe(
      sourcingStatusTransitionSignature(busy),
    );
  });

  it.each(countsVariants)("moves only the counts for %s", (_name, variant) => {
    expect(sourcingStatusCountsSignature(variant)).not.toBe(
      sourcingStatusCountsSignature(busy),
    );
    expect(sourcingStatusTransitionSignature(variant)).toBe(
      sourcingStatusTransitionSignature(busy),
    );
    expect(sourcingStatusLiveSignature(variant)).toBe(
      sourcingStatusLiveSignature(busy),
    );
  });

  it.each(liveVariants)(
    "moves only the live figures for %s",
    (_name, variant) => {
      expect(sourcingStatusLiveSignature(variant)).not.toBe(
        sourcingStatusLiveSignature(busy),
      );
      expect(sourcingStatusTransitionSignature(variant)).toBe(
        sourcingStatusTransitionSignature(busy),
      );
      expect(sourcingStatusCountsSignature(variant)).toBe(
        sourcingStatusCountsSignature(busy),
      );
    },
  );

  it("is equal for equal statuses", () => {
    const copy = structuredClone(busy);
    expect(sourcingStatusTransitionSignature(copy)).toBe(
      sourcingStatusTransitionSignature(busy),
    );
    expect(sourcingStatusCountsSignature(copy)).toBe(
      sourcingStatusCountsSignature(busy),
    );
    expect(sourcingStatusLiveSignature(copy)).toBe(
      sourcingStatusLiveSignature(busy),
    );
  });

  it("treats the last pending judgement settling as a transition and each batch before it as a count", () => {
    const batch = {
      ...busy,
      run: { ...busy.run!, pendingJudgementCount: 2 },
    };
    expect(sourcingStatusTransitionSignature(batch)).toBe(
      sourcingStatusTransitionSignature(busy),
    );
    expect(sourcingStatusCountsSignature(batch)).not.toBe(
      sourcingStatusCountsSignature(busy),
    );
    const last = { ...busy, run: { ...busy.run!, pendingJudgementCount: 0 } };
    expect(sourcingStatusTransitionSignature(last)).not.toBe(
      sourcingStatusTransitionSignature(busy),
    );
  });

  it("treats cards becoming available as a transition and their number as a count", () => {
    const banding = {
      ...busy,
      viewedThreadRun: { ...busy.viewedThreadRun!, cardCount: null },
    };
    expect(sourcingStatusTransitionSignature(banding)).not.toBe(
      sourcingStatusTransitionSignature(busy),
    );
    expect(sourcingStatusCountsSignature(banding)).not.toBe(
      sourcingStatusCountsSignature(busy),
    );
  });

  it("places every leaf of the status in at least one group", () => {
    const signatures = (status: SourcingStatusResponse) =>
      [
        sourcingStatusTransitionSignature(status),
        sourcingStatusCountsSignature(status),
        sourcingStatusLiveSignature(status),
      ].join("|");
    const mutate = (value: unknown): unknown => {
      if (value === null) return 1;
      if (typeof value === "number") return value + 1;
      if (typeof value === "boolean") return !value;
      if (typeof value === "string") return `${value}-changed`;
      return value;
    };
    const walk = (
      node: unknown,
      path: readonly string[],
      found: string[][],
    ) => {
      if (node !== null && typeof node === "object") {
        for (const [key, child] of Object.entries(node)) {
          walk(child, [...path, key], found);
        }
        return;
      }
      found.push([...path]);
    };
    const leaves: string[][] = [];
    walk(busy, [], leaves);
    expect(leaves.length).toBeGreaterThan(30);
    for (const path of leaves) {
      const changed = structuredClone(busy) as unknown as Record<
        string,
        unknown
      >;
      let parent = changed;
      for (const key of path.slice(0, -1)) {
        parent = parent[key] as Record<string, unknown>;
      }
      const last = path[path.length - 1]!;
      parent[last] = mutate(parent[last]);
      expect(
        signatures(changed as unknown as SourcingStatusResponse),
        path.join("."),
      ).not.toBe(signatures(busy));
    }
  });

  it("names every field of the schema", () => {
    const keys = Object.keys(sourcingStatusResponseSchema.shape).sort();
    expect(keys).toEqual([
      "activeImport",
      "activeRun",
      "otherThreadTurnActive",
      "run",
      "threadRun",
      "viewedThreadCurrentVersionId",
      "viewedThreadRun",
      "viewedTurn",
    ]);
  });
});

describe("sourcingStatusLive", () => {
  it("carries the run's spend and the turn's progress, with their ids", () => {
    expect(sourcingStatusLive(busy)).toEqual({
      viewedThreadRun: {
        costCapMicroUsd: busy.viewedThreadRun!.costCapMicroUsd,
        costMicroUsd: busy.viewedThreadRun!.costMicroUsd,
        id: busy.viewedThreadRun!.id,
      },
      viewedTurn: {
        id: busy.viewedTurn!.id,
        progressDetail: busy.viewedTurn!.progressDetail,
        progressLabel: busy.viewedTurn!.progressLabel,
        updatedAt: busy.viewedTurn!.updatedAt,
      },
    });
    expect(sourcingStatusLive(idle)).toEqual({
      viewedThreadRun: null,
      viewedTurn: null,
    });
  });
});
