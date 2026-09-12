import { describe, expect, it, vi } from "vitest";

import {
  parseRequestCandidateEnrichmentResult,
  requestCandidateEnrichment,
  type RequestCandidateEnrichmentCommand,
} from "../src/sourcing-enrichment-request.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const command: RequestCandidateEnrichmentCommand = Object.freeze({
  actorAuthUserId: id("1"),
  actorMemberId: id("2"),
  correlationId: id("3"),
  expectedPriceMilliCredits: 3_000,
  expectedScoringReservationMilliUsd: 176,
  idempotencyKey: id("4"),
  resultId: id("5"),
  roleId: id("6"),
  runId: id("7"),
});

describe("requestCandidateEnrichment", () => {
  it("returns the persisted enrichment identity for a requested or replayed request", async () => {
    const store = {
      requestCandidateEnrichment: vi.fn().mockResolvedValue({
        completionRevision: 2,
        enrichmentWorkItemId: id("8"),
        generation: 1,
        outcome: "requested",
        schemaVersion: 1,
      }),
    };
    await expect(requestCandidateEnrichment(store, command)).resolves.toEqual({
      enrichment: {
        completionRevision: 2,
        enrichmentWorkItemId: id("8"),
        generation: 1,
      },
      ok: true,
      outcome: "requested",
    });
    expect(store.requestCandidateEnrichment).toHaveBeenCalledWith(command);
  });

  it.each([
    [
      "already_enriched",
      "sourcing_enrichment_request_already_enriched",
      "conflict",
    ],
    ["forbidden", "sourcing_enrichment_request_forbidden", "forbidden"],
    [
      "idempotency_conflict",
      "sourcing_enrichment_request_idempotency_conflict",
      "conflict",
    ],
    ["in_progress", "sourcing_enrichment_request_in_progress", "conflict"],
    ["inactive", "sourcing_enrichment_request_inactive", "conflict"],
    ["not_eligible", "sourcing_enrichment_request_not_eligible", "conflict"],
    ["not_found", "sourcing_enrichment_request_not_found", "not_found"],
    ["not_latest", "sourcing_enrichment_request_not_latest", "conflict"],
    [
      "policy_unavailable",
      "sourcing_enrichment_request_policy_unavailable",
      "unavailable",
    ],
    ["price_changed", "sourcing_enrichment_request_price_changed", "conflict"],
    [
      "replacement_exhausted",
      "sourcing_enrichment_request_replacement_exhausted",
      "conflict",
    ],
    ["run_active", "sourcing_enrichment_request_run_active", "conflict"],
    ["suppressed", "sourcing_enrichment_request_suppressed", "conflict"],
  ] as const)("maps %s to a closed error", async (outcome, code, kind) => {
    const result = await requestCandidateEnrichment(
      {
        requestCandidateEnrichment: vi
          .fn()
          .mockResolvedValue({ outcome, schemaVersion: 1 }),
      },
      command,
    );
    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it("refuses invalid commands before the store and never trusts a client price shape", async () => {
    const store = { requestCandidateEnrichment: vi.fn() };
    for (const invalid of [
      { ...command, expectedPriceMilliCredits: 0 },
      { ...command, expectedScoringReservationMilliUsd: 1.5 },
      { ...command, resultId: "not-a-uuid" },
      { ...command, extra: true },
    ]) {
      await expect(
        requestCandidateEnrichment(
          store,
          invalid as RequestCandidateEnrichmentCommand,
        ),
      ).resolves.toEqual({
        error: {
          code: "sourcing_enrichment_request_invalid_request",
          kind: "validation",
        },
        ok: false,
      });
    }
    expect(store.requestCandidateEnrichment).not.toHaveBeenCalled();
  });

  it("fails closed when the store throws or answers outside the contract", async () => {
    const unavailable = {
      error: {
        code: "sourcing_enrichment_request_unavailable",
        kind: "unavailable",
      },
      ok: false,
    };
    await expect(
      requestCandidateEnrichment(
        { requestCandidateEnrichment: vi.fn().mockRejectedValue(new Error()) },
        command,
      ),
    ).resolves.toEqual(unavailable);
    await expect(
      requestCandidateEnrichment(
        {
          requestCandidateEnrichment: vi
            .fn()
            .mockResolvedValue({ outcome: "requested", schemaVersion: 1 }),
        },
        command,
      ),
    ).resolves.toEqual(unavailable);
  });

  it("parses only the closed database answer", () => {
    expect(
      parseRequestCandidateEnrichmentResult({
        outcome: "run_active",
        schemaVersion: 1,
      }),
    ).toEqual({ outcome: "run_active", schemaVersion: 1 });
    expect(() =>
      parseRequestCandidateEnrichmentResult({
        outcome: "run_active",
        schemaVersion: 1,
        detail: "leak",
      }),
    ).toThrow();
    expect(() =>
      parseRequestCandidateEnrichmentResult({
        completionRevision: 2,
        enrichmentWorkItemId: id("8"),
        generation: 3,
        outcome: "requested",
        schemaVersion: 1,
      }),
    ).toThrow();
  });
});
