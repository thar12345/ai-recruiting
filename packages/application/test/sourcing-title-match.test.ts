import { describe, expect, it } from "vitest";

import { titleCloseness } from "../src/sourcing-title-match.ts";

const target = ["Senior Software Engineer"];

describe("titleCloseness", () => {
  it.each([
    "Senior Software Engineer",
    "senior software engineer ",
    "Sr Software Engineer",
    "Sr. Software Engineer",
    "Snr. Software Engineer",
    "Senior Software Engineer Contract",
    "Senior Software Development Engineer",
    "Senior Software Development Engineer, Tech Lead",
    "Senior Software Developer",
    "Software Engineer, Senior",
    "Senior Software Engineering Manager",
  ])("matches %s", (title) => {
    expect(titleCloseness(title, target)).toBe(1);
  });

  it.each([
    "Principal Software Engineer",
    "Staff Software Engineer",
    "Software Engineer III",
    "SDE-III",
    "SDE II",
    "Senior Full Stack Engineer",
    "Senior Platform Engineer",
    "Software Engineer",
  ])("reads %s as near, not a match and not a fail", (title) => {
    const closeness = titleCloseness(title, target);
    expect(closeness).toBeGreaterThanOrEqual(0.5);
    expect(closeness).toBeLessThan(1);
  });

  it.each([
    "Platform Engineer",
    "Account Executive",
    "Senior Account Executive",
    "Senior Product Manager",
    "Data Scientist",
    "Software",
    "",
  ])("fails %s", (title) => {
    expect(titleCloseness(title, target)).toBe(0);
  });

  it("needs the kind of job, the phrase's last word, for a partial match", () => {
    expect(
      titleCloseness("Senior Account Manager", ["Senior Account Executive"]),
    ).toBe(0);
    expect(
      titleCloseness("Account Executive", ["Senior Account Executive"]),
    ).toBeCloseTo(2 / 3);
  });

  it("takes the best of several phrases and never reads an empty phrase as a match", () => {
    expect(
      titleCloseness("Sr Software Engineer", [
        "Account Executive",
        "Senior Software Engineer",
      ]),
    ).toBe(1);
    expect(titleCloseness("Anything", [""])).toBe(0);
    expect(titleCloseness("Anything", [])).toBe(0);
  });
});
