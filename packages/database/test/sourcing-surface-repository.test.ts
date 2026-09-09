import { describe, expect, it, vi } from "vitest";

import type {
  ConfirmRecentContactOverrideCommand,
  SurfaceSourcingRunResultsCommand,
} from "@provena/application";

import {
  createSourcingSurfaceRepository,
  type SourcingSurfaceQueryExecutor,
} from "../src/sourcing-surface-repository.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const ids = Object.freeze({
  auth: id("1"),
  member: id("2"),
  role: id("3"),
  company: id("4"),
  run: id("5"),
  result: id("6"),
  person: id("7"),
  snapshot: id("8"),
  check: id("9"),
  message: id("10"),
  otherRole: id("11"),
  idempotency: id("12"),
  correlation: id("13"),
  candidacy: id("14"),
  event: id("15"),
  work: id("16"),
  overriddenCheck: id("17"),
  identityConflict: id("18"),
});

const recentContactResult = Object.freeze({
  candidacyId: null,
  currentReviewability: "not_reviewable",
  currentSuppression: null,
  display: Object.freeze({
    currentCompanyName: "Example Systems",
    currentTitle: "Engineering Lead",
    fullName: "Synthetic Candidate",
    headline: null,
    location: "Toronto, Ontario, Canada",
  }),
  eligibility: "recent_contact",
  evaluationWorkItemId: null,
  exclusionReason: "recent_contact_other_role",
  id: ids.result,
  personId: ids.person,
  profileSnapshotId: ids.snapshot,
  providerRank: 1,
  recentContact: Object.freeze({
    channel: "email",
    checkedAt: "2026-09-08T12:00:00.000Z",
    contactSafetyCheckId: ids.check,
    expectedStateToken: "a".repeat(64),
    messageId: ids.message,
    otherRoleId: ids.otherRole,
    sentAt: "2026-09-01T12:00:00.000Z",
    windowDays: 90,
  }),
  reviewDisposition: "not_reviewable",
});

const loadCommand = Object.freeze({
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
  roleId: ids.role,
  runId: ids.run,
});

const confirmationCommand: ConfirmRecentContactOverrideCommand = Object.freeze({
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
  companyId: ids.company,
  contactSafetyCheckId: ids.check,
  correlationId: ids.correlation,
  expectedStateToken: "a".repeat(64),
  idempotencyKey: ids.idempotency,
  personId: ids.person,
  reason: "Reviewed the prior contact and approved continuation.",
  recentMessageId: ids.message,
  resultId: ids.result,
  roleId: ids.role,
  runId: ids.run,
});

const surfaceCommand: SurfaceSourcingRunResultsCommand = Object.freeze({
  correlationId: ids.correlation,
  expectedGeneration: 1,
  maximumRows: 50,
  sourcingRunId: ids.run,
});

function readySnapshot() {
  return {
    companyId: ids.company,
    identityConflicts: [
      {
        displayName: "Conflicting Synthetic Profile",
        id: ids.identityConflict,
        providerOrdinal: 17,
      },
    ],
    outcome: "ready",
    results: [recentContactResult],
    roleId: ids.role,
    run: {
      id: ids.run,
      isLatest: true,
      runNumber: 1,
      source: "crust_search",
      status: "evaluating",
    },
    schemaVersion: 1,
  };
}

