import { describe, expect, it, vi } from "vitest";
import {
  invalidateContactMethodForBounce,
  type ContactBounceApplication,
} from "@provena/application";

import { createContactInvalidationRepository } from "../src/contact-invalidation-repository.ts";
import {
  EnrichmentRepositoryError,
  type EnrichmentQueryExecutor,
} from "../src/enrichment-repository-values.ts";

const command = {
  contactMethodId: "ab000000-0000-4000-8000-000000000001",
  campaignMembershipId: "ab000000-0000-4000-8000-000000000002",
  deliveryEventId: "ab000000-0000-4000-8000-000000000003",
  correlationId: "ab000000-0000-4000-8000-000000000004",
  observedAt: "2026-09-07T12:00:00.000Z",
};
const receipt: ContactBounceApplication = {
  outcome: "invalidated",
  replayed: false,
  applicationId: "ab000000-0000-4000-8000-000000000005",
  contactMethodId: command.contactMethodId,
  campaignMembershipId: command.campaignMembershipId,
  deliveryEventId: command.deliveryEventId,
  observedAt: command.observedAt,
  invalidatedAt: "2026-09-06T11:00:00.000Z",
  appliedAt: "2026-09-07T12:00:01.000Z",
  blockedOtherEligibleCount: 2,
  untouchedEnrolledCount: 1,
};

function executor(value: unknown) {
  return vi.fn<EnrichmentQueryExecutor>(async () => value);
}

describe("contact invalidation repository", () => {
  it("uses one supplied executor with separately bound receipt identity and observation time", async () => {
    const execute = executor([{ result: receipt }]);
    const result =
      await createContactInvalidationRepository(
        execute,
      ).invalidateContactMethodForBounce(command);
    expect(result).toEqual(receipt);
    expect(execute).toHaveBeenCalledTimes(1);
    const call = execute.mock.calls[0]!;
    expect(call[0].join("?").replace(/\s+/gu, " ").trim()).toBe(
      "select private.invalidate_contact_method_for_bounce( ?::uuid, ?::uuid, ?::timestamptz, ?::uuid, ?::uuid) as result",
    );
    expect(call.slice(1)).toEqual([
      command.contactMethodId,
      command.campaignMembershipId,
      command.observedAt,
      command.deliveryEventId,
      command.correlationId,
    ]);
  });

  it.each([
    "invalidated",
    "already_terminal",
    "selection_mismatch",
    "status_conflict",
  ] as const)(
    "preserves %s and exact replay counts without local state inference",
    async (outcome) => {
      const response = { ...receipt, outcome, replayed: true };
      const execute = executor([{ result: response }]);
      await expect(
        createContactInvalidationRepository(
          execute,
        ).invalidateContactMethodForBounce(command),
      ).resolves.toEqual(response);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["not_found", "invalid_request", "unavailable"] as const)(
    "preserves protected refusal %s",
    async (outcome) => {
      const execute = executor([{ result: { outcome } }]);
      await expect(
        createContactInvalidationRepository(
          execute,
        ).invalidateContactMethodForBounce(command),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    { ...command, contactMethodId: command.contactMethodId.toUpperCase() },
    { ...command, observedAt: "2026-09-07T12:00:00Z" },
    { ...command, correlationId: "invalid" },
    { ...command, address: "synthetic@example.test" },
  ])("rejects malformed or extra input before querying", async (input) => {
    const execute = executor([{ result: receipt }]);
    await expect(
      createContactInvalidationRepository(
        execute,
      ).invalidateContactMethodForBounce(input),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    "contactMethodId",
    "campaignMembershipId",
    "deliveryEventId",
    "observedAt",
  ] as const)("rejects a receipt for a different %s", async (field) => {
    const result = {
      ...receipt,
      [field]:
        field === "observedAt"
          ? "2026-09-07T12:01:00.000Z"
          : "ab000000-0000-4000-8000-000000000099",
    };
    const execute = executor([{ result }]);
    await expect(
      createContactInvalidationRepository(
        execute,
      ).invalidateContactMethodForBounce(command),
    ).rejects.toMatchObject({ code: "invalid_result" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    [],
    [{ result: receipt }, { result: receipt }],
    [{ result: receipt, address: "synthetic@example.test" }],
    [{ result: { ...receipt, rawPayload: "private payload" } }],
    [{ result: { ...receipt, untouchedEnrolledCount: -1 } }],
    [{ result: { outcome: "soft_bounce" } }],
  ])("rejects malformed output without leaking fields", async (value) => {
    const execute = executor(value);
    await expect(
      createContactInvalidationRepository(
        execute,
      ).invalidateContactMethodForBounce(command),
    ).rejects.toEqual(new EnrichmentRepositoryError("invalid_result"));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("leaves a potentially committed receipt unknown without an automatic retry", async () => {
    const execute = vi.fn<EnrichmentQueryExecutor>(async () => {
      throw new Error("connection lost after commit: synthetic@example.test");
    });
    const store = createContactInvalidationRepository(execute);
    await expect(
      invalidateContactMethodForBounce(store, command),
    ).resolves.toEqual({
      outcome: "unavailable",
    });
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockResolvedValueOnce([{ result: { ...receipt, replayed: true } }]);
    await expect(
      invalidateContactMethodForBounce(store, command),
    ).resolves.toEqual({
      ...receipt,
      replayed: true,
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.slice(1)).toEqual(
      execute.mock.calls[0]?.slice(1),
    );
  });
});
