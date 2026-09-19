import { describe, expect, it } from "vitest";

import {
  evaluateSchemaCompatibility,
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
  WEB_MIN_SCHEMA_REVISION,
  WORKER_MIN_SCHEMA_REVISION,
} from "../src/schema-compatibility.js";

/** One revision past what this build knows how to talk to. */
const revisionBeyondMaximum = String(Number(MAX_SCHEMA_REVISION) + 1);

describe("schema compatibility", () => {
  it("requires the revision that executes one bounded sourcing run", () => {
    // F6 adds `request_sourcing_run`, `claim_sourcing_run`,
    // `persist_sourcing_run_chunk`, `complete_sourcing_run`,
    // `fail_sourcing_run`, `dead_letter_sourcing_run` and the recreated
    // `load_sourcing_workspace`/new `load_sourcing_run_results_page`. Both
    // the web app (request + results page) and the worker (the five doors)
    // now depend on this migration, so both floors and the head all raise
    // to it together.
    expect(MAX_SCHEMA_REVISION).toBe("20260918222914");
    expect(WEB_MIN_SCHEMA_REVISION).toBe("20260918222914");
    expect(WORKER_MIN_SCHEMA_REVISION).toBe("20260918222914");
    // This migration does not bump the stored compatibility floor: an older
    // runtime still reads the newer database, unaware of the new doors.
    expect(MINIMUM_RUNTIME_SCHEMA_REVISION).toBe("20260917042941");
  });
  it.each([
    {
      currentRevision: MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MIN_SCHEMA_REVISION,
    },
    {
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: MAX_SCHEMA_REVISION,
    },
  ])("accepts an overlapping database window: $currentRevision", (state) => {
    const result = evaluateSchemaCompatibility(state);

    expect(result).toEqual({ ...state, status: "compatible" });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("requires the protected Candidate-evaluation read for the web runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260907085155",
          minimumRuntimeRevision: MIN_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: WEB_MIN_SCHEMA_REVISION,
          minimumRuntimeRevision: MIN_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({
      currentRevision: WEB_MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MIN_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it("requires current sending day authority and recovery doors for the worker runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260915020000",
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WORKER_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: WORKER_MIN_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WORKER_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({
      currentRevision: WORKER_MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it.each([
    {
      currentRevision: null,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
    },
    {
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: null,
    },
    { currentRevision: "invalid", minimumRuntimeRevision: MIN_SCHEMA_REVISION },
    { currentRevision: MIN_SCHEMA_REVISION, minimumRuntimeRevision: "" },
    {
      currentRevision: "20260827114316",
      minimumRuntimeRevision: "20260827114316",
    },
    {
      currentRevision: "20260827114317",
      minimumRuntimeRevision: "20260827114317",
    },
    {
      currentRevision: revisionBeyondMaximum,
      minimumRuntimeRevision: revisionBeyondMaximum,
    },
    {
      currentRevision: MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MAX_SCHEMA_REVISION,
    },
  ])(
    "rejects an invalid or non-overlapping database window: $currentRevision/$minimumRuntimeRevision",
    (state) => {
      const result = evaluateSchemaCompatibility(state);

      expect(result).toEqual({ status: "incompatible" });
      expect(Object.isFrozen(result)).toBe(true);
    },
  );
});