describe("Sourcing Surface repository", () => {
  it("maps the protected snapshot without message content or contact values", async () => {
    const execute = vi
      .fn<SourcingSurfaceQueryExecutor>()
      .mockResolvedValue([{ result: readySnapshot() }]);
    const loaded =
      await createSourcingSurfaceRepository(
        execute,
      ).loadSourcingSurfaceSnapshot(loadCommand);
    expect(loaded).toMatchObject({
      outcome: "ready",
      snapshot: {
        companyId: ids.company,
        identityConflicts: [
          {
            displayName: "Conflicting Synthetic Profile",
            id: ids.identityConflict,
            providerOrdinal: 17,
          },
        ],
        results: [
          {
            id: ids.result,
            recentContact: { messageId: ids.message },
          },
        ],
      },
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_surface_snapshot",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.role,
      ids.run,
    ]);
  });

  it.each([
    { ...readySnapshot(), privateProfile: "forbidden" },
    { ...readySnapshot(), roleId: ids.otherRole },
    {
      ...readySnapshot(),
      identityConflicts: [
        {
          ...readySnapshot().identityConflicts[0],
          privateProfile: "forbidden",
        },
      ],
    },
    {
      ...readySnapshot(),
      identityConflicts: [
        { ...readySnapshot().identityConflicts[0], providerOrdinal: 500 },
      ],
    },
    {
      ...readySnapshot(),
      identityConflicts: [
        { ...readySnapshot().identityConflicts[0], displayName: " untrimmed " },
      ],
    },
    {
      ...readySnapshot(),
      results: [
        {
          ...recentContactResult,
          currentReviewability: "reviewable",
          currentSuppression: { suppressionId: ids.check },
        },
      ],
    },
    {
      ...readySnapshot(),
      results: [{ ...recentContactResult, providerRank: "1" }],
    },
    {
      ...readySnapshot(),
      results: [{ ...recentContactResult, providerRank: -1 }],
    },
    {
      ...readySnapshot(),
      results: [{ ...recentContactResult, providerRank: Number.NaN }],
    },
    {
      ...readySnapshot(),
      results: [
        {
          ...recentContactResult,
          recentContact: { ...recentContactResult.recentContact, body: "no" },
        },
      ],
    },
  ])("rejects a malformed or cross-scoped snapshot %#", async (result) => {
    await expect(
      createSourcingSurfaceRepository(
        vi.fn<SourcingSurfaceQueryExecutor>().mockResolvedValue([{ result }]),
      ).loadSourcingSurfaceSnapshot(loadCommand),
    ).rejects.toThrow("Invalid Sourcing Surface database result");
  });

  it("maps bounded surface progress and validates its arithmetic", async () => {
    const result = {
      advancedCount: 50,
      eligibleCount: 40,
      evaluationWorkCount: 40,
      excludedCount: 10,
      outcome: "advanced",
      remainingCount: 1,
      schemaVersion: 1,
      sourcingRunId: ids.run,
    };
    const execute = vi
      .fn<SourcingSurfaceQueryExecutor>()
      .mockResolvedValue([{ result }]);
    await expect(
      createSourcingSurfaceRepository(execute).surfaceSourcingRunResults(
        surfaceCommand,
      ),
    ).resolves.toEqual(result);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.surface_sourcing_run_results",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.run,
      1,
      50,
      ids.correlation,
    ]);

    await expect(
      createSourcingSurfaceRepository(
        vi
          .fn<SourcingSurfaceQueryExecutor>()
          .mockResolvedValue([
            { result: { ...result, evaluationWorkCount: 41 } },
          ]),
      ).surfaceSourcingRunResults(surfaceCommand),
    ).rejects.toThrow("Invalid Sourcing Surface database result");
  });

  it("passes every override fence and maps the new proof/work identities", async () => {
    const databaseResult = {
      candidacyId: ids.candidacy,
      companyId: ids.company,
      contactSafetyCheckId: ids.overriddenCheck,
      continued: true,
      evaluationWorkItemId: ids.work,
      outcome: "confirmed",
      personId: ids.person,
      resultId: ids.result,
      roleId: ids.role,
      schemaVersion: 1,
      sourcingRunId: ids.run,
      stateEventId: ids.event,
    };
    const execute = vi
      .fn<SourcingSurfaceQueryExecutor>()
      .mockResolvedValue([{ result: databaseResult }]);
    await expect(
      createSourcingSurfaceRepository(execute).confirmRecentContactOverride(
        confirmationCommand,
      ),
    ).resolves.toMatchObject({
      outcome: "confirmed",
      override: {
        contactSafetyCheckId: ids.overriddenCheck,
        evaluationWorkItemId: ids.work,
      },
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.confirm_recent_contact_override",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.role,
      ids.company,
      ids.run,
      ids.result,
      ids.person,
      ids.check,
      ids.message,
      "a".repeat(64),
      confirmationCommand.reason,
      ids.idempotency,
      ids.correlation,
    ]);
  });

  it("rejects unknown outcomes and confirmation scope drift", async () => {
    await expect(
      createSourcingSurfaceRepository(
        vi
          .fn<SourcingSurfaceQueryExecutor>()
          .mockResolvedValue([
            { result: { outcome: "suppression_bypassed", schemaVersion: 1 } },
          ]),
      ).confirmRecentContactOverride(confirmationCommand),
    ).rejects.toThrow("Invalid Sourcing Surface database result");

    await expect(
      createSourcingSurfaceRepository(
        vi.fn<SourcingSurfaceQueryExecutor>().mockResolvedValue([
          {
            result: {
              candidacyId: ids.candidacy,
              companyId: ids.company,
              contactSafetyCheckId: ids.overriddenCheck,
              continued: false,
              evaluationWorkItemId: ids.work,
              outcome: "confirmed",
              personId: ids.person,
              resultId: ids.result,
              roleId: ids.otherRole,
              schemaVersion: 1,
              sourcingRunId: ids.run,
              stateEventId: ids.event,
            },
          },
        ]),
      ).confirmRecentContactOverride(confirmationCommand),
    ).rejects.toThrow("Invalid Sourcing Surface database result");
  });
});
