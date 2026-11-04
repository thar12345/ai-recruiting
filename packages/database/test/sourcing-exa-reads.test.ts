import { describe, expect, it } from "vitest";

import {
  readSourcingLatestRunExaKeys,
  readSourcingStatusExaColumns,
  readSourcingThreadExaKeys,
  readSourcingTurnExaKeys,
  readSourcingVersionExaKeys,
  requireMemberMessageUnlessSystem,
} from "../src/sourcing-exa-reads.js";

const turnEntry = {
  components: [{ kind: "run_status" }],
  costMicroUsd: 0,
  envelopeVersion: 6,
  turnIntent: "system",
};

describe("the version keys", () => {
  it("reads the persona text and query plan", () => {
    expect(
      readSourcingVersionExaKeys({
        promptText: "Senior AEs.",
        queryPlan: { schemaVersion: 1 },
      }),
    ).toEqual({ promptText: "Senior AEs.", queryPlan: { schemaVersion: 1 } });
    expect(
      readSourcingVersionExaKeys({ promptText: null, queryPlan: null }),
    ).toEqual({ promptText: null, queryPlan: null });
  });

  it.each([
    ["prompt text that is not text", { promptText: 4, queryPlan: null }],
    ["a query plan that is an array", { promptText: null, queryPlan: [] }],
  ])("refuses %s", (_label, value) => {
    expect(() => readSourcingVersionExaKeys(value)).toThrow();
  });
});

describe("the turn keys", () => {
  it("reads intent, envelope, components and cost", () => {
    expect(readSourcingTurnExaKeys(turnEntry)).toEqual(turnEntry);
    expect(
      readSourcingTurnExaKeys({
        components: null,
        costMicroUsd: 12,
        envelopeVersion: null,
        turnIntent: null,
      }),
    ).toEqual({
      components: null,
      costMicroUsd: 12,
      envelopeVersion: null,
      turnIntent: null,
    });
  });

  it.each([
    ["an intent outside the set", { ...turnEntry, turnIntent: "shout" }],
    ["a component without a kind", { ...turnEntry, components: [{}] }],
    ["components that are not an array", { ...turnEntry, components: {} }],
    ["a negative cost", { ...turnEntry, costMicroUsd: -1 }],
    ["a fractional envelope version", { ...turnEntry, envelopeVersion: 5.5 }],
  ])("refuses %s", (_label, entry) => {
    expect(() => readSourcingTurnExaKeys(entry)).toThrow();
  });

  it("lets only a system turn carry no Member message", () => {
    expect(() =>
      requireMemberMessageUnlessSystem(null, "system"),
    ).not.toThrow();
    expect(() => requireMemberMessageUnlessSystem("Hi", null)).not.toThrow();
    expect(() => requireMemberMessageUnlessSystem(null, "answer")).toThrow();
    expect(() => requireMemberMessageUnlessSystem(null, null)).toThrow();
  });
});

describe("the latest run keys", () => {
  const run = {
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 97_000,
    provider: "exa_search",
    queryVariantCap: 3,
    source: "exa_search",
  };

  it("reads cost, caps and source", () => {
    expect(readSourcingLatestRunExaKeys(run)).toEqual(run);
  });

  it.each([
    ["a provider that differs from its source", { provider: "crust_search" }],
    [
      "a source outside the search set",
      { provider: "candidate_csv", source: "candidate_csv" },
    ],
    ["a negative cap", { costCapMicroUsd: -5 }],
  ])("refuses %s", (_label, override) => {
    expect(() =>
      readSourcingLatestRunExaKeys({ ...run, ...override }),
    ).toThrow();
  });
});

describe("the thread keys", () => {
  it("reads the newest run source, or null before any search", () => {
    expect(
      readSourcingThreadExaKeys({ newestRunSource: "crust_search" }),
    ).toEqual({ newestRunSource: "crust_search" });
    expect(readSourcingThreadExaKeys({ newestRunSource: null })).toEqual({
      newestRunSource: null,
    });
    expect(() =>
      readSourcingThreadExaKeys({ newestRunSource: "manual" }),
    ).toThrow();
  });
});

describe("the status columns", () => {
  const row = {
    activeRunSource: "exa_search",
    threadRunCostCapMicroUsd: 2_500_000n,
    threadRunCostMicroUsd: 97_000n,
    threadRunId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    threadRunProvider: "exa_search",
    threadRunQueryVariantCap: 3,
    threadRunSource: "exa_search",
  };

  it("reads the appended columns, accepting bigint costs", () => {
    expect(readSourcingStatusExaColumns(row)).toEqual({
      activeRunSource: "exa_search",
      threadRun: {
        costCapMicroUsd: 2_500_000,
        costMicroUsd: 97_000,
        provider: "exa_search",
        queryVariantCap: 3,
        source: "exa_search",
      },
    });
  });

  it("reads a thread with no search run as null", () => {
    expect(
      readSourcingStatusExaColumns({
        activeRunSource: null,
        threadRunCostCapMicroUsd: null,
        threadRunCostMicroUsd: null,
        threadRunId: null,
        threadRunProvider: null,
        threadRunQueryVariantCap: null,
        threadRunSource: null,
      }),
    ).toEqual({ activeRunSource: null, threadRun: null });
  });

  it.each([
    ["a run column without a run", { threadRunId: null }],
    [
      "a provider that differs from the source",
      { threadRunProvider: "crust_search" },
    ],
    ["an unknown active source", { activeRunSource: "linkedin_url_import" }],
    ["a run without its source", { threadRunSource: null }],
  ])("refuses %s", (_label, override) => {
    expect(() =>
      readSourcingStatusExaColumns({ ...row, ...override }),
    ).toThrow();
  });
});
