// @vitest-environment node

import { describe, expect, it } from "vitest";

import { talentCompanySamples } from "@/features/v2/sample-data/chat/talent-company";

import {
  checkedToday,
  liveSignals,
  sixMonthChange,
} from "./talent-company-model";

const { otterly, quillpay, tessellate } = talentCompanySamples;

describe("liveSignals", () => {
  it("keeps a signal that fades later and one that fades while true", () => {
    expect(liveSignals(quillpay).map(({ kind }) => kind)).toEqual([
      "layoffs",
      "headcountShrinking",
    ]);
  });

  it("drops a signal whose fade time is the moment of the answer", () => {
    expect(tessellate.status === "tracked" && tessellate.signals).toHaveLength(
      2,
    );
    expect(liveSignals(tessellate).map(({ kind }) => kind)).toEqual([
      "leadershipExits",
    ]);
  });

  it("keeps a signal one millisecond before it fades", () => {
    const signals = liveSignals({
      ...tessellate,
      asOf: Date.UTC(2026, 10, 27) - 1,
    });

    expect(signals.map(({ kind }) => kind)).toContain("hiringFreeze");
  });

  it("gives a dormant company none", () => {
    expect(liveSignals(otterly)).toEqual([]);
  });
});

describe("sixMonthChange", () => {
  it("compares the latest month with the sixth", () => {
    expect(sixMonthChange(quillpay.headcountSeries)).toBeCloseTo(
      (420 - 486) / 486,
    );
  });

  it("is flat for a steady company and zero when there was no staff", () => {
    expect(sixMonthChange(otterly.headcountSeries)).toBe(0);
    expect(
      sixMonthChange(
        quillpay.headcountSeries.map((point) => ({ ...point, headcount: 0 })),
      ),
    ).toBe(0);
  });
});

describe("checkedToday", () => {
  it("is true on the day of the answer and false the day before", () => {
    expect(checkedToday(quillpay)).toBe(true);
    expect(checkedToday(otterly)).toBe(false);
  });
});
