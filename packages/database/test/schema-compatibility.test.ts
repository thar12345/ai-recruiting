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
  it.each([
    {
      currentRevision: MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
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

  it("requires the corrected Strategy agent grounding for the web runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260904080001",
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({ status: "incompatible" });
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: WEB_MIN_SCHEMA_REVISION,
          minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
        },
        WEB_MIN_SCHEMA_REVISION,
      ),
    ).toEqual({
      currentRevision: WEB_MIN_SCHEMA_REVISION,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it("requires the combined worker database seam for the worker runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260904070001",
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
      currentRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
      minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
    },
    {
      currentRevision: revisionBeyondMaximum,
      minimumRuntimeRevision: revisionBeyondMaximum,
    },
    {
      currentRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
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
