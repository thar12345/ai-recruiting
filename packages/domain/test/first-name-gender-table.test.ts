import { describe, expect, it } from "vitest";

import { firstNameGenderData } from "../src/first-name-gender-data.ts";
import {
  firstNameGenderTitles,
  inferGenderFromFirstName,
} from "../src/first-name-gender.ts";

// These read the committed table. They fail against the empty placeholder
// that ships until the SSA archive is supplied and the table is generated.
describe("the generated first-name table", () => {
  it.each(["Mary", "Jennifer", "Linda", "Elizabeth", "Sarah", "Maria"])(
    "reads %s as female",
    (name) => {
      expect(inferGenderFromFirstName(name)).toBe("female");
    },
  );

  it.each(["James", "John", "Robert", "Michael", "David", "Jose"])(
    "reads %s as male",
    (name) => {
      expect(inferGenderFromFirstName(name)).toBe("male");
    },
  );

  it.each(["Jordan", "Taylor", "Casey", "Riley", "Zzyzx"])(
    "does not decide %s",
    (name) => {
      expect(inferGenderFromFirstName(name)).toBeNull();
    },
  );

  it("lists no title as a given name", () => {
    const listed = new Set([
      ...firstNameGenderData.female.split(" "),
      ...firstNameGenderData.male.split(" "),
    ]);
    for (const title of firstNameGenderTitles) {
      expect(listed.has(title), title).toBe(false);
    }
  });
});
