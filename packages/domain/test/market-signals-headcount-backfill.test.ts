import { describe, expect, it } from "vitest";

import {
  marketCompanyBackfillReasonCodes,
  marketCompanyIdentityReasonCodes,
  marketCompanyIdentityResults,
  marketHeadcountAdmitOutcomes,
  marketHeadcountBackfillRequestKinds,
  marketHeadcountBackfillRequestStatuses,
  marketHeadcountBackfillStopReasons,
  marketHeadcountClaimOutcomes,
  marketHeadcountCompleteOutcomes,
  marketHeadcountDeadLetterOutcomes,
  marketHeadcountEndpoints,
  marketHeadcountFetchErrorCodes,
  marketHeadcountFetchResults,
  marketHeadcountFetchStatuses,
  marketHeadcountIdentityOutcomes,
  marketHeadcountPrepareOutcomes,
  marketHeadcountProviderErrorCodes,
  marketHeadcountProviders,
  marketHeadcountQueueOutcomes,
  marketHeadcountReleaseOutcomes,
  marketHeadcountSettleOutcomes,
} from "../src/index.js";

describe("market headcount backfill vocabulary", () => {
  it("names the two kinds of request and the six states it passes through", () => {
    expect([...marketHeadcountBackfillRequestKinds]).toEqual([
      "bulk",
      "automatic",
    ]);
    expect([...marketHeadcountBackfillRequestStatuses]).toEqual([
      "queued",
      "running",
      "waiting_for_cap",
      "completed",
      "ceiling_reached",
      "failed",
    ]);
  });

  it("names why a request stopped", () => {
    expect([...marketHeadcountBackfillStopReasons]).toEqual([
      "ceiling_reached",
      "cap_reached",
      "daily_limit_reached",
      "provider_not_configured",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
      "provider_endpoint_unavailable",
      "workflow_retries_exhausted",
    ]);
  });

  it("names where a paid fetch stands and how a caller reports one", () => {
    expect([...marketHeadcountFetchStatuses]).toEqual([
      "dispatching",
      "completed",
      "refused",
      "failed",
      "ambiguous",
      "interrupted",
      "not_sent",
    ]);
    expect([...marketHeadcountFetchResults]).toEqual([
      "completed",
      "refused",
      "failed",
      "ambiguous",
      "not_sent",
    ]);
  });

  it("closes the codes a provider answer and a crash can leave", () => {
    expect([...marketHeadcountProviderErrorCodes]).toEqual([
      "provider_not_configured",
      "provider_invalid_request",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
      "provider_rate_limited",
      "provider_unavailable",
      "provider_timeout",
      "provider_response_malformed",
      "provider_response_oversized",
      "provider_endpoint_unavailable",
    ]);
    expect([...marketHeadcountFetchErrorCodes]).toEqual([
      ...marketHeadcountProviderErrorCodes,
      "fetch_interrupted",
    ]);
  });

  it("names why a company's backfill is not pending or completed", () => {
    expect([...marketCompanyIdentityReasonCodes]).toEqual([
      "no_confident_match",
      "ambiguous_match",
      "name_refused",
      "crust_company_duplicate",
    ]);
    expect([...marketCompanyBackfillReasonCodes]).toEqual([
      "no_confident_match",
      "ambiguous_match",
      "name_refused",
      "crust_company_duplicate",
      "fetch_interrupted",
      "fetch_ambiguous",
      ...marketHeadcountProviderErrorCodes,
    ]);
  });

  it("names the calls a worker asks to be admitted, the provider and the identification results", () => {
    expect([...marketHeadcountEndpoints]).toEqual([
      "identify",
      "company_enrich",
    ]);
    expect([...marketHeadcountProviders]).toEqual(["crust", "exa"]);
    expect([...marketCompanyIdentityResults]).toEqual([
      "resolved",
      "unresolved",
      "failed",
    ]);
  });

  it("names what the operator door answers", () => {
    expect([...marketHeadcountPrepareOutcomes]).toEqual([
      "inspected",
      "created",
      "replayed",
      "actor_forbidden",
      "invalid_request",
      "count_mismatch",
      "nothing_to_backfill",
      "active_request_exists",
      "idempotency_conflict",
    ]);
  });

  it("names what the worker doors answer", () => {
    expect([...marketHeadcountClaimOutcomes]).toEqual([
      "claimed",
      "busy",
      "stale",
      "not_found",
    ]);
    expect([...marketHeadcountAdmitOutcomes]).toEqual([
      "admitted",
      "waiting",
      "already_identified",
      "cap_reached",
      "daily_limit_reached",
      "ceiling_reached",
      "already_dispatched",
      "not_eligible",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...marketHeadcountIdentityOutcomes]).toEqual([
      "resolved",
      "unresolved",
      "duplicate",
      "left_pending",
      "unchanged",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...marketHeadcountSettleOutcomes]).toEqual([
      "completed",
      "refused",
      "failed",
      "ambiguous",
      "not_sent",
      "unchanged",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...marketHeadcountReleaseOutcomes]).toEqual(["released", "stale"]);
    expect([...marketHeadcountCompleteOutcomes]).toEqual([
      "completed",
      "ceiling_reached",
      "waiting_for_cap",
      "failed",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...marketHeadcountDeadLetterOutcomes]).toEqual([
      "dead_lettered",
      "replayed",
      "busy",
      "not_found",
    ]);
    expect([...marketHeadcountQueueOutcomes]).toEqual([
      "queued",
      "nothing_to_queue",
    ]);
  });

  it("freezes every list and repeats no value in one", () => {
    for (const list of [
      marketCompanyBackfillReasonCodes,
      marketCompanyIdentityReasonCodes,
      marketCompanyIdentityResults,
      marketHeadcountAdmitOutcomes,
      marketHeadcountBackfillRequestKinds,
      marketHeadcountBackfillRequestStatuses,
      marketHeadcountBackfillStopReasons,
      marketHeadcountClaimOutcomes,
      marketHeadcountCompleteOutcomes,
      marketHeadcountDeadLetterOutcomes,
      marketHeadcountEndpoints,
      marketHeadcountFetchErrorCodes,
      marketHeadcountFetchResults,
      marketHeadcountFetchStatuses,
      marketHeadcountIdentityOutcomes,
      marketHeadcountPrepareOutcomes,
      marketHeadcountProviderErrorCodes,
      marketHeadcountProviders,
      marketHeadcountQueueOutcomes,
      marketHeadcountReleaseOutcomes,
      marketHeadcountSettleOutcomes,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
