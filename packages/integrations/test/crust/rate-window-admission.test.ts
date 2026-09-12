import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  executeSourcingSearch,
  type ExecuteSourcingSearchResult,
  type SourcingSearchStore,
} from "@provena/application";
import {
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
} from "@provena/contracts";

import { createCrustProfessionalSearch } from "../../src/crust/professional-search.ts";

const runId = "00000000-0000-4000-8000-000000000001";
const jobRunId = "00000000-0000-4000-8000-000000000002";
const permitId = "00000000-0000-4000-8000-000000000004";
const searchSpacingMs = 2_000;

const request = sourcingCrustSearchTransportRequestSchema.parse({
  filters: {
    op: "and",
    conditions: [
      {
        op: "and",
        conditions: [
          { field: "basic_profile.headline", type: "(.)", value: "engineer" },
        ],
      },
    ],
  },
  fields: [...sourcingProfessionalSearchProjectionV1],
  limit: 100,
  sorts: [{ field: "crustdata_person_id", order: "asc" }],
});

/**
 * The shared Search gates' reviewed admission in memory: a reservation waits
 * while the token spacing or a settled cooldown holds, and settlement extends
 * the cooldown by the reported `retryAfterMs` exactly as the database
 * settlement does. The Crust adapter and the application use case are real.
 */
function pacedSearch(remainingByCall: readonly (string | null)[]) {
  const clock = { now: Date.parse("2026-09-12T20:00:00.000Z") };
  const gate = { nextAllowedAt: 0, cooldownUntil: 0 };
  let reservations = 0;
  const store: SourcingSearchStore = {
    reserveSourcingSearchAttempt: async (input) => {
      if (Math.max(gate.nextAllowedAt, gate.cooldownUntil) > clock.now)
        return { outcome: "rate_wait" };
      gate.nextAllowedAt = clock.now + searchSpacingMs;
      reservations += 1;
      return {
        outcome: "reserved",
        attemptNumber: 1,
        fence: {
          runId: input.sourcingRunId,
          jobRunId,
          attemptId: `00000000-0000-4000-8000-${String(100 + reservations).padStart(12, "0")}`,
          permitId,
          expectedGeneration: input.expectedGeneration,
          claimToken: `synthetic_claim_token_${reservations}`,
          routeOrdinal: input.routeOrdinal,
        },
        leaseExpiresAt: new Date(clock.now + 120_000).toISOString(),
        maxCreditsMilli: 3_000,
        request,
        requestHash: "a".repeat(64),
      };
    },
    markSourcingSearchAttemptCalling: async () => ({ outcome: "calling" }),
    settleSourcingSearchAttempt: async ({ result }) => {
      if (result.metadata.retryAfterMs !== null)
        gate.cooldownUntil = Math.max(
          gate.cooldownUntil,
          clock.now + result.metadata.retryAfterMs,
        );
      return result.outcome === "accepted"
        ? { outcome: "receipt_stored", acceptedCount: 0, quarantinedCount: 0 }
        : { outcome: "refused" };
    },
  };
  let call = 0;
  const fetchApi = vi.fn<typeof fetch>(async () => {
    const remaining = remainingByCall[call] ?? null;
    call += 1;
    return new Response(JSON.stringify({ profiles: [], total_count: 24_629 }), {
      headers: {
        "content-type": "application/json",
        "x-credits-used": "0.030",
        "x-ratelimit-limit": "30",
        "x-ratelimit-reset": "60",
        ...(remaining === null ? {} : { "x-ratelimit-remaining": remaining }),
      },
    });
  });
  const provider = createCrustProfessionalSearch({
    apiKey: "synthetic-key",
    fetchApi,
    now: () => clock.now,
    random: () => 0,
  });
  const route = (routeOrdinal: number): Promise<ExecuteSourcingSearchResult> =>
    executeSourcingSearch(
      { store, provider },
      {
        sourcingRunId: runId,
        expectedGeneration: 1,
        routeOrdinal,
        correlationId: "synthetic-correlation",
      },
      { now: () => new Date(clock.now) },
    );
  return { clock, fetchApi, route };
}

describe("Search admission after a Crust rate-window reset", () => {
  it("admits back-to-back routes while requests remain in the window", async () => {
    const search = pacedSearch(["29", "28", "27"]);
    for (const routeOrdinal of [0, 1, 2]) {
      expect(await search.route(routeOrdinal)).toMatchObject({
        outcome: "receipt_stored",
      });
      // Only the reviewed Search spacing separates the routes, not the
      // 60-second reset every answer carries.
      search.clock.now += searchSpacingMs;
    }
    expect(search.fetchApi).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["spent", "0"],
    ["unreported", null],
  ])(
    "holds the next admission for the reset once the window is %s",
    async (_window, remaining) => {
      const search = pacedSearch([remaining, "29"]);
      expect(await search.route(0)).toMatchObject({
        outcome: "receipt_stored",
      });
      search.clock.now += searchSpacingMs;
      expect(await search.route(1)).toEqual({ outcome: "rate_wait" });
      search.clock.now += 60_000 - searchSpacingMs;
      expect(await search.route(1)).toMatchObject({
        outcome: "receipt_stored",
      });
      expect(search.fetchApi).toHaveBeenCalledTimes(2);
    },
  );
});
