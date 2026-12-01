import { describe, expect, it } from "vitest";

import {
  autonomousSourcingBriefMissingParts,
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingMemberStartOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingStartAttemptOutcomes,
  autonomousSourcingStartEndReasons,
  autonomousSourcingStartKinds,
  autonomousSourcingStartRecordOutcomes,
  autonomousSourcingStartStateOutcomes,
  autonomousSourcingStartStatuses,
  autonomousSourcingStartWaits,
} from "../src/index.js";

const lists = {
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingMemberStartOutcomes,
  autonomousSourcingStartAttemptOutcomes,
  autonomousSourcingStartEndReasons,
  autonomousSourcingStartKinds,
  autonomousSourcingStartRecordOutcomes,
  autonomousSourcingStartStateOutcomes,
  autonomousSourcingStartStatuses,
  autonomousSourcingStartWaits,
};

describe("autonomous sourcing automatic start", () => {
  it("pins the closed lists of a start", () => {
    expect([...autonomousSourcingStartKinds]).toEqual(["automatic", "member"]);
    expect([...autonomousSourcingStartStatuses]).toEqual([
      "pending",
      "opened",
      "superseded",
      "cancelled",
    ]);
    expect([...autonomousSourcingStartEndReasons]).toEqual([
      "cycle_active",
      "not_enabled",
      "not_role_personas",
      "role_not_found",
      "restarted",
    ]);
    expect([...autonomousSourcingStartWaits]).toEqual([
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "client_stage_unknown",
      "role_title_screened",
      "before_go_live",
      "no_target_companies",
      "monthly_cap_reached",
      "sourcing_search_active",
    ]);
  });

  it("pins the closed outcomes of the doors", () => {
    expect([...autonomousSourcingEnrolOutcomes]).toEqual([
      "started",
      "busy",
      "invalid_request",
      "role_not_found",
      "has_settings",
      "automatic_start_off",
      "before_go_live",
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "client_stage_unknown",
      "monthly_cap_reached",
    ]);
    expect([...autonomousSourcingMemberStartOutcomes]).toEqual([
      "started",
      "unchanged",
      "replayed",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
      "state_conflict",
      "idempotency_conflict",
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "monthly_cap_reached",
    ]);
    expect([...autonomousSourcingStartRecordOutcomes]).toEqual([
      "recorded",
      "already_settled",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingStartStateOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "invalid_request",
    ]);
  });

  it("records every answer of the door that opens a round, and not_ready", () => {
    expect([...autonomousSourcingStartAttemptOutcomes]).toEqual([
      ...autonomousSourcingPersonaCycleOpenOutcomes,
      "not_ready",
    ]);
  });

  it("can name every part the Role's brief can lack", () => {
    for (const part of autonomousSourcingBriefMissingParts) {
      expect(autonomousSourcingStartWaits).toContain(part);
    }
  });

  it("keeps the order that shows the brief's own parts first", () => {
    const positions = autonomousSourcingBriefMissingParts.map((part) =>
      autonomousSourcingStartWaits.indexOf(part),
    );
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("freezes every list and holds no repeated value", () => {
    for (const list of Object.values(lists)) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
