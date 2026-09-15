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
  it("accepts Company logos, sourcing repairs, and cold launch reconciliation", () => {
    expect(MAX_SCHEMA_REVISION).toBe("20260915070000");
    // The web reads the Company primary domain needed for its site logo
    // (PRO-218), after per-stage evidence coverage and released route pools
    // (PRO-211), the released cohort cause (PRO-210), and route allocations
    // and generation refusals (PRO-203).
    expect(WEB_MIN_SCHEMA_REVISION).toBe("20260915070000");
    // The worker can reload an exact ambiguous campaign create for read-only
    // reconciliation after warm-up drift, after it claims Stage-2 work whose
    // attempt reserves the Stage-2 amount (PRO-217) and fails Strategy input
    // with `strategy_input_invalid` (PRO-216), settles a retried lost
    // connection and claims Stage-2 work under its own lease (PRO-211), the
    // scoped cohort-only person-pool count (PRO-210), cohort person pools and
    // refused cycles (PRO-203), scoring failure sub-codes (PRO-204) and
    // employer-facts recovery (PRO-205).
    expect(WORKER_MIN_SCHEMA_REVISION).toBe("20260914020000");
    expect(MINIMUM_RUNTIME_SCHEMA_REVISION).toBe("20260908022000");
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

  it("requires the fenced Candidate-scoring store for the worker runtime", () => {
    expect(
      evaluateSchemaCompatibility(
        {
          currentRevision: "20260907051537",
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
