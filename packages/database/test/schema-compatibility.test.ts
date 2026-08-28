import { describe, expect, it } from "vitest";

import {
  evaluateSchemaCompatibility,
  MAX_SCHEMA_REVISION,
  MIN_SCHEMA_REVISION,
} from "../src/schema-compatibility.js";

describe("schema compatibility", () => {
  it("accepts the complete inclusive compiled range", () => {
    expect(evaluateSchemaCompatibility(MIN_SCHEMA_REVISION)).toEqual({
      revision: MIN_SCHEMA_REVISION,
      status: "compatible",
    });
    expect(evaluateSchemaCompatibility(MAX_SCHEMA_REVISION)).toEqual({
      revision: MAX_SCHEMA_REVISION,
      status: "compatible",
    });
  });

  it.each([null, "20260827114316", "20260827114318", "invalid", ""])(
    "rejects an unavailable or out-of-range revision: %s",
    (revision) => {
      const result = evaluateSchemaCompatibility(revision);
      expect(result).toEqual({ status: "incompatible" });
      expect(Object.isFrozen(result)).toBe(true);
    },
  );
});
