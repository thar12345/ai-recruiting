import { describe, expect, it } from "vitest";
import {
  enrichmentDeliveryId,
  parseAcknowledgeEnrichmentDeliveryResult,
  parseEnrichmentDeliveryCommand,
  parseEnrichmentDeliveryReservation,
  parseEnrichmentDeliveryTarget,
  parseEnrichmentPublicationIntent,
  parseRecoverEnrichmentWorkCommand,
  parseRecoverEnrichmentWorkResult,
  parseReserveEnrichmentDeliveryResult,
  type EnrichmentDeliveryReservation,
} from "../src/index.ts";
import { ids, initialIntent } from "./enrichment-work-support.ts";

describe("M2 canonical publication evidence shape", () => {
  it("retains the exact existing event envelope without adding a generation field", () => {
    expect(parseEnrichmentPublicationIntent(initialIntent())).toEqual(
      initialIntent(),
    );
    expect(
      parseEnrichmentPublicationIntent({
        ...initialIntent(),
        envelope: { ...initialIntent().envelope, generation: 0 },
      }),
    ).toBeNull();
    expect(
      parseEnrichmentPublicationIntent({
        ...initialIntent(),
        envelope: {
          ...initialIntent().envelope,
          email: "synthetic@example.test",
        },
      }),
    ).toBeNull();
  });
  it.each([
    { aggregateId: ids.role },
    { eventType: "provena/sending.setup.requested.v1" },
    { aggregateType: "campaign" },
    { idempotencyKey: "invented-initial" },
    { generation: 1 },
    { retryIdempotencyKey: "retry" },
    { requestOutboxId: ids.role },
  ])("rejects mismatched immutable initial intent fields %#", (change) => {
    expect(
      parseEnrichmentPublicationIntent({ ...initialIntent(), ...change }),
    ).toBeNull();
  });
  it.each([
    { outboxEventId: null },
    { recordId: ids.role },
    { companyId: null },
    { roleId: null },
    { candidacyId: ids.membership },
    { causationId: ids.outbox },
    { schemaVersion: 2 },
  ])("rejects missing or contradictory initial event fields %#", (change) => {
    expect(
      parseEnrichmentPublicationIntent({
        ...initialIntent(),
        envelope: { ...initialIntent().envelope, ...change },
      }),
    ).toBeNull();
  });
  it("a later generation binds to the exact stored Retry key, never a fabricated initial event", () => {
    const intent = {
      ...initialIntent(),
      generation: 2,
      retryIdempotencyKey: "synthetic-retry",
      idempotencyKey: `publication.enrich.requested.v1:${ids.batch}:retry:synthetic-retry`,
      envelope: { ...initialIntent().envelope, causationId: ids.batch },
    };
    expect(parseEnrichmentPublicationIntent(intent)).toEqual(intent);
    expect(
      parseEnrichmentPublicationIntent({
        ...intent,
        retryIdempotencyKey: "different",
      }),
    ).toBeNull();
    expect(
      parseEnrichmentPublicationIntent({ ...intent, generation: 0 }),
    ).toBeNull();
  });
  it("does not claim a shape check proves database Company/Role authorization", () => {
    const shaped = {
      ...initialIntent(),
      envelope: { ...initialIntent().envelope, companyId: ids.role },
    };
    // M4 must compare these IDs with the locked batch's actual Company/Role.
    expect(parseEnrichmentPublicationIntent(shaped)).toEqual(shaped);
  });
});

