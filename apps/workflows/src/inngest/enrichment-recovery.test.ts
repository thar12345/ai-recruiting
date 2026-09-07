import { describe, expect, it } from "vitest";
import type { EnrichmentDeliveryReservation } from "@provena/application";
import {
  enrichmentFixture,
  enrichmentSteps,
  enrichmentTestId,
} from "../test/enrichment-delivery-fixture";
import { recoverEnrichmentDeliveries } from "./enrichment-recovery";

describe("enrichment reconciliation recovery", () => {
  it("processes the two independent 100-entry scans completely in returned order", async () => {
    const f = enrichmentFixture(100);
    const s = enrichmentSteps();
    const parentDeliveries: EnrichmentDeliveryReservation[] = Array.from(
      { length: 100 },
      (_, n) => ({
        target: {
          kind: "parent",
          batchId: enrichmentTestId(3000 + n),
          generation: 0,
          requestOutboxId: enrichmentTestId(4000 + n),
        },
        deliveryOrdinal: 1,
        correlationId: f.correlationId,
      }),
    );
    const childDeliveries = f.items.map((target) => ({
      target,
      deliveryOrdinal: 2,
      correlationId: f.correlationId,
    }));
    f.database.recoverEnrichmentWork.mockResolvedValue({
      batchesExamined: 100,
      workItemsExamined: 100,
      parentDeliveries,
      childDeliveries,
    });
    // Missing parent intent is a refusal, never an excuse to skip the child scan.
    f.database.loadEnrichmentIntent.mockResolvedValue({ outcome: "not_found" });
    const result = await recoverEnrichmentDeliveries(
      f.database,
      s.steps,
      f.correlationId,
    );
    expect(result).toEqual({
      outcome: "completed",
      batchesExamined: 100,
      workItemsExamined: 100,
      acknowledged: 100,
      acceptedAckUnknown: 0,
      stale: 100,
      unavailable: 0,
    });
    expect(f.database.recoverEnrichmentWork).toHaveBeenCalledExactlyOnceWith({
      batchLimit: 100,
      workItemLimit: 100,
      correlationId: f.correlationId,
    });
    expect(
      f.database.reserveEnrichmentDelivery.mock.calls.map(
        ([command]) => command.target,
      ),
    ).toEqual(
      [...parentDeliveries, ...childDeliveries].map((item) => item.target),
    );
    expect(s.events).toHaveLength(100);
  });

  it("uses only the persisted successor ordinal/correlation for a claimed cooldown wake", async () => {
    const f = enrichmentFixture(2);
    const s = enrichmentSteps();
    const successorCorrelation = enrichmentTestId(800);
    const reservations = f.items.map((target) => ({
      target,
      deliveryOrdinal: 1,
      correlationId: successorCorrelation,
    }));
    // Actual ack-present/absent claims and zero recovery/ambiguity debit are
    // asserted by M4 suite40. Transport consumes only its canonical result.
    f.database.recoverEnrichmentWork.mockResolvedValue({
      batchesExamined: 0,
      workItemsExamined: 2,
      parentDeliveries: [],
      childDeliveries: reservations,
    });
    expect(
      await recoverEnrichmentDeliveries(f.database, s.steps, f.correlationId),
    ).toMatchObject({ acknowledged: 2 });
    expect(
      f.database.reserveEnrichmentDelivery.mock.calls.map(
        ([command]) => command,
      ),
    ).toEqual(
      reservations.map((reservation) => ({
        target: reservation.target,
        expectedDeliveryOrdinal: 1,
        correlationId: successorCorrelation,
      })),
    );
    expect(s.events.every((event) => event.id.endsWith(":1"))).toBe(true);
    expect(
      s.events.every(
        (event) => event.data.correlationId === successorCorrelation,
      ),
    ).toBe(true);
  });

  it("does not redispatch processing/ambiguous owners or exhausted redrives omitted by SQL", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    f.database.recoverEnrichmentWork.mockResolvedValue({
      batchesExamined: 10,
      workItemsExamined: 100,
      parentDeliveries: [],
      childDeliveries: [],
    });
    expect(
      await recoverEnrichmentDeliveries(f.database, s.steps, f.correlationId),
    ).toMatchObject({
      outcome: "completed",
      workItemsExamined: 100,
      acknowledged: 0,
    });
    expect(f.database.reserveEnrichmentDelivery).not.toHaveBeenCalled();
    expect(f.database.registerEnrichmentWork).not.toHaveBeenCalled();
    expect(f.database.haltEnrichmentBatch).not.toHaveBeenCalled();
    expect(s.events).toEqual([]);
  });

  it("continues recovery after one unavailable child transport", async () => {
    const f = enrichmentFixture(2);
    const s = enrichmentSteps();
    f.database.recoverEnrichmentWork.mockResolvedValue({
      batchesExamined: 0,
      workItemsExamined: 2,
      parentDeliveries: [],
      childDeliveries: f.items.map((target) => ({
        target,
        deliveryOrdinal: 2,
        correlationId: f.correlationId,
      })),
    });
    s.steps.sendEvent.mockRejectedValueOnce(new Error("lost handoff"));
    expect(
      await recoverEnrichmentDeliveries(f.database, s.steps, f.correlationId),
    ).toMatchObject({ acknowledged: 1, unavailable: 1 });
  });

  it.each([
    null,
    {},
    {
      batchesExamined: 101,
      workItemsExamined: 0,
      parentDeliveries: [],
      childDeliveries: [],
    },
  ])("contains malformed recovery output %j", async (malformed) => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    s.steps.run.mockResolvedValueOnce(malformed);
    expect(
      await recoverEnrichmentDeliveries(f.database, s.steps, f.correlationId),
    ).toMatchObject({ outcome: "unavailable" });
    expect(s.events).toEqual([]);
  });

  it("persists a safe unavailable result rather than raw database errors", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    f.database.recoverEnrichmentWork.mockRejectedValue(
      new Error("private database details"),
    );
    expect(
      await recoverEnrichmentDeliveries(f.database, s.steps, f.correlationId),
    ).toMatchObject({ outcome: "unavailable" });
    expect(JSON.stringify([...s.persisted.values()])).not.toContain("private");
  });
});
