import { describe, expect, it } from "vitest";

import {
  marketCompanyRefreshBeginOutcomes,
  marketCompanyRefreshClaimOutcomes,
  marketCompanyRefreshCompleteOutcomes,
  marketCompanyRefreshDeadLetterOutcomes,
  marketCompanyRefreshFailOutcomes,
  marketCompanyRefreshFailResultCodes,
  marketCompanyRefreshProviderRefusalCodes,
  marketCompanyRefreshResultCodes,
  marketCompanyRefreshSucceededResultCodes,
  marketCompanySnapshotErrorCodes,
  marketCompanySnapshotResults,
  marketCompanySnapshotStatuses,
  marketDataRefreshEnqueueOutcomes,
} from "../src/index.js";

describe("market company snapshot vocabulary", () => {
  it("names where a snapshot stands and how a worker reports a lookup", () => {
    expect([...marketCompanySnapshotStatuses]).toEqual([
      "dispatching",
      "observed",
      "not_sent",
      "uncertain",
      "failed",
    ]);
    expect([...marketCompanySnapshotResults]).toEqual([
      "observed",
      "uncertain",
      "failed",
      "not_sent",
    ]);
    expect(
      marketCompanySnapshotResults.every((result) =>
        marketCompanySnapshotStatuses.includes(result),
      ),
    ).toBe(true);
  });

  it("names the codes a snapshot row and the day's stop may carry", () => {
    expect([...marketCompanySnapshotErrorCodes]).toEqual([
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
      "provider_response_over_cardinality",
      "lookup_interrupted",
    ]);
    expect([...marketCompanyRefreshProviderRefusalCodes]).toEqual([
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
    ]);
    expect(
      marketCompanyRefreshProviderRefusalCodes.every((code) =>
        marketCompanySnapshotErrorCodes.includes(code),
      ),
    ).toBe(true);
  });

  it("names how a company's job for the day ends", () => {
    expect([...marketCompanyRefreshResultCodes]).toEqual([
      "observed",
      "not_matched",
      "uncertain",
      "provider_failed",
      "lookup_interrupted",
      "cap_reached",
      "expired",
      "configuration_unavailable",
      "query_refused",
      "gate_unavailable",
      "provider_rate_limited",
      "provider_unavailable",
      "provider_not_configured",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
      "provider_refused_today",
      "retries_exhausted",
    ]);
    expect([...marketCompanyRefreshSucceededResultCodes]).toEqual([
      "observed",
      "not_matched",
    ]);
    expect([...marketCompanyRefreshFailResultCodes]).toEqual([
      "configuration_unavailable",
      "query_refused",
      "gate_unavailable",
      "provider_rate_limited",
    ]);
    for (const code of [
      ...marketCompanyRefreshSucceededResultCodes,
      ...marketCompanyRefreshFailResultCodes,
      ...marketCompanyRefreshProviderRefusalCodes,
    ]) {
      expect(marketCompanyRefreshResultCodes).toContain(code);
    }
  });

  it("names what each door answers", () => {
    expect([...marketDataRefreshEnqueueOutcomes]).toEqual([
      "queued",
      "already_enqueued",
      "invalid_request",
    ]);
    expect([...marketCompanyRefreshClaimOutcomes]).toEqual([
      "claimed",
      "busy",
      "stale",
      "not_found",
      "interrupted",
    ]);
    expect([...marketCompanyRefreshBeginOutcomes]).toEqual([
      "admitted",
      "already_dispatched",
      "cap_reached",
      "expired",
      "provider_refused_today",
      "stale",
      "invalid_request",
    ]);
    expect([...marketCompanyRefreshCompleteOutcomes]).toEqual([
      "recorded",
      "released",
      "unchanged",
      "stale",
      "invalid_request",
      "not_found",
    ]);
    expect([...marketCompanyRefreshFailOutcomes]).toEqual([
      "ended",
      "released",
      "stale",
      "invalid_request",
      "not_found",
    ]);
    expect([...marketCompanyRefreshDeadLetterOutcomes]).toEqual([
      "dead_lettered",
      "replayed",
      "busy",
      "not_found",
    ]);
  });

  it("freezes every list and repeats no value", () => {
    for (const list of [
      marketCompanySnapshotStatuses,
      marketCompanySnapshotResults,
      marketCompanyRefreshProviderRefusalCodes,
      marketCompanySnapshotErrorCodes,
      marketCompanyRefreshResultCodes,
      marketCompanyRefreshSucceededResultCodes,
      marketCompanyRefreshFailResultCodes,
      marketDataRefreshEnqueueOutcomes,
      marketCompanyRefreshClaimOutcomes,
      marketCompanyRefreshBeginOutcomes,
      marketCompanyRefreshCompleteOutcomes,
      marketCompanyRefreshFailOutcomes,
      marketCompanyRefreshDeadLetterOutcomes,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