describe("durable parent/child delivery contracts", () => {
  const parent: EnrichmentDeliveryReservation = {
    target: {
      kind: "parent",
      batchId: ids.batch,
      generation: 0,
      requestOutboxId: ids.outbox,
    },
    deliveryOrdinal: 0,
    correlationId: ids.correlation,
  };
  const child: EnrichmentDeliveryReservation = {
    target: {
      kind: "child",
      workItemId: ids.work,
      membershipId: ids.membership,
      generation: 0,
      requestOutboxId: ids.outbox,
    },
    deliveryOrdinal: 0,
    correlationId: ids.correlation,
  };

  it.each([parent, child])(
    "stable transport replay preserves ordinal and identifiers %#",
    (reservation) => {
      expect(parseEnrichmentDeliveryReservation(reservation)).toEqual(
        reservation,
      );
      expect(enrichmentDeliveryId(reservation)).toBe(
        enrichmentDeliveryId({ ...reservation }),
      );
      const keys = [0, 1, 2].map((deliveryOrdinal) =>
        enrichmentDeliveryId({ ...reservation, deliveryOrdinal }),
      );
      expect(new Set(keys).size).toBe(3);
      expect(
        enrichmentDeliveryId({
          ...reservation,
          target: { ...reservation.target, generation: 1 },
        }),
      ).not.toBe(keys[0]);
      expect(
        enrichmentDeliveryId({
          ...reservation,
          target: { ...reservation.target, requestOutboxId: ids.role },
        }),
      ).not.toBe(keys[0]);
      expect(
        enrichmentDeliveryId({ ...reservation, correlationId: ids.role }),
      ).toBe(keys[0]);
    },
  );
  it("parent and child identity namespaces differ, and event IDs expose no profile data", () => {
    expect(enrichmentDeliveryId(parent)).not.toBe(enrichmentDeliveryId(child));
    expect(enrichmentDeliveryId(child)).not.toMatch(/example|linkedin|@/);
    expect(
      parseEnrichmentDeliveryTarget({
        ...child.target,
        profileUrl: "https://linkedin.com/in/synthetic",
      }),
    ).toBeNull();
  });
  it("reservation and acknowledgement carry exact generation/request/ordinal expectations", () => {
    const command = {
      target: parent.target,
      expectedDeliveryOrdinal: 2,
      correlationId: ids.correlation,
    };
    expect(parseEnrichmentDeliveryCommand(command)).toEqual(command);
    expect(
      parseEnrichmentDeliveryCommand({ ...command, incrementOrdinal: true }),
    ).toBeNull();
    expect(
      parseEnrichmentDeliveryCommand({
        ...command,
        expectedDeliveryOrdinal: -1,
      }),
    ).toBeNull();
    expect(
      parseReserveEnrichmentDeliveryResult({
        outcome: "reserved",
        reservation: parent,
      }),
    ).not.toBeNull();
    expect(
      parseAcknowledgeEnrichmentDeliveryResult({ outcome: "acknowledged" }),
    ).toEqual({ outcome: "acknowledged" });
    expect(
      parseAcknowledgeEnrichmentDeliveryResult({
        outcome: "acknowledged",
        called: true,
      }),
    ).toBeNull();
  });
  it("zero-work parent recovery remains an independent bounded result", () => {
    const recovered = {
      batchesExamined: 1,
      workItemsExamined: 0,
      parentDeliveries: [parent],
      childDeliveries: [],
    };
    expect(parseRecoverEnrichmentWorkResult(recovered)).toEqual(recovered);
    expect(
      parseRecoverEnrichmentWorkCommand({
        batchLimit: 100,
        workItemLimit: 100,
        correlationId: ids.correlation,
      }),
    ).not.toBeNull();
    expect(
      parseRecoverEnrichmentWorkCommand({
        batchLimit: 101,
        workItemLimit: 100,
        correlationId: ids.correlation,
      }),
    ).toBeNull();
    expect(
      parseRecoverEnrichmentWorkCommand({
        batchLimit: 100,
        workItemLimit: 0,
        correlationId: ids.correlation,
      }),
    ).toBeNull();
  });
  it("rejects duplicate/wrong-scope/unbounded delivery observations", () => {
    const recovered = {
      batchesExamined: 1,
      workItemsExamined: 1,
      parentDeliveries: [parent],
      childDeliveries: [child],
    };
    expect(parseRecoverEnrichmentWorkResult(recovered)).toEqual(recovered);
    for (const change of [
      { batchesExamined: 101 },
      { workItemsExamined: 101 },
      { parentDeliveries: [child] },
      { childDeliveries: [parent] },
      { batchesExamined: 2, parentDeliveries: [parent, parent] },
      {
        workItemsExamined: 2,
        childDeliveries: [child, { ...child, deliveryOrdinal: 1 }],
      },
    ])
      expect(
        parseRecoverEnrichmentWorkResult({ ...recovered, ...change }),
      ).toBeNull();
  });
});
