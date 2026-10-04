import { describe, expect, it } from "vitest";

import {
  calendarDayMonthsBefore,
  partialDateDayBounds,
  partialDateMonthSpan,
  wholeMonthsBetweenDays,
} from "../src/index.js";

describe("partial calendar dates", () => {
  it("expands a year and a month to the days they can denote", () => {
    expect(partialDateDayBounds({ precision: "year", value: "2020" })).toEqual({
      earliest: { day: 1, month: 1, year: 2020 },
      latest: { day: 31, month: 12, year: 2020 },
    });
    expect(
      partialDateDayBounds({ precision: "month", value: "2024-02" }),
    ).toEqual({
      earliest: { day: 1, month: 2, year: 2024 },
      latest: { day: 29, month: 2, year: 2024 },
    });
  });

  it.each([
    { precision: "day", value: "2023-02-29" },
    { precision: "day", value: "2024-13-01" },
    { precision: "month", value: "2024-1" },
    { precision: "year", value: "24" },
    { precision: "month", value: "2024" },
    { precision: "year", value: "0999" },
    { precision: "day", value: "0000-01-01" },
  ] as const)("refuses malformed or impossible dates %#", (date) => {
    expect(partialDateDayBounds(date)).toBeNull();
    expect(
      partialDateMonthSpan(date, { precision: "day", value: "2026-09-11" }),
    ).toBeNull();
  });

  it("counts only completed months between exact days", () => {
    expect(
      wholeMonthsBetweenDays(
        { day: 15, month: 1, year: 2024 },
        { day: 14, month: 9, year: 2026 },
      ),
    ).toBe(31);
    expect(
      partialDateMonthSpan(
        { precision: "day", value: "2025-09-11" },
        { precision: "day", value: "2026-09-11" },
      ),
    ).toEqual({ maximumMonths: 12, minimumMonths: 12 });
    expect(
      partialDateMonthSpan(
        { precision: "day", value: "2025-09-11" },
        { precision: "day", value: "2026-09-10" },
      ),
    ).toEqual({ maximumMonths: 11, minimumMonths: 11 });
  });

  it("widens the span to the precision of each endpoint", () => {
    const asOf = { precision: "day", value: "2026-09-11" } as const;
    expect(
      partialDateMonthSpan({ precision: "month", value: "2022-03" }, asOf),
    ).toEqual({ maximumMonths: 54, minimumMonths: 53 });
    expect(
      partialDateMonthSpan({ precision: "year", value: "2020" }, asOf),
    ).toEqual({ maximumMonths: 80, minimumMonths: 68 });
  });

  it("clamps an overlapping start to zero and refuses a start after the end", () => {
    const asOf = { precision: "day", value: "2026-09-11" } as const;
    expect(
      partialDateMonthSpan({ precision: "month", value: "2026-09" }, asOf),
    ).toEqual({ maximumMonths: 0, minimumMonths: 0 });
    expect(
      partialDateMonthSpan({ precision: "day", value: "2026-10-01" }, asOf),
    ).toBeNull();
  });
});

describe("calendarDayMonthsBefore", () => {
  it.each([
    [{ day: 3, month: 10, year: 2026 }, 12, { day: 3, month: 10, year: 2025 }],
    [{ day: 31, month: 3, year: 2024 }, 1, { day: 29, month: 2, year: 2024 }],
    [{ day: 31, month: 5, year: 2026 }, 3, { day: 28, month: 2, year: 2026 }],
    [{ day: 31, month: 1, year: 2026 }, 2, { day: 30, month: 11, year: 2025 }],
    [{ day: 15, month: 1, year: 2026 }, 120, { day: 15, month: 1, year: 2016 }],
    [{ day: 15, month: 1, year: 2026 }, 0, { day: 15, month: 1, year: 2026 }],
  ])("%j less %i months is %j", (day, months, expected) => {
    expect(calendarDayMonthsBefore(day, months)).toEqual(expected);
  });
});
