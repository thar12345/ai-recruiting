import { describe, expect, it } from "vitest";

import {
  activateRoleForSourcingRequestSchema,
  exactSourcingStrategyIdentitySchema,
  sourcingRunStatusSchema,
  startSourcingRunRequestSchema,
  strategyCrustdataMappingContractIdV2,
} from "../src/index.ts";

const ids = {
  approval: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  companyBrain: "00000000-0000-4000-8000-000000000003",
  correlation: "00000000-0000-4000-8000-000000000004",
  idempotency: "00000000-0000-4000-8000-000000000005",
  role: "00000000-0000-4000-8000-000000000006",
  roleBrain: "00000000-0000-4000-8000-000000000007",
  strategy: "00000000-0000-4000-8000-000000000008",
  strategyVersion: "00000000-0000-4000-8000-000000000009",
} as const;

const exactStrategy = {
  approvalId: ids.approval,
  companyBrainVersionId: ids.companyBrain,
  companyId: ids.company,
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1,
  filtersSchemaVersion: 2,
  groundingChecksum: "b".repeat(64),
  mappingContractId: strategyCrustdataMappingContractIdV2,
  roleBrainVersionId: ids.roleBrain,
  strategyId: ids.strategy,
  strategyRootLockVersion: 4,
  strategyVersionId: ids.strategyVersion,
} as const;

describe("sourcing run browser contracts", () => {
  it("accepts only the exact executable Strategy identity", () => {
    expect(exactSourcingStrategyIdentitySchema.parse(exactStrategy)).toEqual(
      exactStrategy,
    );
    expect(
      exactSourcingStrategyIdentitySchema.safeParse({
        ...exactStrategy,
        filtersSchemaVersion: 1,
      }).success,
    ).toBe(false);
    expect(
      exactSourcingStrategyIdentitySchema.safeParse({
        ...exactStrategy,
        query: { private: true },
      }).success,
    ).toBe(false);
  });

  it("accepts activation with an explicit reviewed time zone", () => {
    const request = {
      correlationId: ids.correlation,
      expectedRoleLockVersion: 2,
      expectedStrategy: exactStrategy,
      idempotencyKey: ids.idempotency,
      reviewedTimeZone: "America/Toronto",
      roleId: ids.role,
    };
    expect(activateRoleForSourcingRequestSchema.parse(request)).toEqual(
      request,
    );
    expect(
      activateRoleForSourcingRequestSchema.safeParse({
        ...request,
        reviewedTimeZone: "America/Not_A_Zone",
      }).success,
    ).toBe(false);
  });

  it("canonicalizes an accepted time-zone alias before persistence", () => {
    const parsed = activateRoleForSourcingRequestSchema.parse({
      correlationId: ids.correlation,
      expectedRoleLockVersion: 0,
      expectedStrategy: exactStrategy,
      idempotencyKey: ids.idempotency,
      reviewedTimeZone: "america/toronto",
      roleId: ids.role,
    });

    expect(parsed.reviewedTimeZone).toBe("America/Toronto");
  });

  it.each([100, 300, 500])("accepts batch size %s", (requestedBatchSize) => {
    expect(
      startSourcingRunRequestSchema.safeParse({
        correlationId: ids.correlation,
        expectedRoleLockVersion: 3,
        expectedStrategy: exactStrategy,
        idempotencyKey: ids.idempotency,
        requestedBatchSize,
        roleId: ids.role,
        strategyFeedbackReviewId: null,
      }).success,
    ).toBe(true);
  });

  it.each([99, 100.5, 501])("rejects batch size %s", (requestedBatchSize) => {
    expect(
      startSourcingRunRequestSchema.safeParse({
        correlationId: ids.correlation,
        expectedRoleLockVersion: 3,
        expectedStrategy: exactStrategy,
        idempotencyKey: ids.idempotency,
        requestedBatchSize,
        roleId: ids.role,
        strategyFeedbackReviewId: null,
      }).success,
    ).toBe(false);
  });

  it.each(["query", "promptId", "budget", "providerKey", "actorMemberId"])(
    "rejects the server-owned field %s",
    (field) => {
      expect(
        startSourcingRunRequestSchema.safeParse({
          correlationId: ids.correlation,
          expectedRoleLockVersion: 3,
          expectedStrategy: exactStrategy,
          idempotencyKey: ids.idempotency,
          requestedBatchSize: 300,
          roleId: ids.role,
          strategyFeedbackReviewId: null,
          [field]: "untrusted",
        }).success,
      ).toBe(false);
    },
  );

  it("exposes the complete persisted status vocabulary", () => {
    for (const status of [
      "queued",
      "running",
      "evaluating",
      "partially_completed",
      "completed",
      "failed",
      "cancelled",
    ]) {
      expect(sourcingRunStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(sourcingRunStatusSchema.safeParse("pending").success).toBe(false);
  });
});
