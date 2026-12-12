import { describe, expect, it, vi } from "vitest";

import {
  loadTalentIntelligencePolicy,
  loadTalentIntelligenceSpend,
  releaseStaleTalentIntelligenceReservations,
  reserveTalentIntelligenceSpend,
  saveTalentIntelligencePolicy,
  settleTalentIntelligenceSpend,
  type TalentIntelligenceReservationResult,
  type TalentIntelligenceSpendLedgerPort,
} from "../../src/index.js";

const request = {
  idempotencyKey: "company-enrichment:7f3c",
  purpose: "company_enrichment",
  amountMicroUsd: 2_000_000,
} as const;

const admitted = {
  outcome: "admitted",
  reservationId: "00000000-0000-4000-8000-000000000001",
  reservedMicroUsd: 2_000_000,
  remainingMicroUsd: 48_000_000,
  releaseAfter: new Date("2026-11-29T12:30:00.000Z"),
  wasReplayed: false,
} as const;

function ledger(): TalentIntelligenceSpendLedgerPort {
  return {
    reserveTalentIntelligenceSpend: vi.fn(async () => admitted),
    settleTalentIntelligenceSpend: vi.fn(async () => ({
      outcome: "settled" as const,
    })),
    releaseStaleTalentIntelligenceReservations: vi.fn(async () => ({
      outcome: "released" as const,
      releasedCount: 3,
    })),
  };
}

describe("reserveTalentIntelligenceSpend", () => {
  it("answers gate_closed without touching the ledger while the gate is closed", async () => {
    const port = ledger();
    const result = await reserveTalentIntelligenceSpend(
      { ledger: port, paidCallsEnabled: false },
      request,
    );
    expect(result).toEqual({ outcome: "gate_closed" });
    expect(port.reserveTalentIntelligenceSpend).not.toHaveBeenCalled();
    expect(port.settleTalentIntelligenceSpend).not.toHaveBeenCalled();
    expect(
      port.releaseStaleTalentIntelligenceReservations,
    ).not.toHaveBeenCalled();
  });

  it("passes the request to the ledger and returns its answer while the gate is open", async () => {
    const port = ledger();
    const result = await reserveTalentIntelligenceSpend(
      { ledger: port, paidCallsEnabled: true },
      request,
    );
    expect(result).toBe(admitted);
    expect(port.reserveTalentIntelligenceSpend).toHaveBeenCalledExactlyOnceWith(
      request,
    );
  });

  it.each<TalentIntelligenceReservationResult>([
    admitted,
    { outcome: "cap_reached", remainingMicroUsd: 1_000_000 },
    {
      outcome: "already_settled",
      reservationId: admitted.reservationId,
      reservedMicroUsd: 2_000_000,
      remainingMicroUsd: 0,
      releaseAfter: admitted.releaseAfter,
    },
    {
      outcome: "released",
      reservationId: admitted.reservationId,
      reservedMicroUsd: 2_000_000,
      remainingMicroUsd: 0,
      releaseAfter: admitted.releaseAfter,
    },
    { outcome: "idempotency_conflict" },
    { outcome: "invalid_request" },
  ])("returns the ledger's $outcome answer unchanged", async (answer) => {
    const port: TalentIntelligenceSpendLedgerPort = {
      ...ledger(),
      reserveTalentIntelligenceSpend: vi.fn(async () => answer),
    };
    await expect(
      reserveTalentIntelligenceSpend(
        { ledger: port, paidCallsEnabled: true },
        request,
      ),
    ).resolves.toBe(answer);
  });

  it("does not catch a ledger failure, so a job retries instead of treating it as a refusal", async () => {
    const failure = new Error("database unavailable");
    const port: TalentIntelligenceSpendLedgerPort = {
      ...ledger(),
      reserveTalentIntelligenceSpend: vi.fn(async () => {
        throw failure;
      }),
    };
    await expect(
      reserveTalentIntelligenceSpend(
        { ledger: port, paidCallsEnabled: true },
        request,
      ),
    ).rejects.toBe(failure);
  });
});

describe("settle and release ignore the gate", () => {
  it("settles through the ledger", async () => {
    const port = ledger();
    const settlement = {
      reservationId: admitted.reservationId,
      outcome: "settled",
      costMicroUsd: 2_500_000,
      costReported: true,
    } as const;
    await expect(
      settleTalentIntelligenceSpend(port, settlement),
    ).resolves.toEqual({
      outcome: "settled",
    });
    expect(port.settleTalentIntelligenceSpend).toHaveBeenCalledExactlyOnceWith(
      settlement,
    );
  });

  it("releases through the ledger", async () => {
    const port = ledger();
    await expect(
      releaseStaleTalentIntelligenceReservations(port, 100),
    ).resolves.toEqual({ outcome: "released", releasedCount: 3 });
    expect(
      port.releaseStaleTalentIntelligenceReservations,
    ).toHaveBeenCalledExactlyOnceWith(100);
  });
});

describe("the Member doors", () => {
  const actor = {
    actorMemberId: "00000000-0000-4000-8000-000000000011",
    actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  } as const;

  it("loads the spend for an actor", async () => {
    const port = {
      loadTalentIntelligenceSpend: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
    };
    await expect(loadTalentIntelligenceSpend(port, actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
    expect(port.loadTalentIntelligenceSpend).toHaveBeenCalledExactlyOnceWith(
      actor,
    );
  });

  it("loads the policy for an actor", async () => {
    const port = {
      loadTalentIntelligencePolicy: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
    };
    await expect(loadTalentIntelligencePolicy(port, actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
    expect(port.loadTalentIntelligencePolicy).toHaveBeenCalledExactlyOnceWith(
      actor,
    );
  });

  it("saves the policy for an actor with the command as given", async () => {
    const command = {
      expectedVersion: 1,
      changes: { daily_cap_micro_usd: 25_000_000 },
      reason: "tighten the cap",
      correlationId: "00000000-0000-4000-8000-000000000091",
    } as const;
    const port = {
      saveTalentIntelligencePolicy: vi.fn(async () => ({
        outcome: "unchanged" as const,
        versionNumber: 1,
        policyVersionId: "00000000-0000-4000-8000-000000000002",
      })),
    };
    await expect(
      saveTalentIntelligencePolicy(port, actor, command),
    ).resolves.toMatchObject({ outcome: "unchanged" });
    expect(port.saveTalentIntelligencePolicy).toHaveBeenCalledExactlyOnceWith(
      actor,
      command,
    );
  });
});
