import type { CandidateReviewPosition } from "@provena/application";
import type { PartialCalendarDate } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  groupEmployerStints,
  personInitials,
  stintDuration,
} from "./candidate-card-view-model";

const asOfUtc = "2026-01-15";

function month(value: string): PartialCalendarDate {
  return { precision: "month", value };
}

function pos(
  employerName: string | null,
  title: string | null,
  start: string | null,
  end: string | null,
  employerDomain: string | null = null,
): CandidateReviewPosition {
  return {
    employerDomain,
    employerName,
    endDate: end === null ? null : month(end),
    startDate: start === null ? null : month(start),
    title,
  };
}

describe("personInitials", () => {
  it.each([
    ["River Bista", "RB"],
    ["Cher", "C"],
    ["  anne-marie   o'neil  ", "AO"],
    ["", ""],
    ["A B C", "AB"],
  ])("reads %j as %j", (name, initials) => {
    expect(personInitials(name)).toBe(initials);
  });
});

describe("stintDuration", () => {
  it.each([
    ["2024-07", "2025-10", { months: 4, totalMonths: 16, years: 1 }],
    ["2021-09", "2022-04", { months: 8, totalMonths: 8, years: 0 }],
    ["2021-06", "2021-09", { months: 4, totalMonths: 4, years: 0 }],
    ["2022-04", "2023-11", { months: 8, totalMonths: 20, years: 1 }],
    ["2025-10", "2025-10", { months: 1, totalMonths: 1, years: 0 }],
  ])("counts %s to %s inclusively", (start, end, expected) => {
    expect(stintDuration(month(start), month(end), false, asOfUtc)).toEqual(
      expected,
    );
  });

  it("measures an open current stint against the injected day", () => {
    expect(stintDuration(month("2025-10"), null, true, asOfUtc)).toEqual({
      months: 4,
      totalMonths: 4,
      years: 0,
    });
  });

  it("gives no duration to an open past stint", () => {
    expect(stintDuration(month("2025-10"), null, false, asOfUtc)).toBeNull();
  });

  it("reads year precision from January to December", () => {
    expect(
      stintDuration(
        { precision: "year", value: "2019" },
        { precision: "year", value: "2021" },
        false,
        asOfUtc,
      ),
    ).toEqual({ months: 0, totalMonths: 36, years: 3 });
  });

  it("reads day precision at month granularity", () => {
    expect(
      stintDuration(
        { precision: "day", value: "2024-07-15" },
        { precision: "day", value: "2025-10-03" },
        false,
        asOfUtc,
      ),
    ).toEqual({ months: 4, totalMonths: 16, years: 1 });
  });

  it("gives no duration when the end precedes the start", () => {
    expect(
      stintDuration(month("2025-10"), month("2024-07"), false, asOfUtc),
    ).toBeNull();
  });

  it("gives no duration for an unknown or malformed start", () => {
    expect(stintDuration(null, month("2025-10"), false, asOfUtc)).toBeNull();
    expect(
      stintDuration(month("2024-13"), month("2025-10"), false, asOfUtc),
    ).toBeNull();
  });

  it("gives no duration for an open current stint when the as-of day is malformed", () => {
    expect(stintDuration(month("2025-10"), null, true, "today")).toBeNull();
  });
});

