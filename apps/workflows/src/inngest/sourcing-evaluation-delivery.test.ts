// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import type {
  SourcingEvaluationDeliveryStore,
  SourcingEvaluationDeliveryTarget,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import { deliverSourcingEvaluation } from "./sourcing-evaluation-delivery";

const target: SourcingEvaluationDeliveryTarget = Object.freeze({
  correlationId: testUuid(1),
  deliveryOrdinal: 3,
  generation: 1,
  roleId: testUuid(2),
  sourcingRunId: testUuid(3),
  workItemId: testUuid(4),
});

function store(): SourcingEvaluationDeliveryStore {
  return {
    acknowledgeSourcingEvaluationDelivery: vi.fn(async () => ({
      outcome: "acknowledged" as const,
    })),
    loadSourcingEvaluationDeliveryPage: vi.fn(async () => ({
      outcome: "unavailable" as const,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    reserveSourcingEvaluationDelivery: vi.fn(async (requested) => ({
      outcome: "reserved" as const,
      reservation: requested,
    })),
  };
}

describe("sourcing evaluation delivery", () => {
  it("uses the persisted ordinal in stable step and event identities", async () => {
    const database = store();
    const sendEvent = vi.fn(async () => undefined);
    const steps = {
      run: vi.fn(async (_id: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
      sendEvent,
    };
    await expect(
      deliverSourcingEvaluation(database, steps, target),
    ).resolves.toBe("acknowledged");
    const identity = `sourcing-evaluation:${target.workItemId}:1:3`;
    expect(sendEvent).toHaveBeenCalledExactlyOnceWith(`send-${identity}`, {
      id: identity,
      name: "provena/sourcing-result.evaluate.requested.v1",
      data: { schemaVersion: 1, ...target },
    });
  });

  it("treats lost acknowledgement as accepted and does not expose private data", async () => {
    const database = store();
    vi.mocked(database.acknowledgeSourcingEvaluationDelivery).mockRejectedValue(
      new Error("private-profile-sentinel"),
    );
    const steps = {
      run: vi.fn(async (_id: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
      sendEvent: vi.fn(async () => undefined),
    };
    const result = await deliverSourcingEvaluation(database, steps, target);
    expect(result).toBe("accepted_ack_unknown");
    expect(JSON.stringify(result)).not.toContain("private-profile-sentinel");
    expect(steps.sendEvent).toHaveBeenCalledTimes(1);
  });

  it("does not send an already accepted work item", async () => {
    const database = store();
    vi.mocked(database.reserveSourcingEvaluationDelivery).mockResolvedValue({
      outcome: "accepted",
    });
    const steps = {
      run: vi.fn(async (_id: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
      sendEvent: vi.fn(async () => undefined),
    };
    await expect(
      deliverSourcingEvaluation(database, steps, target),
    ).resolves.toBe("accepted");
    expect(steps.sendEvent).not.toHaveBeenCalled();
  });
});
