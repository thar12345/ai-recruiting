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
  it("requires controlled draft-input and classification-publication outcomes for both runtimes", () => {
    // Draft request, claim, and state readers must decode the new outcomes.
    expect(MAX_SCHEMA_REVISION).toBe("20260921150000");
    expect(WEB_MIN_SCHEMA_REVISION).toBe("20260921150000");
    expect(WORKER_MIN_SCHEMA_REVISION).toBe("20260921150000");
    expect(MINIMUM_RUNTIME_SCHEMA_REVISION).toBe("20260921150000");
  });
  it.each([WEB_MIN_SCHEMA_REVISION, WORKER_MIN_SCHEMA_REVISION])(
    "requires draft-input contracts for runtime %s and accepts later additive changes",
    (runtimeMinimum) => {
      for (const currentRevision of [
        "20260920150000",
        "20260921010000",
        "20260921095000",
        "20260921130000",
        "20260921140000",
      ]) {
        expect(
          evaluateSchemaCompatibility(
            { currentRevision, minimumRuntimeRevision: "20260920150000" },
            runtimeMinimum,
          ).status,
        ).toBe("incompatible");
      }
      for (const currentRevision of [runtimeMinimum, MAX_SCHEMA_REVISION]) {
        expect(
          evaluateSchemaCompatibility(
            { currentRevision, minimumRuntimeRevision: runtimeMinimum },
            runtimeMinimum,
          ).status,
        ).toBe(
          currentRevision < runtimeMinimum ? "incompatible" : "compatible",
        );
      }
    },
  );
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

  it("requires shared history admission commands for the worker runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260918150000",
          minimumRuntimeRevision: "20260917042941",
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
