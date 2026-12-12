import { describe, expect, it } from "vitest";

import {
  decideTalentIntelligenceReservation,
  isTalentIntelligenceReservationStale,
  isTalentIntelligenceSpendPurpose,
  talentIntelligenceReleaseAfter,
  talentIntelligenceSpendDay,
  talentIntelligenceSpendPurposes,
  talentIntelligenceSpendRemaining,
} from "../../src/index.js";

const cap = 50_000_000;

describe("talent intelligence spend purposes", () => {
  it("is a closed list of four", () => {
    expect([...talentIntelligenceSpendPurposes]).toEqual([
      "company_enrichment",
      "role_study",
      "profile_refresh",
      "company_lookup",
    ]);
  });

  it("recognises only listed purposes", () => {
    expect(isTalentIntelligenceSpendPurpose("role_study")).toBe(true);
    expect(isTalentIntelligenceSpendPurpose("market_news")).toBe(false);
    expect(isTalentIntelligenceSpendPurpose("")).toBe(false);
    expect(isTalentIntelligenceSpendPurpose(null)).toBe(false);
    expect(isTalentIntelligenceSpendPurpose(7)).toBe(false);
  });
});

describe("talentIntelligenceSpendDay", () => {
  it("is the UTC date of the instant", () => {
    expect(
      talentIntelligenceSpendDay(new Date("2026-11-29T23:59:59.999Z")),
    ).toBe("2026-11-29");
    expect(
      talentIntelligenceSpendDay(new Date("2026-11-30T00:00:00.000Z")),
    ).toBe("2026-11-30");
  });

  it("ignores the offset an instant is written in", () => {
    expect(
      talentIntelligenceSpendDay(new Date("2026-11-29T23:30:00-05:00")),
    ).toBe("2026-11-30");
  });
});

describe("talentIntelligenceSpendRemaining", () => {
  it("is the cap less what is spent and held", () => {
    expect(
      talentIntelligenceSpendRemaining({
        capMicroUsd: cap,
        spentMicroUsd: 10_000_000,
        heldMicroUsd: 5_000_000,
      }),
    ).toBe(35_000_000);
  });

  it("is zero when a late settlement took spend over the cap", () => {
    expect(
      talentIntelligenceSpendRemaining({
        capMicroUsd: cap,
        spentMicroUsd: cap + 250_000,
        heldMicroUsd: 0,
      }),
    ).toBe(0);
    expect(
      talentIntelligenceSpendRemaining({
        capMicroUsd: cap,
        spentMicroUsd: cap,
        heldMicroUsd: 1,
      }),
    ).toBe(0);
  });
});

describe("decideTalentIntelligenceReservation", () => {
  it("admits a reservation that fits and reports what is left after it", () => {
    expect(
      decideTalentIntelligenceReservation({
        capMicroUsd: cap,
        spentMicroUsd: 10_000_000,
        heldMicroUsd: 5_000_000,
        amountMicroUsd: 5_000_000,
      }),
    ).toEqual({ outcome: "admitted", remainingMicroUsd: 30_000_000 });
  });

  it("admits a reservation that reaches the cap exactly", () => {
    expect(
      decideTalentIntelligenceReservation({
        capMicroUsd: cap,
        spentMicroUsd: 40_000_000,
        heldMicroUsd: 9_000_000,
        amountMicroUsd: 1_000_000,
      }),
    ).toEqual({ outcome: "admitted", remainingMicroUsd: 0 });
  });

  it("refuses one micro-dollar over the cap and reports what is left", () => {
    expect(
      decideTalentIntelligenceReservation({
        capMicroUsd: cap,
        spentMicroUsd: 40_000_000,
        heldMicroUsd: 9_000_000,
        amountMicroUsd: 1_000_001,
      }),
    ).toEqual({ outcome: "cap_reached", remainingMicroUsd: 1_000_000 });
  });

  it("refuses everything once spend is over the cap", () => {
    expect(
      decideTalentIntelligenceReservation({
        capMicroUsd: cap,
        spentMicroUsd: cap + 1,
        heldMicroUsd: 0,
        amountMicroUsd: 1,
      }),
    ).toEqual({ outcome: "cap_reached", remainingMicroUsd: 0 });
  });

  it("counts held money against the cap", () => {
    expect(
      decideTalentIntelligenceReservation({
        capMicroUsd: cap,
        spentMicroUsd: 0,
        heldMicroUsd: cap,
        amountMicroUsd: 1,
      }).outcome,
    ).toBe("cap_reached");
  });
});

describe("reservation release timeout with a fixed clock", () => {
  const reservedAt = new Date("2026-11-29T12:00:00.000Z");

  it("adds the timeout in minutes to the admission time", () => {
    expect(talentIntelligenceReleaseAfter(reservedAt, 30).toISOString()).toBe(
      "2026-11-29T12:30:00.000Z",
    );
  });

  it("does not move the admission time", () => {
    talentIntelligenceReleaseAfter(reservedAt, 30);
    expect(reservedAt.toISOString()).toBe("2026-11-29T12:00:00.000Z");
  });

  it("is stale at the release instant and not a millisecond before", () => {
    const releaseAfter = talentIntelligenceReleaseAfter(reservedAt, 30);
    expect(
      isTalentIntelligenceReservationStale(
        releaseAfter,
        new Date("2026-11-29T12:29:59.999Z"),
      ),
    ).toBe(false);
    expect(
      isTalentIntelligenceReservationStale(
        releaseAfter,
        new Date("2026-11-29T12:30:00.000Z"),
      ),
    ).toBe(true);
    expect(
      isTalentIntelligenceReservationStale(
        releaseAfter,
        new Date("2026-11-29T12:30:00.001Z"),
      ),
    ).toBe(true);
  });
});
