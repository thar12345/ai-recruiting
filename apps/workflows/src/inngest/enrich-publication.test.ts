import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { ContactEnrichmentDiscoveryErrorCode } from "@provena/application";
import {
  enrichmentFixture,
  enrichmentSteps,
  enrichmentTestId,
} from "../test/enrichment-delivery-fixture";
import {
  createEnrichPublication,
  enrichPublication,
} from "./enrich-publication";

describe("publication enrichment fanout", () => {
  it("reloads the exact intent and registers before bounded discovery and IDs-only fanout", async () => {
    const f = enrichmentFixture(2, 4);
    const s = enrichmentSteps();
    const result = await enrichPublication(
      f.database,
      s.steps,
      f.envelope,
      f.discovery,
      () => new Date("2026-09-07T12:00:00.000Z"),
    );
    expect(result).toMatchObject({
      outcome: "completed",
      workItemCount: 2,
      acknowledged: 2,
    });
    expect(f.database.registerEnrichmentWork).toHaveBeenCalledWith({
      batchId: f.batchId,
      requestOutboxId: f.requestOutboxId,
      generation: 4,
    });
    expect(f.discovery.discover).toHaveBeenCalledWith({
      correlationId: f.correlationId,
      deadline: new Date("2026-09-07T12:00:10.000Z"),
    });
    expect(
      f.database.registerEnrichmentWork.mock.invocationCallOrder[0],
    ).toBeLessThan(f.discovery.discover.mock.invocationCallOrder[0] ?? 0);
    expect(s.events.map((event) => event.data)).toEqual(
      f.items.map((item) => ({
        schemaVersion: 1,
        workItemId: item.workItemId,
        membershipId: item.membershipId,
        generation: 4,
        requestOutboxId: item.requestOutboxId,
        deliveryOrdinal: 0,
        correlationId: f.correlationId,
      })),
    );
    expect(
      [...s.persisted.values()].some((value) =>
        /requestId|httpStatus|receipts|profileUrl/.test(JSON.stringify(value)),
      ),
    ).toBe(false);
  });

  it("fans out all 500 explicit members in five pages and at most 521 durable steps", async () => {
    const f = enrichmentFixture(500);
    const s = enrichmentSteps();
    const result = await enrichPublication(
      f.database,
      s.steps,
      f.envelope,
      f.discovery,
    );
    expect(result).toMatchObject({
      outcome: "completed",
      workItemCount: 500,
      acknowledged: 500,
    });
    expect(f.database.listEnrichmentWork).toHaveBeenCalledTimes(5);
    expect(
      s.steps.run.mock.calls.length + s.steps.sendEvent.mock.calls.length,
    ).toBe(521);
    expect(new Set(s.events.map((event) => event.id)).size).toBe(500);
    expect(s.events.map((event) => event.data)).toHaveLength(500);
  });

  it("finishes a canonical zero-work batch without discovery or invented children", async () => {
    const f = enrichmentFixture(0);
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "completed", workItemCount: 0 });
    expect(f.discovery.discover).not.toHaveBeenCalled();
    expect(f.database.listEnrichmentWork).not.toHaveBeenCalled();
    expect(s.events).toEqual([]);
  });

  it.each([null, {}, { profileUrl: "https://example.invalid/private" }])(
    "refuses an invalid event before any database work: %j",
    async (event) => {
      const f = enrichmentFixture();
      expect(
        await enrichPublication(
          f.database,
          enrichmentSteps().steps,
          event,
          f.discovery,
        ),
      ).toMatchObject({ outcome: "unavailable" });
      expect(f.database.loadEnrichmentIntent).not.toHaveBeenCalled();
    },
  );

  it.each([
    "recordId",
    "outboxEventId",
    "companyId",
    "roleId",
    "correlationId",
    "causationId",
  ])("refuses a substituted canonical %s", async (key) => {
    const f = enrichmentFixture();
    const s = enrichmentSteps();
    expect(
      await enrichPublication(
        f.database,
        s.steps,
        { ...f.envelope, [key]: enrichmentTestId(900) },
        f.discovery,
      ),
    ).toMatchObject({ outcome: "unavailable" });
    expect(f.database.registerEnrichmentWork).not.toHaveBeenCalled();
    expect(s.events).toEqual([]);
  });

  it.each(["not_found", "stale_generation", "unavailable"] as const)(
    "does not register missing or old canonical intent: %s",
    async (outcome) => {
      const f = enrichmentFixture();
      f.database.loadEnrichmentIntent.mockResolvedValue({ outcome });
      expect(
        await enrichPublication(
          f.database,
          enrichmentSteps().steps,
          f.envelope,
          f.discovery,
        ),
      ).toMatchObject({
        outcome: outcome === "unavailable" ? "unavailable" : "stale",
      });
      expect(f.database.registerEnrichmentWork).not.toHaveBeenCalled();
    },
  );

  it.each([501, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "refuses incoherent registration count %s",
    async (count) => {
      const f = enrichmentFixture();
      f.database.registerEnrichmentWork.mockResolvedValue({
        outcome: "registered",
        batchId: f.batchId,
        requestOutboxId: f.requestOutboxId,
        generation: 0,
        workItemCount: count,
      });
      expect(
        await enrichPublication(
          f.database,
          enrichmentSteps().steps,
          f.envelope,
          f.discovery,
        ),
      ).toMatchObject({ outcome: "unavailable" });
      expect(f.discovery.discover).not.toHaveBeenCalled();
    },
  );

  const halts: ContactEnrichmentDiscoveryErrorCode[] = [
    "provider_not_configured",
    "provider_authentication_failed",
    "provider_not_entitled",
    "provider_credits_exhausted",
    "provider_discovery_billed",
  ];
  it.each(halts)(
    "persists definitive %s without fanout or attempts",
    async (errorCode) => {
      const f = enrichmentFixture();
      const s = enrichmentSteps();
      f.discovery.discover.mockResolvedValue({
        outcome: "failed",
        errorCode,
        observedAccess: null,
        creditsRemaining: null,
        receipts:
          errorCode === "provider_discovery_billed"
            ? [
                {
                  endpoint: "permissions",
                  httpStatus: 200,
                  metadata: {
                    creditsUsed: 1.25,
                    requestId: null,
                    retryAfterMs: null,
                    rateRemaining: null,
                  },
                },
              ]
            : [],
      });
      expect(
        await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
      ).toMatchObject({ outcome: "held" });
      expect(f.database.haltEnrichmentBatch).toHaveBeenCalledWith({
        batchId: f.batchId,
        expectedGeneration: 0,
        errorCode,
        correlationId: f.correlationId,
      });
      expect(s.events).toEqual([]);
    },
  );

  it.each([
    "provider_rate_limited",
    "provider_unavailable",
    "provider_timeout",
  ] as const)(
    "defers transient %s with no paid work or automatic hold clearance",
    async (errorCode) => {
      const f = enrichmentFixture();
      f.discovery.discover.mockResolvedValue({
        outcome: "failed",
        errorCode,
        observedAccess: null,
        creditsRemaining: null,
        receipts: [],
      });
      expect(
        await enrichPublication(
          f.database,
          enrichmentSteps().steps,
          f.envelope,
          f.discovery,
        ),
      ).toMatchObject({ outcome: "deferred" });
      expect(f.database.haltEnrichmentBatch).not.toHaveBeenCalled();
      expect(f.database.reserveEnrichmentDelivery).not.toHaveBeenCalled();
    },
  );

  it("records disconnected and holds the batch when no discovery provider is configured", async () => {
    const f = enrichmentFixture();
    expect(
      await enrichPublication(f.database, enrichmentSteps().steps, f.envelope),
    ).toMatchObject({ outcome: "held" });
    expect(f.database.haltEnrichmentBatch).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_not_configured" }),
    );
  });

  it("honors a zero balance preserved alongside a transient discovery failure", async () => {
    const f = enrichmentFixture();
    f.discovery.discover.mockResolvedValue({
      outcome: "failed",
      errorCode: "provider_timeout",
      observedAccess: null,
      creditsRemaining: 0,
      receipts: [],
    });
    expect(
      await enrichPublication(
        f.database,
        enrichmentSteps().steps,
        f.envelope,
        f.discovery,
      ),
    ).toMatchObject({ outcome: "held" });
    expect(f.database.haltEnrichmentBatch).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_credits_exhausted" }),
    );
  });

  it.each([0, null])(
    "treats available credits %s truthfully",
    async (creditsRemaining) => {
      const f = enrichmentFixture();
      f.discovery.discover.mockResolvedValue({
        outcome: "available",
        value: {
          personalEmailGranted: true,
          personalEmailStatusGranted: true,
          creditsRemaining,
          effectiveRateLimitRpm: null,
          tokenLimitRpm: null,
        },
        receipts: [
          {
            endpoint: "permissions",
            httpStatus: 200,
            metadata: {
              creditsUsed: null,
              requestId: null,
              retryAfterMs: null,
              rateRemaining: null,
            },
          },
          {
            endpoint: "credits",
            httpStatus: 200,
            metadata: {
              creditsUsed: null,
              requestId: null,
              retryAfterMs: null,
              rateRemaining: null,
            },
          },
        ],
      });
      expect(
        await enrichPublication(
          f.database,
          enrichmentSteps().steps,
          f.envelope,
          f.discovery,
        ),
      ).toMatchObject({
        outcome: creditsRemaining === 0 ? "held" : "completed",
      });
    },
  );

  it("retains billed discovery evidence even if an adapter incorrectly says available", async () => {
    const f = enrichmentFixture();
    f.discovery.discover.mockResolvedValue({
      outcome: "available",
      value: {
        personalEmailGranted: true,
        personalEmailStatusGranted: true,
        creditsRemaining: 10,
        effectiveRateLimitRpm: 10,
        tokenLimitRpm: null,
      },
      receipts: [
        {
          endpoint: "permissions",
          httpStatus: 200,
          metadata: {
            creditsUsed: 1,
            requestId: "synthetic-secret-request",
            retryAfterMs: null,
            rateRemaining: null,
          },
        },
      ],
    });
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "held" });
    expect(f.database.haltEnrichmentBatch).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_discovery_billed" }),
    );
    expect(JSON.stringify([...s.persisted.values()])).not.toContain(
      "synthetic-secret-request",
    );
  });

  it("contains raw discovery exceptions and preserves pending work", async () => {
    const f = enrichmentFixture();
    f.discovery.discover.mockRejectedValue(
      new Error("synthetic credential material"),
    );
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "deferred" });
    expect(JSON.stringify([...s.persisted.values()])).not.toContain(
      "credential",
    );
  });

  it("does not clear a prior account/lifecycle hold when a healthy probe returns", async () => {
    const f = enrichmentFixture();
    f.database.reserveEnrichmentDelivery.mockResolvedValue({
      outcome: "stale",
    });
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "completed", stale: 1, acknowledged: 0 });
    expect(f.database.haltEnrichmentBatch).not.toHaveBeenCalled();
    expect(s.events).toEqual([]);
  });

  it("loads all pages before rejecting a duplicate membership across page boundaries", async () => {
    const f = enrichmentFixture(101);
    const first = f.items[0];
    const last = f.items[100];
    if (!first || !last) throw new Error("fixture_missing");
    f.items[100] = { ...last, membershipId: first.membershipId };
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "unavailable" });
    expect(f.database.listEnrichmentWork).toHaveBeenCalledTimes(2);
    expect(s.events).toEqual([]);
  });

  it("rejects a changed generation on a later page without partial fanout", async () => {
    const f = enrichmentFixture(101);
    f.database.listEnrichmentWork
      .mockImplementationOnce(async () => ({
        outcome: "available",
        batchId: f.batchId,
        requestOutboxId: f.requestOutboxId,
        generation: 0,
        items: f.items.slice(0, 100),
        nextWorkItemId: f.items[99]?.workItemId ?? null,
      }))
      .mockResolvedValueOnce({ outcome: "stale_generation" });
    const s = enrichmentSteps();
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "stale" });
    expect(s.events).toEqual([]);
  });

  it("continues another child after transport failure, leaving lost fanout to SQL recovery", async () => {
    const f = enrichmentFixture(2);
    const s = enrichmentSteps();
    s.steps.sendEvent.mockRejectedValueOnce(new Error("transport unavailable"));
    expect(
      await enrichPublication(f.database, s.steps, f.envelope, f.discovery),
    ).toMatchObject({ outcome: "completed", acknowledged: 1, unavailable: 1 });
    expect(f.database.acknowledgeEnrichmentDelivery).toHaveBeenCalledTimes(1);
    expect(f.database.recoverEnrichmentWork).not.toHaveBeenCalled();
  });

  it("reuses retained SDK steps on transport replay without reprobing or resending", async () => {
    const f = enrichmentFixture();
    const s = enrichmentSteps(true);
    f.database.acknowledgeEnrichmentDelivery.mockRejectedValue(
      new Error("ack response lost"),
    );
    const first = await enrichPublication(
      f.database,
      s.steps,
      f.envelope,
      f.discovery,
    );
    const second = await enrichPublication(
      f.database,
      s.steps,
      f.envelope,
      f.discovery,
    );
    expect(first).toEqual(second);
    expect(first).toMatchObject({ acceptedAckUnknown: 1, acknowledged: 0 });
    expect(s.events).toHaveLength(1);
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(f.database.reserveEnrichmentDelivery).toHaveBeenCalledTimes(1);
  });

  it("uses the real SDK worker without a public/provider activation", async () => {
    const f = enrichmentFixture();
    const fn = createEnrichPublication(
      new Inngest({ id: "enrichment-parent-test", isDev: true }),
      f.database,
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { name: "provena/publication.enrich.requested.v1", data: f.envelope },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "held" });
    expect(f.database.haltEnrichmentBatch).toHaveBeenCalledTimes(1);
  });

  it("executes SDK fanout and acknowledgement with each network handoff mocked by exact step id", async () => {
    const f = enrichmentFixture(2);
    const client = new Inngest({
      id: "enrichment-parent-transport-test",
      isDev: true,
    });
    const fn = createEnrichPublication(client, f.database, f.discovery);
    const handoffs = f.items.map((item) => {
      const id = `enrichment:child:${item.workItemId}:0:${f.requestOutboxId}:0`;
      return { id: `send-${id}`, handler: vi.fn(() => ({ ids: [id] })) };
    });
    const result = await new InngestTestEngine({
      function: fn,
      steps: handoffs,
    }).execute({
      events: [
        { name: "provena/publication.enrich.requested.v1", data: f.envelope },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      acknowledged: 2,
    });
    expect(f.database.registerEnrichmentWork).toHaveBeenCalledTimes(1);
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(f.database.reserveEnrichmentDelivery).toHaveBeenCalledTimes(2);
    expect(f.database.acknowledgeEnrichmentDelivery).toHaveBeenCalledTimes(2);
  });
  for (const mode of ["billing", "settlement"] as const) {
    function failedPersistenceFixture() {
      const f = enrichmentFixture(1);
      if (mode === "billing") {
        f.discovery.discover.mockResolvedValue({
          outcome: "failed",
          errorCode: "provider_discovery_billed",
          observedAccess: null,
          creditsRemaining: null,
          receipts: [
            {
              endpoint: "permissions",
              httpStatus: 200,
              metadata: {
                creditsUsed: 1.25,
                requestId: null,
                retryAfterMs: null,
                rateRemaining: null,
              },
            },
          ],
        });
        f.database.latchEnrichmentDiscoveryBilling.mockResolvedValueOnce({
          outcome: "unavailable",
        });
      } else {
        f.database.settleEnrichmentDiscoveryProbe.mockResolvedValueOnce({
          outcome: "unavailable",
        });
      }
      return f;
    }
    it(`propagates ${mode} persistence failure and reuses the retained observation on parent replay`, async () => {
      const f = failedPersistenceFixture();
      const s = enrichmentSteps(true);
      await expect(
        enrichPublication(f.database, s.steps, f.envelope, f.discovery),
      ).rejects.toThrow(
        `enrichment_discovery_${mode === "billing" ? "billing" : "settlement"}_unavailable`,
      );
      expect(s.events).toHaveLength(0);
      expect(f.database.haltEnrichmentBatch).not.toHaveBeenCalled();
      const result = await enrichPublication(
        f.database,
        s.steps,
        f.envelope,
        f.discovery,
      );
      expect(result.outcome).toBe(mode === "billing" ? "held" : "completed");
      expect(f.discovery.discover).toHaveBeenCalledTimes(1);
      expect(f.database.reserveEnrichmentDiscoveryProbe).toHaveBeenCalledTimes(
        1,
      );
      const writes =
        mode === "billing"
          ? f.database.latchEnrichmentDiscoveryBilling
          : f.database.settleEnrichmentDiscoveryProbe;
      expect(writes).toHaveBeenCalledTimes(2);
      expect(writes.mock.calls[0]).toEqual(writes.mock.calls[1]);
      expect(s.events).toHaveLength(mode === "billing" ? 0 : 1);
    });
    it(`retains actual SDK checkpoints across a failed ${mode} persistence step`, async () => {
      const f = failedPersistenceFixture();
      const fn = createEnrichPublication(
        new Inngest({ id: `parent-${mode}-retry`, isDev: true }),
        f.database,
        f.discovery,
      );
      const item = f.items[0]!;
      const id = `enrichment:child:${item.workItemId}:0:${f.requestOutboxId}:0`;
      const replay = inngestCheckpoints({
        function: fn,
        events: [
          { name: "provena/publication.enrich.requested.v1", data: f.envelope },
        ],
        steps: [{ id: `send-${id}`, handler: () => ({ ids: [id] }) }],
      });
      const failed = await replay.run();
      expect(failed.error).toBeDefined();
      expect(failed.result).toBeUndefined();
      expect(f.database.acknowledgeEnrichmentDelivery).not.toHaveBeenCalled();
      const retried = await replay.run();
      expect(retried.error).toBeUndefined();
      expect(retried.result).toMatchObject({
        outcome: mode === "billing" ? "held" : "completed",
      });
      expect(f.discovery.discover).toHaveBeenCalledTimes(1);
      expect(f.database.reserveEnrichmentDiscoveryProbe).toHaveBeenCalledTimes(
        1,
      );
      const writes =
        mode === "billing"
          ? f.database.latchEnrichmentDiscoveryBilling
          : f.database.settleEnrichmentDiscoveryProbe;
      expect(writes).toHaveBeenCalledTimes(2);
      expect(writes.mock.calls[0]).toEqual(writes.mock.calls[1]);
    });
  }
});
