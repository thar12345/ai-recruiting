import { describe, expect, it } from "vitest";

import {
  marketCompanyBackfillStatuses,
  marketCompanyEntryReasons,
  marketCompanyTrackingPassOutcomes,
  marketCompanyTrackingStatuses,
  marketCompanyTrackOutcomes,
  marketRefreshReservationStatuses,
  marketRefreshReserveOutcomes,
  marketRefreshSettleOutcomes,
  marketRefreshSpendPurposes,
} from "../src/index.js";

describe("market company tracking vocabulary", () => {
  it("names why a company enters the table and whether it is refreshed", () => {
    expect([...marketCompanyEntryReasons]).toEqual([
      "role_target",
      "peer",
      "news_event",
      "member",
    ]);
    expect([...marketCompanyTrackingStatuses]).toEqual(["tracked", "dormant"]);
  });

  it("names where a company's backfill stands", () => {
    expect([...marketCompanyBackfillStatuses]).toEqual([
      "pending",
      "completed",
      "not_found",
      "failed",
      "uncertain",
    ]);
  });

  it("names what tracking a company and the daily pass answer", () => {
    expect([...marketCompanyTrackOutcomes]).toEqual([
      "tracked",
      "revived",
      "already_tracked",
      "invalid_request",
    ]);
    expect([...marketCompanyTrackingPassOutcomes]).toEqual([
      "settled",
      "already_settled",
    ]);
  });

  it("names what a paid market call is for and how its reservation ends", () => {
    expect([...marketRefreshSpendPurposes]).toEqual([
      "exa_company_lookup",
      "crustdata_backfill",
      "news_research",
    ]);
    expect([...marketRefreshReservationStatuses]).toEqual([
      "reserved",
      "settled",
      "not_sent",
    ]);
  });

  it("names what reserving and settling answer", () => {
    expect([...marketRefreshReserveOutcomes]).toEqual([
      "admitted",
      "cap_reached",
      "invalid_request",
    ]);
    expect([...marketRefreshSettleOutcomes]).toEqual([
      "settled",
      "not_sent",
      "unchanged",
      "not_found",
      "invalid_request",
    ]);
  });

  it("freezes every list and repeats no value in one", () => {
    for (const list of [
      marketCompanyBackfillStatuses,
      marketCompanyEntryReasons,
      marketCompanyTrackingPassOutcomes,
      marketCompanyTrackingStatuses,
      marketCompanyTrackOutcomes,
      marketRefreshReservationStatuses,
      marketRefreshReserveOutcomes,
      marketRefreshSettleOutcomes,
      marketRefreshSpendPurposes,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
