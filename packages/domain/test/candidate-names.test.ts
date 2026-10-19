import { describe, expect, it } from "vitest";
import { resolveCandidateNames } from "../src/candidate-names.ts";

describe("resolveCandidateNames", () => {
  it.each([
    ["Ada Lovelace", "Ada", "Lovelace"],
    ["  María   de la Cruz  ", "María", "de la Cruz"],
    ["Jean-Luc O’Neill", "Jean-Luc", "O’Neill"],
    ["Prince", "Prince", null],
    [null, null, null],
    ["", null, null],
    ["<script>Bad Name", null, null],
    ["{first_name}", null, null],
  ])("derives bounded name parts from %j", (fullName, firstName, lastName) => {
    expect(resolveCandidateNames({ fullName })).toEqual({
      firstName,
      lastName,
    });
  });

  it("preserves supplied name parts and derives only a matching missing part", () => {
    expect(
      resolveCandidateNames({
        fullName: "Mary Jane Smith",
        firstName: "Mary Jane",
      }),
    ).toEqual({ firstName: "Mary Jane", lastName: "Smith" });
    expect(
      resolveCandidateNames({
        fullName: "María de la Cruz",
        lastName: "de la Cruz",
      }),
    ).toEqual({ firstName: "María", lastName: "de la Cruz" });
    expect(
      resolveCandidateNames({
        fullName: "Different Display Name",
        firstName: "Ada",
        lastName: "Lovelace",
      }),
    ).toEqual({ firstName: "Ada", lastName: "Lovelace" });
    expect(
      resolveCandidateNames({
        fullName: "Different Display Name",
        firstName: "Ada",
      }),
    ).toEqual({ firstName: "Ada", lastName: null });
  });

  it("does not truncate names into different identities", () => {
    expect(
      resolveCandidateNames({ fullName: `${"A".repeat(151)} Smith` }),
    ).toEqual({ firstName: null, lastName: null });
  });
});

it.each(["\t", "\n", "\u00a0", "\ufeff"])(
  "fills whitespace-only structured names %j",
  (blank) => {
    expect(
      resolveCandidateNames({
        fullName: "Synthetic Candidate",
        firstName: blank,
        lastName: blank,
      }),
    ).toEqual({ firstName: "Synthetic", lastName: "Candidate" });
  },
);

it("preserves a whitespace-containing structured first name while filling its surname", () => {
  expect(
    resolveCandidateNames({
      fullName: "Mary Jane Smith",
      firstName: "Mary\tJane",
    }),
  ).toEqual({ firstName: "Mary\tJane", lastName: "Smith" });
});
