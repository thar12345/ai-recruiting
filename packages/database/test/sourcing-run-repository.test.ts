import { describe, expect, it, vi } from "vitest";

import type {
  PersistRoleSourcingActivationCommand,
  PersistSourcingRunCommand,
} from "@provena/application";

import {
  createSourcingRunRepository,
  type SourcingRunQueryExecutor,
} from "../src/sourcing-run-repository.js";

const ids = Object.freeze({
  approval: "00000000-0000-4000-8000-000000000101",
  auth: "00000000-0000-4000-8000-000000000102",
  company: "00000000-0000-4000-8000-000000000103",
  companyBrain: "00000000-0000-4000-8000-000000000104",
  correlation: "00000000-0000-4000-8000-000000000105",
  idempotency: "00000000-0000-4000-8000-000000000106",
  job: "00000000-0000-4000-8000-000000000107",
  member: "00000000-0000-4000-8000-000000000108",
  outbox: "00000000-0000-4000-8000-000000000109",
  role: "00000000-0000-4000-8000-000000000110",
  roleBrain: "00000000-0000-4000-8000-000000000111",
  run: "00000000-0000-4000-8000-000000000112",
  strategy: "00000000-0000-4000-8000-000000000113",
  strategyVersion: "00000000-0000-4000-8000-000000000114",
});

const exactStrategy = Object.freeze({
  approvalId: ids.approval,
  companyBrainVersionId: ids.companyBrain,
  companyId: ids.company,
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1 as const,
  filtersSchemaVersion: 2 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v2" as const,
  roleBrainVersionId: ids.roleBrain,
  strategyId: ids.strategy,
  strategyRootLockVersion: 7,
  strategyVersionId: ids.strategyVersion,
});

const actor = Object.freeze({
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
  roleId: ids.role,
});

const activationCommand: PersistRoleSourcingActivationCommand = Object.freeze({
  ...actor,
  correlationId: ids.correlation,
  expectedRoleLockVersion: 3,
  expectedStrategy: exactStrategy,
  idempotencyKey: ids.idempotency,
  reviewedTimeZone: "America/Toronto",
});

const searchRequest = Object.freeze({
  fields: Object.freeze([
    "crustdata_person_id",
    "basic_profile.name",
    "basic_profile.headline",
    "basic_profile.current_title",
    "basic_profile.location",
    "professional_network.profile_picture_permalink",
    "social_handles.professional_network_identifier.profile_url",
    "experience.employment_details.current",
    "experience.employment_details.past",
    "education.schools",
  ]),
  filters: Object.freeze({
    field: "basic_profile.current_title",
    type: "in",
    value: ["Engineer"],
  }),
  limit: 300,
  sorts: Object.freeze([
    Object.freeze({ field: "crustdata_person_id", order: "asc" as const }),
  ]),
});

const startCommand = Object.freeze({
  ...actor,
  asOfDateUtc: "2026-09-08",
  capabilityContext: Object.freeze({ schemaVersion: 1 }),
  capabilityContextChecksum: "c".repeat(64),
  correlationId: ids.correlation,
  exclusionHash: "d".repeat(64),
  expectedRoleLockVersion: 3,
  expectedStrategy: exactStrategy,
  idempotencyKey: ids.idempotency,
  indexedValueChecks: Object.freeze([]),
  indexedValueChecksChecksum: "e".repeat(64),
  maximumExclusions: 5_000,
  preparedRequest: Object.freeze({
    apiVersion: "2025-11-01",
    asOfDateUtc: "2026-09-08",
    compilerId: "strategy-crustdata-compiler-v2",
    exclusionHash: "d".repeat(64),
    filterHash: "f".repeat(64),
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
    projectionHash: "1".repeat(64),
    request: searchRequest,
    requestHash: "2".repeat(64),
    serializedRequestBytes: 1_024,
  }),
  projectionHash: "1".repeat(64),
  requestedBatchSize: 300,
  reservedSearchMilliCredits: 9_000,
  scoringCostPolicyId: "openai-scoring-v1",
  scoringMaximumMilliCredits: 12_000,
  scoringPolicyVersion: 1,
  searchAdmissionProof: Object.freeze({ schemaVersion: 2 }),
  sourcingContractVersion: 1,
  strategyFeedbackReviewId: null,
  thresholdsVersion: 1,
}) as PersistSourcingRunCommand;

