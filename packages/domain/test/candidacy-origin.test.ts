import { describe, expect, it } from "vitest";

import { candidacyOrigins, isCandidacyOrigin } from "../src/index.js";

describe("candidacy origin", () => {
  it("names the two ways a candidacy enters the pipeline, the default first", () => {
    expect(candidacyOrigins).toEqual(["sourcing", "autonomous_sourcing"]);
  });

  it("accepts each origin", () => {
    for (const origin of candidacyOrigins) {
      expect(isCandidacyOrigin(origin)).toBe(true);
    }
  });

  it("refuses any other value", () => {
    for (const value of ["other", "", "Sourcing", null, undefined, 1, {}]) {
      expect(isCandidacyOrigin(value)).toBe(false);
    }
  });
});
