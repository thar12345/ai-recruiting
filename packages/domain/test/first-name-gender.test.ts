import { describe, expect, it } from "vitest";

import {
  createFirstNameGenderInference,
  firstNameGenderTitles,
  inferGenderFromFirstName,
} from "../src/first-name-gender.ts";

const marker = "synthetic";
const infer = createFirstNameGenderInference({
  marker,
  female: `${marker} anne jane marie maria mary sarah zoe jean`,
  male: `${marker} james jose juan pierre robert smith`,
});

describe("createFirstNameGenderInference", () => {
  it.each<[string, "male" | "female" | null]>([
    ["Mary Smith", "female"],
    ["JAMES O'BRIEN", "male"],
    [" maría  garcía", "female"],
    ["José Álvarez", "male"],
    ["Zoë Kravitz", "female"],
    ["Jordan Lee", null],
    ["Dr. Sarah Chen", "female"],
    ["Prof Sarah Chen", "female"],
    ["Dr. Smith", null],
    ["J. Robert Oppenheimer", "male"],
    ["J. Smith", null],
    ["J.R. Smith", null],
    ["Mr. T", null],
    ["Sarah", "female"],
    ["Mary-Jane Watson", "female"],
    ["Jean-Pierre Dupont", null],
    ["Anne‑Marie Roux", "female"],
    ["Mary-Zzyzx Lee", null],
    ["Mary Ann Smith", "female"],
    ["Juan Carlos Pérez", "male"],
    ["Jean Pierre Dupont", "female"],
    ["Smith John", "male"],
    ["Smith, John", null],
    ["Sarah, PhD", null],
    ["Sarah,", "female"],
    ["🌟 Sarah Lee ✨", "female"],
    ["(Sarah) Lee", "female"],
    ["Sarah (she/her) Lee", "female"],
    ["Sarah123 Lee", "female"],
    ["S4rah Lee", null],
    ["Иван Петров", null],
    ["王伟", null],
    ["محمد علي", null],
    ["प्रिया शर्मा", null],
    ["Søren Mary", null],
    ["Łukasz Mary", null],
    ["", null],
    ["   ", null],
    ["x".repeat(301), null],
  ])("reads %j as %s", (name, expected) => {
    expect(infer(name)).toBe(expected);
  });

  it.each([null, undefined, 42, {}, ["Mary"]])(
    "reads the non-string %j as nothing",
    (value) => {
      expect(infer(value as never)).toBeNull();
    },
  );

  it("ignores letter case", () => {
    expect(infer("mary")).toBe("female");
    expect(infer("MARY")).toBe("female");
    expect(infer("mArY")).toBe("female");
  });

  it.each(firstNameGenderTitles)(
    "skips the title %s with and without a period",
    (title) => {
      expect(infer(`${title} Sarah Chen`)).toBe("female");
      expect(infer(`${title}. Sarah Chen`)).toBe("female");
    },
  );

  it("accepts a 300-character name and reads only its first usable token", () => {
    expect(infer(`Mary ${"x".repeat(295)}`)).toBe("female");
  });

  it("throws on first use when a table string does not start with the marker", () => {
    const female = createFirstNameGenderInference({
      marker,
      female: "other mary",
      male: `${marker} james`,
    });
    expect(() => female("Mary Smith")).toThrow(/female table/);
    const male = createFirstNameGenderInference({
      marker,
      female: `${marker} mary`,
      male: "other james",
    });
    expect(() => male("Mary Smith")).toThrow(/male table/);
  });

  it("gives the same answer on every call", () => {
    expect(infer("Mary Smith")).toBe(infer("Mary Smith"));
  });
});

describe("inferGenderFromFirstName", () => {
  it("reads null, empty and non-string input as nothing", () => {
    expect(inferGenderFromFirstName(null)).toBeNull();
    expect(inferGenderFromFirstName("")).toBeNull();
    expect(inferGenderFromFirstName(7 as never)).toBeNull();
  });
});
