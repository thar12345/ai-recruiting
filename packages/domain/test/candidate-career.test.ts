import { describe, expect, it } from "vitest";

import { candidateCareerFigures } from "../src/candidate-career.ts";
import type { PartialCalendarDate } from "../src/partial-date-months.ts";

const now = new Date("2026-11-14T10:00:00.000Z");
const day = (value: string): PartialCalendarDate => ({
  precision: "day",
  value,
});
const year = (value: string): PartialCalendarDate => ({
  precision: "year",
  value,
});
const started = (startDate: PartialCalendarDate | null) => ({ startDate });

describe("candidateCareerFigures", () => {
  it("gives the current role's months and the whole years since the earliest start", () => {
    expect(
      candidateCareerFigures(
        {
          currentEmployment: [started(day("2025-04-01"))],
          pastEmployment: [started(day("2015-06-01"))],
        },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: 19, yearsOfExperience: 11 });
  });

  it("takes the longest running current role", () => {
    expect(
      candidateCareerFigures(
        {
          currentEmployment: [
            started(day("2026-01-01")),
            started(day("2024-11-01")),
          ],
          pastEmployment: [],
        },
        now,
      ),
    ).toMatchObject({ monthsInCurrentRole: 24 });
  });

  it("gives null figures when the profile holds no dates", () => {
    expect(
      candidateCareerFigures(
        {
          currentEmployment: [started(null)],
          pastEmployment: [],
        },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: null, yearsOfExperience: null });
    expect(
      candidateCareerFigures(
        { currentEmployment: [], pastEmployment: [] },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: null, yearsOfExperience: null });
  });

  it("never overstates a coarse date", () => {
    expect(
      candidateCareerFigures(
        { currentEmployment: [started(year("2026"))], pastEmployment: [] },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: 0, yearsOfExperience: 0 });
  });

  it("ignores a start date no career could have, and one in the future", () => {
    expect(
      candidateCareerFigures(
        {
          currentEmployment: [started(day("0001-01-01"))],
          pastEmployment: [started(year("1800")), started(day("2027-02-01"))],
        },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: null, yearsOfExperience: null });
    expect(
      candidateCareerFigures(
        {
          currentEmployment: [
            started(day("0001-01-01")),
            started(day("2025-04-01")),
          ],
          pastEmployment: [started(year("1800"))],
        },
        now,
      ),
    ).toEqual({ monthsInCurrentRole: 19, yearsOfExperience: 1 });
  });
});
