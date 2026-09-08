import { describe, expect, it, vi } from "vitest";

import {
  invalidateContactMethodForBounce,
  parseContactInvalidationResult,
  parseInvalidateContactMethodForBounceCommand,
  type ContactBounceApplication,
  type ContactInvalidationStore,
  type InvalidateContactMethodForBounceCommand,
} from "../src/contact-invalidation.ts";

const command: InvalidateContactMethodForBounceCommand = {
  contactMethodId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  campaignMembershipId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  deliveryEventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  observedAt: "2026-09-07T10:00:00.000Z",
};

const application: ContactBounceApplication = {
  outcome: "invalidated",
  replayed: false,
  applicationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  contactMethodId: command.contactMethodId,
  campaignMembershipId: command.campaignMembershipId,
  deliveryEventId: command.deliveryEventId,
  observedAt: command.observedAt,
  invalidatedAt: "2026-09-06T10:00:00.000Z",
  appliedAt: "2026-09-07T10:00:01.000Z",
  blockedOtherEligibleCount: 2,
  untouchedEnrolledCount: 1,
};

describe("bounce command contract", () => {
  it("copies only the canonical identifiers and observation time", () => {
    const parsed = parseInvalidateContactMethodForBounceCommand(command);
    expect(parsed).toEqual(command);
    expect(parsed).not.toBe(command);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it.each([
    null,
    [],
    {},
    { ...command, email: "synthetic@example.test" },
    { ...command, actor: "provider" },
    { ...command, observedAt: "2026-02-30T10:00:00.000Z" },
    { ...command, observedAt: "2026-09-07T06:00:00.000-04:00" },
    { ...command, observedAt: new Date(command.observedAt) },
    { ...command, deliveryEventId: null },
    { ...command, contactMethodId: command.contactMethodId.toUpperCase() },
    { ...command, correlationId: "provider-bounce" },
  ])("refuses incomplete, noncanonical or expanded input %#", (input) => {
    expect(parseInvalidateContactMethodForBounceCommand(input)).toBeNull();
  });
});

describe("bounce application receipt", () => {
  it.each([
    "invalidated",
    "already_terminal",
    "selection_mismatch",
    "status_conflict",
  ] as const)(
    "retains global invalidation with named outcome %s",
    (outcome) => {
      expect(
        parseContactInvalidationResult({ ...application, outcome }),
      ).toEqual({
        ...application,
        outcome,
      });
    },
  );

  it("accepts an older observation arriving after the first stored invalidation", () => {
    const late = {
      ...application,
      observedAt: "2026-09-05T10:00:00.000Z",
    };
    expect(parseContactInvalidationResult(late)).toEqual(late);
  });

  it.each(["not_found", "invalid_request", "unavailable"] as const)(
    "keeps refusal %s content-free",
    (outcome) => {
      expect(parseContactInvalidationResult({ outcome })).toEqual({ outcome });
      expect(
        parseContactInvalidationResult({ outcome, error: "provider response" }),
      ).toBeNull();
    },
  );

  it.each([
    { outcome: "already_invalidated" },
    { ...application, outcome: "already_invalidated" },
    { ...application, replayed: "true" },
    { ...application, applicationId: null },
    { ...application, invalidatedAt: null },
    { ...application, appliedAt: "yesterday" },
    { ...application, blockedOtherEligibleCount: -1 },
    { ...application, untouchedEnrolledCount: 1.5 },
    { ...application, untouchedEnrolledCount: Number.MAX_SAFE_INTEGER + 1 },
    { ...application, contactMethodId: command.contactMethodId.toUpperCase() },
    { ...application, suppressedCount: 1 },
  ])("refuses incomplete or unsupported receipt %#", (input) => {
    expect(parseContactInvalidationResult(input)).toBeNull();
  });
});

describe("worker invalidation use case", () => {
  it("refuses malformed input before calling the protected store", async () => {
    const write = vi.fn(async () => application);
    expect(
      await invalidateContactMethodForBounce(
        { invalidateContactMethodForBounce: write },
        { ...command, email: "synthetic@example.test" },
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(write).not.toHaveBeenCalled();
  });

  it("delegates one atomic operation and retains the receipt", async () => {
    const write = vi.fn(async () => application);
    const store = {
      invalidateContactMethodForBounce: write,
    } satisfies ContactInvalidationStore;
    expect(await invalidateContactMethodForBounce(store, command)).toEqual(
      application,
    );
    expect(write).toHaveBeenCalledExactlyOnceWith(command);
  });

  it("returns the stored outcome/counts on replay without substituting a global shortcut", async () => {
    const replay = { ...application, replayed: true };
    const write = vi.fn(async () => replay);
    expect(
      await invalidateContactMethodForBounce(
        { invalidateContactMethodForBounce: write },
        { ...command, correlationId: "ffffffff-ffff-4fff-8fff-ffffffffffff" },
      ),
    ).toEqual(replay);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("delegates each different member/observation even after a prior contact invalidation", async () => {
    const secondCommand = {
      ...command,
      campaignMembershipId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      deliveryEventId: "99999999-9999-4999-8999-999999999999",
    };
    const secondApplication = {
      ...application,
      campaignMembershipId: secondCommand.campaignMembershipId,
      deliveryEventId: secondCommand.deliveryEventId,
      applicationId: "88888888-8888-4888-8888-888888888888",
      blockedOtherEligibleCount: 0,
      untouchedEnrolledCount: 0,
    };
    const write = vi
      .fn()
      .mockResolvedValueOnce(application)
      .mockResolvedValueOnce(secondApplication);
    const store: ContactInvalidationStore = {
      invalidateContactMethodForBounce: write,
    };
    expect(await invalidateContactMethodForBounce(store, command)).toEqual(
      application,
    );
    expect(
      await invalidateContactMethodForBounce(store, secondCommand),
    ).toEqual(secondApplication);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it.each([
    "contactMethodId",
    "campaignMembershipId",
    "deliveryEventId",
    "observedAt",
  ] as const)("refuses mismatched receipt association %s", async (field) => {
    const result = {
      ...application,
      [field]:
        field === "observedAt"
          ? "2026-09-07T10:00:02.000Z"
          : "ffffffff-ffff-4fff-8fff-ffffffffffff",
    };
    expect(
      await invalidateContactMethodForBounce(
        { invalidateContactMethodForBounce: async () => result },
        command,
      ),
    ).toEqual({ outcome: "unavailable" });
  });

  it("refuses malformed store results despite their compile-time type", async () => {
    expect(
      await invalidateContactMethodForBounce(
        {
          invalidateContactMethodForBounce: async () => ({
            ...application,
            untouchedEnrolledCount: NaN,
          }),
        },
        command,
      ),
    ).toEqual({ outcome: "unavailable" });
  });

  it("does not retry or expose a store failure that might follow commit", async () => {
    const write = vi.fn(async () => {
      throw new Error("private database context");
    });
    expect(
      await invalidateContactMethodForBounce(
        { invalidateContactMethodForBounce: write },
        command,
      ),
    ).toEqual({ outcome: "unavailable" });
    expect(write).toHaveBeenCalledTimes(1);
  });
});
