import { describe, expect, it } from "vitest";

import {
  sourcingStatusResponseSchema,
  sourcingStatusSignature,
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

describe("sourcingStatusSignature", () => {
  it("is equal for equal statuses and differs for each field that changes", () => {
    expect(sourcingStatusSignature(busy)).toBe(
      sourcingStatusSignature(structuredClone(busy)),
    );
    const variants: SourcingStatusResponse[] = [
      { ...busy, activeImport: null },
      {
        ...busy,
        activeImport: { ...busy.activeImport!, status: "evaluating" },
      },
      {
        ...busy,
        activeImport: { ...busy.activeImport!, settledRowCount: 5 },
      },
      { ...busy, activeImport: { ...busy.activeImport!, rowCount: 13 } },
      { ...busy, activeImport: { ...busy.activeImport!, id: ids.active } },
      { ...busy, activeImport: { ...busy.activeImport!, runId: ids.active } },
      { ...busy, activeRun: null },
      {
        ...busy,
        activeRun: {
          id: ids.active,
          source: "exa_search",
          status: "evaluating",
        },
      },
      {
        ...busy,
        activeRun: {
          id: ids.active,
          source: "crust_search",
          status: "running",
        },
      },
      { ...busy, viewedThreadRun: null },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, status: "completed" },
      },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, source: "crust_search" },
      },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, costMicroUsd: 98_000 },
      },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, costCapMicroUsd: null },
      },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, cardCount: 9 },
      },
      {
        ...busy,
        viewedThreadRun: { ...busy.viewedThreadRun!, cardCount: null },
      },
      { ...busy, viewedThreadRun: { ...busy.viewedThreadRun!, id: ids.run } },
      { ...busy, otherThreadTurnActive: false },
      { ...busy, viewedThreadCurrentVersionId: null },
      { ...busy, viewedTurn: null },
      {
        ...busy,
        viewedTurn: { ...busy.viewedTurn!, progressLabel: "queued" },
      },
      {
        ...busy,
        viewedTurn: { ...busy.viewedTurn!, progressDetail: "brex" },
      },
      {
        ...busy,
        viewedTurn: {
          ...busy.viewedTurn!,
          updatedAt: "2026-10-14T12:00:02.000Z",
        },
      },
      { ...busy, run: null },
      { ...busy, run: { ...busy.run!, status: "completed" } },
      { ...busy, run: { ...busy.run!, completedAt: null } },
      { ...busy, run: { ...busy.run!, evaluationJobId: null } },
      { ...busy, run: { ...busy.run!, pendingJudgementCount: 2 } },
      { ...busy, run: { ...busy.run!, persistedRescoreBatches: 2 } },
      { ...busy, run: { ...busy.run!, scoring: null } },
      {
        ...busy,
        run: {
          ...busy.run!,
          scoring: { ...busy.run!.scoring!, scoredCount: 8 },
        },
      },
      {
        ...busy,
        run: {
          ...busy.run!,
          scoring: { ...busy.run!.scoring!, hiddenCount: 3 },
        },
      },
      { ...busy, threadRun: null },
      { ...busy, threadRun: { ...busy.threadRun!, status: "evaluating" } },
      { ...busy, threadRun: { ...busy.threadRun!, scannedCount: 41 } },
      { ...busy, threadRun: { ...busy.threadRun!, matchCount: 8 } },
      { ...busy, threadRun: { ...busy.threadRun!, nearMissCount: 4 } },
      { ...busy, threadRun: { ...busy.threadRun!, poolTotalCount: 901 } },
      { ...busy, threadRun: { ...busy.threadRun!, persistedPages: 3 } },
      { ...busy, threadRun: { ...busy.threadRun!, recheckedCount: 1 } },
      { ...busy, threadRun: { ...busy.threadRun!, notRecheckedCount: 1 } },
      {
        ...busy,
        threadRun: { ...busy.threadRun!, pendingJudgementCount: 1 },
      },
    ];
    const signatures = new Set([
      sourcingStatusSignature(busy),
      ...variants.map(sourcingStatusSignature),
    ]);
    expect(signatures.size).toBe(variants.length + 1);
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