describe("Sourcing Run repository", () => {
  it("maps activation and preserves the reviewed-time-zone ABI", async () => {
    const execute = vi.fn<SourcingRunQueryExecutor>().mockResolvedValue([
      {
        result: {
          activatedAt: "2026-09-08T16:00:00.000Z",
          outcome: "activated",
          replayed: false,
          roleId: ids.role,
          roleLockVersion: 4,
          schemaVersion: 1,
        },
      },
    ]);

    await expect(
      createSourcingRunRepository(execute).activateRoleForSourcing(
        activationCommand,
      ),
    ).resolves.toMatchObject({ outcome: "activated", roleLockVersion: 4 });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.activate_role_for_sourcing",
    );
    expect(execute.mock.calls[0]).toHaveLength(20);
    expect(execute.mock.calls[0]?.[5]).toBe("America/Toronto");
  });

  it.each([
    { outcome: "ready", policy: { outcome: "unavailable" } },
    { outcome: "account_unavailable", policy: { outcome: "unavailable" } },
    {
      outcome: "ready",
      policy: {
        outcome: "available",
        profileSchemaVersion: 1,
        scoringCostPolicyId: "openai-gpt-5.6-terra-2026-09-09-v1",
        scoringPolicyVersion: 1,
        scoringReservationMilliUsdPerCandidate: 176,
      },
    },
    {
      outcome: "ready",
      policy: {
        outcome: "available",
        profileSchemaVersion: 2,
        scoringCostPolicyId: "openai-gpt-5.6-terra-2026-09-11-v3",
        scoringPolicyVersion: 2,
        scoringReservationMilliUsdPerCandidate: 176,
      },
    },
  ] as const)(
    "maps a %s server snapshot without inventing an execution policy",
    async ({ outcome, policy }) => {
      const execute = vi.fn<SourcingRunQueryExecutor>().mockResolvedValue([
        {
          result: {
            ...exactStrategy,
            asOfDateUtc: "2026-09-08",
            capabilityContext: { schemaVersion: 1 },
            companyId: ids.company,
            content: { criteria: { items: [], schemaVersion: 1 }, filters: {} },
            criteriaSchemaVersion: 1,
            excludedLinkedInProfileUrls: [],
            executionPolicy: policy,
            feedbackReadiness: { outcome: "first_crust_run" },
            filtersSchemaVersion: 2,
            indexedValueChecks: [],
            mappingContractId:
              "crust-person-search-2025-11-01.strategy-filters-v2",
            maximumExclusions: 5_000,
            outcome,
            roleId: ids.role,
            roleLockVersion: 3,
            roleStatus: "draft",
            schemaVersion: 1,
            searchAdmissionProof: { schemaVersion: 2 },
            strategyApprovalId: ids.approval,
            strategyContentChecksum: exactStrategy.contentChecksum,
            strategyGroundingChecksum: exactStrategy.groundingChecksum,
            strategyRootLockVersion: 7,
            strategyVersionId: ids.strategyVersion,
          },
        },
      ]);

      await expect(
        createSourcingRunRepository(execute).loadSourcingRunPreparation(actor),
      ).resolves.toMatchObject({
        outcome: "loaded",
        preparation: {
          executionPolicy: policy,
          roleActive: false,
        },
      });
    },
  );

  it("passes every server-prepared pin to the protected start ABI", async () => {
    const execute = vi.fn<SourcingRunQueryExecutor>().mockResolvedValue([
      {
        result: {
          correlationId: ids.correlation,
          jobRunId: ids.job,
          outcome: "created",
          outboxEventId: ids.outbox,
          replayed: false,
          requestHash: "2".repeat(64),
          requestedBatchSize: 300,
          roleId: ids.role,
          runNumber: 1,
          schemaVersion: 1,
          sourcingRunId: ids.run,
          status: "queued",
        },
      },
    ]);

    await expect(
      createSourcingRunRepository(execute).startSourcingRun(startCommand),
    ).resolves.toMatchObject({ outcome: "created", sourcingRunId: ids.run });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.request_sourcing_run",
    );
    expect(execute.mock.calls[0]).toHaveLength(40);
    expect(execute.mock.calls[0]?.[20]).toBe(JSON.stringify(searchRequest));
    expect(execute.mock.calls[0]?.[35]).toBe(1);
  });

  it("maps an exact persisted summary and rejects malformed lineage", async () => {
    const result = {
      latestRun: {
        asOfDateUtc: "2026-09-08",
        companyBrainVersionId: ids.companyBrain,
        completedAt: null,
        createdAt: "2026-09-08T16:00:00.000Z",
        failureCode: null,
        id: ids.run,
        netNewCount: 0,
        qualifiedCount: 0,
        requestHash: "2".repeat(64),
        requestedBatchSize: 300,
        returnedCount: 0,
        roleBrainVersionId: ids.roleBrain,
        runNumber: 1,
        startedAt: null,
        status: "queued",
        strategyFeedbackReviewId: null,
        strategyVersionId: ids.strategyVersion,
      },
      outcome: "ready",
      roleId: ids.role,
      roleStatus: "active",
      schemaVersion: 1,
    };
    await expect(
      createSourcingRunRepository(
        vi.fn<SourcingRunQueryExecutor>().mockResolvedValue([{ result }]),
      ).loadSourcingRunSummary(actor),
    ).resolves.toMatchObject({ latestRun: { id: ids.run }, outcome: "ready" });

    await expect(
      createSourcingRunRepository(
        vi
          .fn<SourcingRunQueryExecutor>()
          .mockResolvedValue([
            { result: { ...result, roleStatus: "deleted" } },
          ]),
        () => new Error("mapped failure"),
      ).loadSourcingRunSummary(actor),
    ).rejects.toThrow("mapped failure");
  });
});
