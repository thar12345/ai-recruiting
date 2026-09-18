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
  it("accepts the Sourcing workspace revision under the Triage floors", () => {
    // Confirming an enrollment control read-back observed in the dispatch
    // millisecond rewrites one function body: no table, signature or grant
    // moves, so it raises the head and neither minimum.
    expect(MAX_SCHEMA_REVISION).toBe("20260918140000");
    // The web app now calls `private.load_sourcing_workspace` and
    // `private.save_sourcing_strategy_edit`, but the revision that installs
    // them sits below the Triage hardening the web already requires, so the
    // web floor stays where the thread document reader put it.
    expect(WEB_MIN_SCHEMA_REVISION).toBe("20260918120000");
    // The claim answers a sixth refusal code, `thread_closed`, which an earlier
    // worker's exact reader rejects; no worker calls a Sourcing function yet.
    expect(WORKER_MIN_SCHEMA_REVISION).toBe("20260918120000");
    // Only the web and worker minimums carry these raises, so the stored
    // compatibility floor does not move past the Strategy and Sourcing removal:
    // an older runtime still reads the newer database.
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
