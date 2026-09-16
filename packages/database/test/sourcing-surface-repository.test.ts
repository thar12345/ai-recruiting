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
          enrichment: {
            devPlatformState: null,
            enrichedProfileSnapshot: null,
            generation: null,
            request: {
              available: false,
              generation: null,
              priceMilliCredits: null,
              reason: "not_eligible",
              scoringReservationMilliUsd: null,
            },
            source: null,
            stage2FailureSubCode: null,
            stage2Status: "not_registered",
            state: "not_requested",
          },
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
        enrichedProfileCount: 0,
        stage2ScoredCount: 0,
        evaluatedCount: 0,
        stage1MedianEvidenceCoverage: null,
        stage2MedianEvidenceCoverage: null,
        medianSignalCoverageBp: null,
        needsEnrichedEvidenceCount: 0,
        aggregatePoolSize: 1200,
        routePools: [
          {
            estimatedTotalCount: 1250,
            intent: null,
            kind: "filtered",
            ordinal: 0,
            release: null,
            totalCount: 1200,
          },
        ],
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

  it("projects loaded Stage-2 enrichment evidence without repository text", async () => {
    const result = readyResultsPage();
    const enrichedSnapshot = {
      ...normalizedProfile(),
      devPlatform: {
        availability: "present",
        sourceFieldId: "basic_profile.dev_platform",
        truncation: null,
        value: {
          lastPushedOn: "2026-08-30",
          maximumRepositoryStars: 40,
          platform: "github",
          primaryLanguages: ["TypeScript", "Go"],
          repositoryCount: 12,
          topRepositories: [
            {
              description: "Synthetic distributed queue",
              language: "Go",
              stars: 40,
              topics: ["queues"],
            },
          ],
          totalStars: 55,
        },
      },
      evidenceScope: "profile_enrich",
      normalizedTitle: unavailable("basic_profile.normalized_title"),
      profileRanking: unavailable("basic_profile.profile_ranking"),
      profileSummary: {
        availability: "present",
        sourceFieldId: "basic_profile.profile_summary",
        truncation: null,
        value: "Builds reliable developer platforms.",
      },
      profileUpdatedAt: unavailable("basic_profile.profile_updated_at"),
      schemaVersion: 2,
      skills: {
        availability: "present",
        sourceFieldId: "professional_network.skills",
        truncation: null,
        value: ["TypeScript", "Kubernetes"],
      },
    };
    const row = result.page.rows[0]! as Record<string, unknown>;
    Object.assign(row, {
      candidacyId: ids.candidacy,
      currentReviewability: "reviewable",
      eligibility: "eligible",
      enrichment: {
        devPlatformState: "loaded",
        enrichedProfileSnapshot: enrichedSnapshot,
        generation: 1,
        request: {
          available: false,
          generation: null,
          priceMilliCredits: null,
          reason: "already_enriched",
          scoringReservationMilliUsd: null,
        },
        source: "automatic",
        stage2FailureSubCode: null,
        stage2Status: "processing",
        state: "loaded",
      },
      evaluation: {
        failureCode: null,
        outcome: "pending",
        workGeneration: 1,
        workItemId: ids.work,
        workStatus: "pending",
      },
      exclusionReason: null,
      recentContact: null,
      reviewDisposition: "pending",
    });
    const loaded = await createSourcingSurfaceRepository(
      vi.fn<SourcingSurfaceQueryExecutor>().mockResolvedValue([{ result }]),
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
            enrichment: {
              enrichedProfile: {
                devPlatform: {
                  availability: "present",
                  primaryLanguages: ["TypeScript", "Go"],
                  repositoryCount: 12,
                  totalStars: 55,
                },
                profileSummary: {
                  value: "Builds reliable developer platforms.",
                },
                skills: {
                  availability: "present",
                  values: ["TypeScript", "Kubernetes"],
                },
              },
              state: "loaded",
            },
          },
        ],
      },
    });
    expect(JSON.stringify(loaded)).not.toContain("Synthetic distributed queue");
    expect(JSON.stringify(loaded)).not.toContain("enrichedProfileSnapshot");

    Object.assign(row, {
      enrichment: {
        ...(row.enrichment as Record<string, unknown>),
        enrichedProfileSnapshot: {
          ...enrichedSnapshot,
          evidenceScope: "search",
        },
      },
    });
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

describe("Sourcing read diagnostic boundary", () => {
  const query = {
    actorAuthUserId: ids.auth,
    actorMemberId: ids.member,
    page: 1,
    roleId: ids.role,
    runId: ids.run,
    sort: "fit" as const,
  };
  it("reports malformed profile paths exactly once without rejected values", async () => {
    const result = readyResultsPage();
    result.page.rows[0]!.profileSnapshot = {
      ...normalizedProfile(),
      privateEmail: "PRIVATE_CONTACT_PROFILE_SENTINEL",
    };
    const report = vi.fn();
    await expect(
      createSourcingSurfaceRepository(
        vi.fn<SourcingSurfaceQueryExecutor>().mockResolvedValue([{ result }]),
        undefined,
        report,
      ).loadSourcingRunResultsPage(query),
    ).rejects.toThrow("The protected read is unavailable.");
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "mapping",
        category: "schema_validation",
        schemaPaths: ["rows", "profileSnapshot"],
      }),
    );
    expect(JSON.stringify(report.mock.calls)).not.toContain(
      "PRIVATE_CONTACT_PROFILE_SENTINEL",
    );
  });
  it("keeps protected forbidden separate from infrastructure failures", async () => {
    const report = vi.fn();
    await expect(
      createSourcingSurfaceRepository(
        vi
          .fn<SourcingSurfaceQueryExecutor>()
          .mockResolvedValue([
            { result: { schemaVersion: 1, outcome: "forbidden" } },
          ]),
        undefined,
        report,
      ).loadSourcingRunResultsPage(query),
    ).resolves.toEqual({ outcome: "forbidden", schemaVersion: 1 });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "forbidden", stage: "mapping" }),
    );
  });
});
