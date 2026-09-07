import { describe, expect, it } from "vitest";
import type {
  EnrichmentDeliveryCommand,
  EnrichmentDeliveryReservation,
} from "@provena/application";
import {
  enrichmentFixture,
  enrichmentSteps,
  enrichmentTestId,
} from "../test/enrichment-delivery-fixture";
import {
  deliverEnrichmentWork,
  deliverInitialEnrichmentPage,
} from "./enrichment-delivery";

function childCommand(): EnrichmentDeliveryCommand {
  const f = enrichmentFixture();
  const target = f.items[0];
  if (!target) throw new Error("fixture_missing");
  return { target, expectedDeliveryOrdinal: 3, correlationId: f.correlationId };
}

describe("durable enrichment transport", () => {
  it("puts the reserved ordinal in both IDs and acknowledges only after transport accepts", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    const command = childCommand();
    expect(await deliverEnrichmentWork(f.database, s.steps, command)).toBe(
      "acknowledged",
    );
    const id = `enrichment:child:${command.target.kind === "child" ? command.target.workItemId : "invalid"}:0:${f.requestOutboxId}:3`;
    expect(s.steps.sendEvent).toHaveBeenCalledWith(
      `send-${id}`,
      expect.objectContaining({
        id,
        data: expect.objectContaining({ deliveryOrdinal: 3 }),
      }),
    );
    expect(f.database.acknowledgeEnrichmentDelivery).toHaveBeenCalledWith(
      command,
    );
    expect(s.steps.sendEvent.mock.invocationCallOrder[0]).toBeLessThan(
      f.database.acknowledgeEnrichmentDelivery.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("preserves the originally reserved correlation after a lost reservation response", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    const command = childCommand();
    const reservedCorrelation = enrichmentTestId(900);
    f.database.reserveEnrichmentDelivery.mockResolvedValue({
      outcome: "reserved",
      reservation: {
        target: command.target,
        deliveryOrdinal: 3,
        correlationId: reservedCorrelation,
      },
    });
    expect(await deliverEnrichmentWork(f.database, s.steps, command)).toBe(
      "acknowledged",
    );
    expect(s.events[0]?.data).toMatchObject({
      correlationId: reservedCorrelation,
    });
    expect(f.database.acknowledgeEnrichmentDelivery).toHaveBeenCalledWith({
      ...command,
      correlationId: reservedCorrelation,
    });
  });

  it("recovers a never-claimed zero-work parent from its exact original outbox envelope", async () => {
    const f = enrichmentFixture(0);
    const s = enrichmentSteps();
    const command: EnrichmentDeliveryCommand = {
      target: {
        kind: "parent",
        batchId: f.batchId,
        generation: 0,
        requestOutboxId: f.requestOutboxId,
      },
      expectedDeliveryOrdinal: 2,
      correlationId: enrichmentTestId(900),
    };
    expect(await deliverEnrichmentWork(f.database, s.steps, command)).toBe(
      "acknowledged",
    );
    expect(s.events).toEqual([
      {
        id: `enrichment:parent:${f.batchId}:0:${f.requestOutboxId}:2`,
        name: "provena/publication.enrich.requested.v1",
        data: f.envelope,
      },
    ]);
    expect(f.database.registerEnrichmentWork).not.toHaveBeenCalled();
    expect(f.database.acknowledgeEnrichmentDelivery).toHaveBeenCalledWith(
      command,
    );
  });

  it.each(["stale", "unavailable"] as const)(
    "does not send refused reservation %s",
    async (outcome) => {
      const f = enrichmentFixture();
      const s = enrichmentSteps();
      f.database.reserveEnrichmentDelivery.mockResolvedValue({ outcome });
      expect(
        await deliverEnrichmentWork(f.database, s.steps, childCommand()),
      ).toBe(outcome);
      expect(s.events).toEqual([]);
      expect(f.database.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
    },
  );

  it.each([
    "generation",
    "requestOutboxId",
    "membershipId",
    "workItemId",
    "deliveryOrdinal",
  ])("refuses a substituted reserved %s", async (field) => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    const command = childCommand();
    const reservation: EnrichmentDeliveryReservation = {
      target: command.target,
      deliveryOrdinal: 3,
      correlationId: f.correlationId,
    };
    const changed =
      field === "deliveryOrdinal"
        ? { ...reservation, deliveryOrdinal: 4 }
        : {
            ...reservation,
            target: {
              ...reservation.target,
              [field]: field === "generation" ? 1 : enrichmentTestId(800),
            },
          };
    s.steps.run.mockResolvedValueOnce({
      outcome: "reserved",
      reservation: changed,
    });
    expect(await deliverEnrichmentWork(f.database, s.steps, command)).toBe(
      "unavailable",
    );
    expect(s.events).toEqual([]);
  });

  it("does not acknowledge a failed or uncertain transport", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    s.steps.sendEvent.mockRejectedValue(new Error("transport response lost"));
    expect(
      await deliverEnrichmentWork(f.database, s.steps, childCommand()),
    ).toBe("unavailable");
    expect(f.database.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
    expect(f.database.recoverEnrichmentWork).not.toHaveBeenCalled();
  });

  it.each(["database", "step"])(
    "reports accepted but unknown acknowledgement after %s failure",
    async (boundary) => {
      const f = enrichmentFixture();
      const s = enrichmentSteps();
      if (boundary === "database")
        f.database.acknowledgeEnrichmentDelivery.mockRejectedValue(
          new Error("private failure"),
        );
      else
        s.steps.run.mockImplementation(async (id, operation) => {
          if (id.startsWith("acknowledge-"))
            throw new Error("step unavailable");
          return operation();
        });
      expect(
        await deliverEnrichmentWork(f.database, s.steps, childCommand()),
      ).toBe("accepted_ack_unknown");
      expect(s.events).toHaveLength(1);
    },
  );

  it("leaves an old acknowledgement stale when recovery already advanced the ordinal", async () => {
    const f = enrichmentFixture();
    f.database.acknowledgeEnrichmentDelivery.mockResolvedValue({
      outcome: "stale",
    });
    expect(
      await deliverEnrichmentWork(
        f.database,
        enrichmentSteps().steps,
        childCommand(),
      ),
    ).toBe("stale");
  });

  it("replays after finite transport dedupe without changing intent or guessing paid state", async () => {
    const f = enrichmentFixture();
    const first = enrichmentSteps();
    const afterRetention = enrichmentSteps();
    const command = childCommand();
    await deliverEnrichmentWork(f.database, first.steps, command);
    await deliverEnrichmentWork(f.database, afterRetention.steps, command);
    expect(first.events).toEqual(afterRetention.events);
    expect(f.database.registerEnrichmentWork).not.toHaveBeenCalled();
    expect(f.database.recoverEnrichmentWork).not.toHaveBeenCalled();
    // Duplicate delivery is permitted; only the actual member/M4 claim can admit.
    expect(f.database.reserveEnrichmentDelivery).toHaveBeenCalledTimes(2);
  });

  it("refuses a stale recovered parent before sending any envelope", async () => {
    const f = enrichmentFixture();
    f.database.loadEnrichmentIntent.mockResolvedValue({
      outcome: "stale_generation",
    });
    const s = enrichmentSteps();
    expect(
      await deliverEnrichmentWork(f.database, s.steps, {
        target: {
          kind: "parent",
          batchId: f.batchId,
          generation: 0,
          requestOutboxId: f.requestOutboxId,
        },
        expectedDeliveryOrdinal: 1,
        correlationId: f.correlationId,
      }),
    ).toBe("stale");
    expect(s.events).toEqual([]);
  });

  it("retains every accepted child when the batched acknowledgement step is lost", async () => {
    const f = enrichmentFixture(2);
    const s = enrichmentSteps();
    s.steps.run.mockImplementation(async (id, operation) => {
      if (id.startsWith("acknowledge-")) throw new Error("lost");
      return operation();
    });
    expect(
      await deliverInitialEnrichmentPage(
        f.database,
        s.steps,
        f.items,
        0,
        f.correlationId,
      ),
    ).toEqual(["accepted_ack_unknown", "accepted_ack_unknown"]);
    expect(s.events).toHaveLength(2);
  });

  it("refuses oversized initial reservation pages without a database call", async () => {
    const f = enrichmentFixture(101);
    const result = await deliverInitialEnrichmentPage(
      f.database,
      enrichmentSteps().steps,
      f.items,
      0,
      f.correlationId,
    );
    expect(result).toHaveLength(101);
    expect(new Set(result)).toEqual(new Set(["unavailable"]));
    expect(f.database.reserveEnrichmentDelivery).not.toHaveBeenCalled();
  });
});
