import { describe, expect, it } from "vitest";

import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
  type SourcingRunSearchErrorCode,
} from "../src/index.ts";
import { mapSearchErrorCode } from "../src/sourcing-run.ts";

const context = {
  correlationId: "synthetic",
  deadline: new Date(Date.now() + 1000),
};

describe("unavailable Exa sourcing ports", () => {
  it("are frozen and answer provider_not_configured without dispatch", async () => {
    expect(Object.isFrozen(unavailableExaSourcingRunSearch)).toBe(true);
    expect(Object.isFrozen(unavailableSourcingCompanyLookup)).toBe(true);
    const expected = {
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
    };
    expect(
      await unavailableExaSourcingRunSearch.search(
        { query: "q", numResults: 1 },
        context,
      ),
    ).toEqual(expected);
    expect(
      await unavailableSourcingCompanyLookup.lookup(
        { query: "q", numResults: 1 },
        context,
      ),
    ).toEqual(expected);
  });

  it("report the existing provider name", () => {
    expect(unavailableExaSourcingRunSearch.provider).toBe("exa");
    expect(unavailableSourcingCompanyLookup.provider).toBe("exa");
  });
});

describe("Exa failure codes reuse the sourcing-run taxonomy", () => {
  const exaCodes: Readonly<Record<SourcingRunSearchErrorCode, string>> = {
    provider_not_configured: "configuration_unavailable",
    provider_invalid_request: "provider_invalid_request",
    provider_authentication_failed: "provider_authentication_failed",
    provider_credits_exhausted: "provider_credits_exhausted",
    provider_not_entitled: "provider_not_entitled",
    provider_rate_limited: "provider_rate_limited",
    provider_unavailable: "provider_unavailable",
    provider_timeout: "provider_timeout",
    provider_response_malformed: "provider_response_invalid",
    provider_response_oversized: "provider_response_invalid",
    provider_response_over_cardinality: "provider_response_invalid",
  };

  it.each(Object.entries(exaCodes))("maps %s to %s", (code, mapped) => {
    expect(mapSearchErrorCode(code)).toBe(mapped);
  });
});