describe("groupEmployerStints", () => {
  const rippling = [pos("Rippling", "Senior SDR", "2025-10", null)] as const;
  const past = [
    pos("Rippling", "SDR", "2024-07", "2025-10"),
    pos("Ping Identity", "AM", "2022-04", "2023-11"),
    pos("Ping Identity", "Outbound", "2021-09", "2022-04"),
    pos("Ping Identity", "Inbound", "2021-06", "2021-09"),
  ] as const;

  it("nests consecutive stints under one employer, current first", () => {
    const groups = groupEmployerStints(rippling, past, asOfUtc);
    expect(groups.map((group) => group.employerName)).toEqual([
      "Rippling",
      "Ping Identity",
    ]);
    expect(groups.map((group) => group.roles.length)).toEqual([2, 3]);
    expect(groups[0]?.roles[0]).toMatchObject({
      current: true,
      duration: { totalMonths: 4 },
      title: "Senior SDR",
    });
    expect(groups[0]?.roles[1]).toMatchObject({
      current: false,
      duration: { totalMonths: 16 },
    });
    expect(groups[0]?.initials).toBe("R");
    expect(groups[1]?.initials).toBe("PI");
  });

  it("orders each group's roles newest first whatever the source order", () => {
    const [first, second, third, fourth] = past;
    const groups = groupEmployerStints(
      [],
      [fourth!, third!, second!, first!],
      asOfUtc,
    );
    expect(groups.map((group) => group.employerName)).toEqual([
      "Rippling",
      "Ping Identity",
    ]);
    expect(groups[1]?.roles.map((role) => role.title)).toEqual([
      "AM",
      "Outbound",
      "Inbound",
    ]);
  });

  it("starts a new group on a return to an earlier employer", () => {
    const groups = groupEmployerStints(
      [],
      [
        pos("Ping", "A", "2023-01", "2024-01"),
        pos("Rippling", "B", "2022-01", "2023-01"),
        pos("Ping", "C", "2020-01", "2022-01"),
      ],
      asOfUtc,
    );
    expect(groups.map((group) => group.employerName)).toEqual([
      "Ping",
      "Rippling",
      "Ping",
    ]);
  });

  it("matches employers by case and surrounding whitespace", () => {
    const groups = groupEmployerStints(
      [],
      [
        pos(" rippling ", "A", "2023-01", "2024-01"),
        pos("Rippling", "B", "2022-01", "2023-01"),
      ],
      asOfUtc,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.employerName).toBe(" rippling ");
    expect(groups[0]?.roles).toHaveLength(2);
  });

  it("never merges entries that record no employer", () => {
    const groups = groupEmployerStints(
      [],
      [
        pos(null, "A", "2023-01", "2024-01"),
        pos(null, "B", "2022-01", "2023-01"),
      ],
      asOfUtc,
    );
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.initials)).toEqual([null, null]);
  });

  it("draws a group's logo from the first stint that records a domain", () => {
    const groups = groupEmployerStints(
      [pos("Rippling", "Senior SDR", "2025-10", null)],
      [
        pos("Rippling", "SDR", "2024-07", "2025-10", "rippling.example"),
        pos("Ping Identity", "AM", "2022-04", "2023-11"),
      ],
      asOfUtc,
    );
    expect(groups.map((group) => group.logoUrl)).toEqual([
      "https://www.google.com/s2/favicons?domain=rippling.example&sz=64",
      null,
    ]);
    expect(groups.map((group) => group.initials)).toEqual(["R", "PI"]);
  });

  it("keeps a logo with the employer it belongs to", () => {
    const groups = groupEmployerStints(
      [],
      [
        pos("Ping", "A", "2023-01", "2024-01", "ping.example"),
        pos("Rippling", "B", "2022-01", "2023-01"),
        pos(null, "C", "2021-01", "2022-01", "unnamed.example"),
      ],
      asOfUtc,
    );
    expect(groups.map((group) => group.logoUrl)).toEqual([
      "https://www.google.com/s2/favicons?domain=ping.example&sz=64",
      null,
      "https://www.google.com/s2/favicons?domain=unnamed.example&sz=64",
    ]);
  });

  it("returns no groups for no history", () => {
    expect(groupEmployerStints([], [], asOfUtc)).toEqual([]);
  });

  it("keeps source order for equally dated promotions", () => {
    const groups = groupEmployerStints(
      [],
      [
        pos("Acme", "First", "2024-01", "2025-10"),
        pos("Acme", "Second", "2023-01", "2025-10"),
      ],
      asOfUtc,
    );
    expect(groups[0]?.roles.map((role) => role.title)).toEqual([
      "First",
      "Second",
    ]);
  });
});
