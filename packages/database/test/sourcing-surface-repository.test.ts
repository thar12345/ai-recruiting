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

const unavailable = (sourceFieldId: string) => ({
  availability: "absent",
  sourceFieldId,
  truncation: null,
  value: null,
});

function normalizedProfile() {
  return {
    apiVersion: "2025-11-01",
    certifications: unavailable("professional_network.certifications"),
    collectionEvidence: {
      currentEmployment: {
        originalCount: 0,
        retainedCount: 0,
        truncated: false,
      },
      education: { originalCount: 0, retainedCount: 0, truncated: false },
      pastEmployment: { originalCount: 0, retainedCount: 0, truncated: false },
    },
    currentEmployment: [],
    education: [],
    evidenceScope: "search",
    firstName: unavailable("basic_profile.first_name"),
    fullName: {
      availability: "present",
      sourceFieldId: "basic_profile.full_name",
      truncation: null,
      value: "Synthetic Candidate",
    },
    headline: unavailable("basic_profile.headline"),
    honors: unavailable("professional_network.honors"),
    lastName: unavailable("basic_profile.last_name"),
    location: {
      city: unavailable("basic_profile.location_city"),
      country: unavailable("basic_profile.location_country"),
      raw: {
        availability: "present",
        sourceFieldId: "basic_profile.location_raw",
        truncation: null,
        value: "Toronto, Ontario, Canada",
      },
      region: unavailable("basic_profile.location_region"),
    },
    pastEmployment: [],
    photoUrl: unavailable("professional_network.photo_url"),
    professionalNetworkProfileUrl: unavailable(
      "social_handles.professional_network_profile_url",
    ),
    profileSummary: unavailable("basic_profile.profile_summary"),
    providerPersonId: {
      availability: "present",
      sourceFieldId: "basic_profile.provider_person_id",
      truncation: null,
      value: 1001,
    },
    schemaVersion: 1,
    skills: unavailable("professional_network.skills"),
  };
}

function readyResultsPage() {
  const candidateResult: Partial<typeof recentContactResult> = {
    ...recentContactResult,
  };
  delete candidateResult.evaluationWorkItemId;
  return {
    outcome: "ready",
    page: {
      company: { id: ids.company, name: "Example Systems" },
      page: { number: 1, size: 50, totalPages: 1, totalRows: 1 },
      role: { id: ids.role, title: "Engineering Lead" },
      rows: [
        {
          ...candidateResult,
          evaluation: { outcome: "not_applicable" },
          kind: "candidate",
          profileSnapshot: normalizedProfile(),
          quadrant: "unscored",
          retrievalFit: null,
          signals: null,
        },
      ],
      run: {
        companyBrainVersionId: null,
        completedAt: null,
        completionRevision: 1,
        createdAt: "2026-09-08T12:00:00.000Z",
        failureCode: null,
        id: ids.run,
        isLatest: true,
        provenance: {
          companyBrainCurrent: false,
          roleBrainCurrent: true,
          strategyCurrent: true,
        },
        requestedBatchSize: 100,
        roleBrainVersionId: ids.otherRole,
        runNumber: 1,
        source: "crust_search",
        startedAt: null,
        status: "evaluating",
        strategyVersionId: ids.correlation,
      },
      schemaVersion: 1,
      sort: "fit",
      summary: {
        candidateCount: 1,
        evaluatedCount: 0,
        medianEvidenceCoverage: null,
        medianSignalCoverageBp: null,
        needsEnrichedEvidenceCount: 0,
        poolSize: 1200,
        quadrantCounts: {
          strong_fit_less_likely: 0,
          strong_fit_likely_to_move: 0,
          unscored: 1,
          weaker_fit_less_likely: 0,
          weaker_fit_likely_to_move: 0,
        },
        signalsComputedCount: 0,
      },
    },
    schemaVersion: 1,
  };
}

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
  it("maps bounded protected history and checks Role scope", async () => {
    const databaseResult = {
      history: {
        companyId: ids.company,
        latestRunId: ids.run,
        roleId: ids.role,
        runs: [
          {
            completedAt: null,
            completionRevision: 1,
            createdAt: "2026-09-08T12:00:00.000Z",
            id: ids.run,
            qualifiedCount: 0,
            requestedBatchSize: 100,
            returnedCount: 1,
            runNumber: 1,
            source: "crust_search",
            status: "evaluating",
            tierCounts: { tier1: 0, tier2: 0, tier3: 0 },
          },
        ],
        schemaVersion: 1,
        truncated: false,
      },
      outcome: "ready",
      schemaVersion: 1,
    };
    const execute = vi
      .fn<SourcingSurfaceQueryExecutor>()
      .mockResolvedValue([{ result: databaseResult }]);
    await expect(
      createSourcingSurfaceRepository(execute).loadSourcingRunHistory({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      outcome: "ready",
      history: { truncated: false },
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_run_history",
    );
  });

  it("projects a strict normalized snapshot without provider IDs or URLs", async () => {
    const execute = vi
      .fn<SourcingSurfaceQueryExecutor>()
      .mockResolvedValue([{ result: readyResultsPage() }]);
    const loaded = await createSourcingSurfaceRepository(
      execute,
    ).loadSourcingRunResultsPage({
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      page: 1,
      roleId: ids.role,
      runId: ids.run,
      sort: "fit",
    });
    expect(loaded).toMatchObject({
      outcome: "ready",
      page: {
        rows: [
          {
            kind: "candidate",
            profile: {
              photoState: "unavailable",
              profileSummary: {
                fieldId: "basic_profile.profile_summary",
              },
            },
          },
        ],
      },
    });
    expect(JSON.stringify(loaded)).not.toContain("providerPersonId");
    expect(JSON.stringify(loaded)).not.toContain(
      "professionalNetworkProfileUrl",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.role,
      ids.run,
      1,
      "fit",
    ]);
  });

  it("fails the entire page closed when a normalized snapshot is malformed", async () => {
    const result = readyResultsPage();
    result.page.rows[0]!.profileSnapshot = {
      ...normalizedProfile(),
      privateEmail: "hidden@example.test",
    };
    await expect(
      createSourcingSurfaceRepository(
        vi.fn<SourcingSurfaceQueryExecutor>().mockResolvedValue([{ result }]),
      ).loadSourcingRunResultsPage({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        page: 1,
        roleId: ids.role,
        runId: ids.run,
        sort: "fit",
      }),
    ).rejects.toThrow("Invalid Sourcing Surface database result");
  });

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
