import { describe, expect, it, vi } from "vitest";

import type { RequestCandidateEnrichmentCommand } from "@provena/application";

import {
  createSourcingEnrichmentRequestRepository,
  type SourcingEnrichmentRequestQueryExecutor,
} from "../src/sourcing-enrichment-request-repository.ts";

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

function executor(result: unknown) {
  return vi.fn(async () => [{ result }]) as unknown as ReturnType<
    typeof vi.fn
  > &
    SourcingEnrichmentRequestQueryExecutor;
}

describe("Sourcing enrichment request repository", () => {
  it("calls the protected command with exact parameter order and parses the answer", async () => {
    const execute = executor({
      completionRevision: 3,
      enrichmentWorkItemId: id("8"),
      generation: 2,
      outcome: "replayed",
      schemaVersion: 1,
    });
    const repository = createSourcingEnrichmentRequestRepository(execute);
    await expect(
      repository.requestCandidateEnrichment(command),
    ).resolves.toEqual({
      completionRevision: 3,
      enrichmentWorkItemId: id("8"),
      generation: 2,
      outcome: "replayed",
      schemaVersion: 1,
    });
    const [strings, ...values] = execute.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join("?")).toContain(
      "private.request_candidate_enrichment(",
    );
    expect(values).toEqual([
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.runId,
      command.resultId,
      command.expectedPriceMilliCredits,
      command.expectedScoringReservationMilliUsd,
      command.idempotencyKey,
      command.correlationId,
    ]);
  });

  it("passes closed refusals through", async () => {
    const repository = createSourcingEnrichmentRequestRepository(
      executor({ outcome: "price_changed", schemaVersion: 1 }),
    );
    await expect(
      repository.requestCandidateEnrichment(command),
    ).resolves.toEqual({ outcome: "price_changed", schemaVersion: 1 });
  });

  it("throws the configured error for malformed rows or answers", async () => {
    const createError = () => new Error("closed");
    for (const execute of [
      vi.fn(async () => []),
      vi.fn(async () => [
        { result: { outcome: "surprise", schemaVersion: 1 } },
      ]),
      vi.fn(async () => [
        { result: { outcome: "run_active", schemaVersion: 1 }, extra: true },
      ]),
    ]) {
      await expect(
        createSourcingEnrichmentRequestRepository(
          execute as unknown as SourcingEnrichmentRequestQueryExecutor,
          createError,
        ).requestCandidateEnrichment(command),
      ).rejects.toThrow("closed");
    }
  });
});
