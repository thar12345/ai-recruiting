import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/persona-search-plan.vectors.json" with { type: "json" };
import {
  autonomousSourcingSearchTextMaximumLength,
  composeAutonomousSourcingSearchText,
  type AutonomousSourcingSearchTextEmployment,
} from "../src/index.js";

/** `{a*100}` stands for a hundred letters a, so a vector can name a long text. */
function expand(value: string): string {
  return value.replace(/\{(.)\*(\d+)\}/gu, (_, letter: string, times: string) =>
    letter.repeat(Number(times)),
  );
}

describe("composeAutonomousSourcingSearchText", () => {
  it("allows 500 characters, the limit of the Exa adapter", () => {
    expect(autonomousSourcingSearchTextMaximumLength).toBe(500);
  });

  for (const vector of vectors.compiler) {
    it(vector.name, () => {
      const composed = composeAutonomousSourcingSearchText({
        company:
          vector.input.company === null
            ? null
            : {
                domain:
                  vector.input.company.domain === null
                    ? null
                    : expand(vector.input.company.domain),
                name: expand(vector.input.company.name),
              },
        employment: vector.input
          .employment as AutonomousSourcingSearchTextEmployment,
        locations: vector.input.locations.map(expand),
        titles: vector.input.titles.map(expand),
      });
      expect(composed).toEqual(
        vector.expected.outcome === "composed"
          ? { outcome: "composed", text: expand(vector.expected.text ?? "") }
          : { outcome: "refused", reason: vector.expected.reason },
      );
      if (composed.outcome === "composed") {
        expect(composed.text.length).toBeLessThanOrEqual(
          autonomousSourcingSearchTextMaximumLength,
        );
      }
    });
  }

  it("never writes experience, tenure or education, which are not inputs", () => {
    const composed = composeAutonomousSourcingSearchText({
      company: { domain: null, name: "Acme" },
      employment: "current",
      locations: [],
      titles: ["Engineer"],
    });
    expect(composed).toEqual({
      outcome: "composed",
      text: "Engineer currently at Acme",
    });
  });
});
