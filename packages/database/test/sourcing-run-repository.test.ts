import { describe, expect, it, vi } from "vitest";

import type {
  FindRequestedSourcingRunCommand,
  RequestSourcingRunCommand,
  StopSourcingRunCommand,
} from "@provena/application";

import {
  createSourcingRunRepository,
  type SourcingRunQueryExecutor,
} from "../src/sourcing-run-repository.js";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  correlation: "88888888-8888-4888-8888-888888888888",
  idempotency: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  role: "33333333-3333-4333-8333-333333333333",
  run: "99999999-9999-4999-8999-999999999999",
  strategy: "44444444-4444-4444-8444-444444444444",
  version: "55555555-5555-4555-8555-555555555555",
} as const;

const safeDatabaseError = "The runtime database is unavailable.";

const noRunSources = [{ outcome: "loaded", sourcesJson: [] }];

/** Answers the run sources read (the results page's second query) separately
 * from every other door, which answers `rows`. */
function repository(rows: unknown, runSources: unknown = noRunSources) {
  const execute = vi.fn<SourcingRunQueryExecutor>(async (strings) =>
    strings.join("").includes("load_sourcing_run_sources") ? runSources : rows,
  );
  return {
    execute,
    port: createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

const requestCommand: RequestSourcingRunCommand = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
  batchSize: 300,
  correlationId: ids.correlation,
  idempotencyKey: ids.idempotency,
  poolAsOfDateUtc: "2026-09-28",
  providerQuery: { filters: {} },
  roleId: ids.role,
  strategyId: ids.strategy,
  versionId: ids.version,
  versionLockVersion: 1n,
});

const stopCommand: StopSourcingRunCommand = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
  correlationId: ids.correlation,
  roleId: ids.role,
  runId: ids.run,
});

const findCommand: FindRequestedSourcingRunCommand = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
  idempotencyKey: ids.idempotency,
  roleId: ids.role,
  strategyId: ids.strategy,
});

const foundRow = Object.freeze({
  companyId: ids.company,
  jobId: ids.job,
  outcome: "found",
  roleId: ids.role,
  runId: ids.run,
  runNumber: 4,
});

describe("findRequestedSourcingRun", () => {
  it("maps a found row to the run a replay would report and sends the operands in door order", async () => {
    const { execute, port } = repository([foundRow]);

    expect(await port.findRequestedSourcingRun(findCommand)).toEqual({
      outcome: "found",
      run: {
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: null,
        roleId: ids.role,
        runId: ids.run,
        runNumber: 4,
        wasReplayed: true,
      },
    });
    const [strings, ...values] = execute.mock.calls[0] ?? [];
    expect(strings?.join("")).toContain("private.find_requested_sourcing_run(");
    expect(values).toEqual([
      ids.member,
      ids.authUser,
      ids.role,
      ids.strategy,
      ids.idempotency,
    ]);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "maps a %s refusal",
    async (outcome) => {
      const { port } = repository([
        {
          companyId: null,
          jobId: null,
          outcome,
          roleId: null,
          runId: null,
          runNumber: null,
        },
      ]);

      expect(await port.findRequestedSourcingRun(findCommand)).toEqual({
        outcome,
      });
    },
  );

  it("refuses a malformed lookup without calling the door", async () => {
    const { execute, port } = repository([foundRow]);

    for (const bad of [
      { actorMemberId: "member" },
      { roleId: "role" },
      { strategyId: "strategy" },
      { idempotencyKey: " " },
      { idempotencyKey: "k".repeat(201) },
    ]) {
      expect(
        await port.findRequestedSourcingRun({ ...findCommand, ...bad }),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no row", []],
    ["two rows", [foundRow, foundRow]],
    ["an unknown outcome", [{ ...foundRow, outcome: "created" }]],
    ["a found row without a run", [{ ...foundRow, runId: null }]],
    ["an extra column", [{ ...foundRow, extra: 1 }]],
    ["a fractional run number", [{ ...foundRow, runNumber: 1.5 }]],
  ])("answers with a safe error for %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.findRequestedSourcingRun(findCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("stopSourcingRun", () => {
  it.each(["stopped", "already_stopped"] as const)(
    "maps %s and sends the identifiers in door order",
    async (outcome) => {
      const { execute, port } = repository([{ outcome, runId: ids.run }]);

      expect(await port.stopSourcingRun(stopCommand)).toEqual({
        outcome,
        runId: ids.run,
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]!.slice(1)).toEqual([
        ids.member,
        ids.authUser,
        ids.role,
        ids.run,
        ids.correlation,
      ]);
    },
  );

  it.each(["already_finished", "not_stoppable"] as const)(
    "maps %s, which names the run",
    async (outcome) => {
      const { port } = repository([{ outcome, runId: ids.run }]);

      expect(await port.stopSourcingRun(stopCommand)).toEqual({
        outcome,
        runId: ids.run,
      });
    },
  );

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "role_locked",
    "role_not_found",
  ] as const)("maps the %s refusal with no run", async (outcome) => {
    const { port } = repository([{ outcome, runId: null }]);

    expect(await port.stopSourcingRun(stopCommand)).toEqual({
      outcome,
      runId: null,
    });
  });

  it("refuses a malformed identifier before sending anything", async () => {
    const { execute, port } = repository([]);

    expect(
      await port.stopSourcingRun(
        Object.freeze({ ...stopCommand, runId: "not-a-uuid" }),
      ),
    ).toEqual({ outcome: "invalid_request", runId: null });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [[]],
    [[{ outcome: "stopped", runId: null }]],
    [[{ outcome: "stopped", runId: "99999999-9999-4999-8999-999999999990" }]],
    [[{ outcome: "something_else", runId: null }]],
    [[{ outcome: "not_found", runId: "99999999-9999-4999-8999-999999999990" }]],
    [[{ outcome: "stopped", runId: ids.run, extra: 1 }]],
    [
      [
        { outcome: "stopped", runId: ids.run },
        { outcome: "stopped", runId: ids.run },
      ],
    ],
  ])("rejects a malformed result %#", async (rows) => {
    const { port } = repository(rows);

    await expect(port.stopSourcingRun(stopCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("raises the injected safe error when the query fails", async () => {
    const execute = vi.fn<SourcingRunQueryExecutor>(async () => {
      throw new Error("connection refused for secret-host");
    });
    const port = createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    );

    await expect(port.stopSourcingRun(stopCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("requestSourcingRun", () => {
  it("maps a created row", async () => {
    const { port } = repository([
      {
        blockingStrategyId: null,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.claim,
        outcome: "created",
        roleId: ids.role,
        runId: ids.run,
        runNumber: 1,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toMatchObject({
      outboxEventId: ids.claim,
      outcome: "created",
      runNumber: 1,
    });
  });

  it("maps a replayed row with a null outbox event id", async () => {
    const { port } = repository([
      {
        blockingStrategyId: null,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: null,
        outcome: "replayed",
        roleId: ids.role,
        runId: ids.run,
        runNumber: 1,
        wasReplayed: true,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toMatchObject({ outboxEventId: null, outcome: "replayed" });
  });

  it("maps a refusal row without throwing", async () => {
    const { port } = repository([
      {
        blockingStrategyId: ids.strategy,
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "run_active",
        roleId: null,
        runId: null,
        runNumber: null,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toEqual({
      blockingStrategyId: ids.strategy,
      outcome: "run_active",
    });
  });

  it.each(["thread_archived", "thread_not_found", "thread_required"])(
    "maps a %s refusal",
    async (outcome) => {
      const { port } = repository([
        {
          blockingStrategyId: null,
          companyId: null,
          jobId: null,
          outboxEventId: null,
          outcome,
          roleId: null,
          runId: null,
          runNumber: null,
          wasReplayed: false,
        },
      ]);
      expect(await port.requestSourcingRun(requestCommand)).toEqual({
        outcome,
      });
    },
  );

  it("sends the thread as the last operand", async () => {
    const { execute, port } = repository([
      {
        blockingStrategyId: null,
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "not_approved",
        roleId: null,
        runId: null,
        runNumber: null,
        wasReplayed: false,
      },
    ]);
    await port.requestSourcingRun(requestCommand);
    const [, ...values] = execute.mock.calls[0]!;
    // The thread, then the source and the two Exa caps: a Crust request names
    // `crust_search` and no cap.
    expect(values.slice(-4)).toEqual([
      ids.strategy,
      "crust_search",
      null,
      null,
    ]);
    expect(
      String((execute.mock.calls[0]![0] as readonly string[]).join("?")),
    ).toContain("::pg_catalog.int4\n          )");
  });

  it("sends an Exa request's source and caps, and a parent run to continue", async () => {
    const { execute, port } = repository([
      {
        blockingStrategyId: null,
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "plan_exhausted",
        roleId: null,
        runId: null,
        runNumber: null,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingRun({
      ...requestCommand,
      costCapMicroUsd: 5_000_000,
      parentRunId: ids.run,
      providerQuery: null,
      queryVariantCap: 12,
      requestedMatchCount: 50,
      source: "exa_search",
    });
    expect(result).toEqual({ outcome: "plan_exhausted" });
    const [, ...values] = execute.mock.calls[0]!;
    expect(values.slice(-3)).toEqual(["exa_search", 5_000_000, 12]);
    expect(values).toContain(ids.run);
  });

  it("passes plan_missing through as its own outcome", async () => {
    const { port } = repository([
      {
        blockingStrategyId: null,
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "plan_missing",
        roleId: null,
        runId: null,
        runNumber: null,
        wasReplayed: false,
      },
    ]);
    await expect(
      port.requestSourcingRun({
        ...requestCommand,
        providerQuery: null,
        requestedMatchCount: 50,
        source: "exa_search",
      }),
    ).resolves.toEqual({ outcome: "plan_missing" });
  });

  it("refuses locally on a thread that is not a UUID without querying", async () => {
    const { port, execute } = repository([]);
    const result = await port.requestSourcingRun({
      ...requestCommand,
      strategyId: "nope",
    });
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses locally on a malformed idempotency key without querying", async () => {
    const { port, execute } = repository([]);
    const result = await port.requestSourcingRun({
      ...requestCommand,
      idempotencyKey: "",
    });
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a thrown database error through the safe error factory", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    const port = createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    );
    await expect(port.requestSourcingRun(requestCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("claimSourcingRun", () => {
  it("maps a claimed row", async () => {
    const { port } = repository([
      {
        claimToken: ids.claim,
        companyId: ids.company,
        jobId: ids.job,
        leaseExpiresAt: new Date("2026-09-18T00:03:00.000Z"),
        outcome: "claimed",
        requestedBatchSize: 300,
        roleId: ids.role,
        runId: ids.run,
        specJson: { filters: [], ranking: [], sort: "stable" },
      },
    ]);
    const result = await port.claimSourcingRun(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.claimToken).toBe(ids.claim);
    expect(result.claim.requestedBatchSize).toBe(300);
  });

  it("maps abandoned without throwing", async () => {
    const { port } = repository([
      {
        claimToken: null,
        companyId: null,
        jobId: ids.job,
        leaseExpiresAt: null,
        outcome: "abandoned",
        requestedBatchSize: null,
        roleId: null,
        runId: ids.run,
        specJson: null,
      },
    ]);
    const result = await port.claimSourcingRun(ids.job);
    expect(result).toEqual({ outcome: "abandoned" });
  });
});

describe("persistSourcingRunChunk", () => {
  const scoredRow = Object.freeze({
    band: null,
    checklistEvidence: null,
    contentChecksum:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    currentCompanyName: null,
    currentTitle: null,
    firstName: null,
    fullName: "Jane Doe",
    headline: null,
    lastName: null,
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    matchRank: 1,
    matchScore: null,
    photoUrl: null,
    profileJson: { fullName: "Jane Doe" },
    providerPersonId: null,
    providerRank: 1,
    signalScores: Object.freeze({
      criteria: [],
      facts: Object.freeze({
        tenure: Object.freeze({
          averageMonths: null,
          currentMonths: null,
          employers: 0,
        }),
        trajectory: Object.freeze({
          label: "unknown" as const,
          promotions: 0,
          spanMonths: null,
        }),
      }),
      judgementPending: 0,
      schemaVersion: 1 as const,
    }),
  });

  it("serializes rows and maps a persisted result", async () => {
    const { port, execute } = repository([
      {
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 1,
        runDuplicateCount: 0,
      },
    ]);
    const result = await port.persistSourcingRunChunk({
      claimToken: ids.claim,
      jobId: ids.job,
      rows: [scoredRow],
    });
    expect(result).toEqual({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 1,
      runDuplicateCount: 0,
    });
    const call = execute.mock.calls[0]!;
    expect(JSON.parse(call[3] as string)).toEqual([scoredRow]);
  });

  it("refuses locally rather than querying with zero rows", async () => {
    const { port, execute } = repository([]);
    const result = await port.persistSourcingRunChunk({
      claimToken: ids.claim,
      jobId: ids.job,
      rows: [],
    });
    expect(result.outcome).toBe("stale");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("completeSourcingRun", () => {
  it("maps a completed result", async () => {
    const { port } = repository([
      { netNewCount: 4, outcome: "completed", runId: ids.run },
    ]);
    const result = await port.completeSourcingRun({
      claimToken: ids.claim,
      creditsUsedMilli: 1200,
      jobId: ids.job,
      quarantinedCount: 2,
      returnedCount: 10,
    });
    expect(result).toEqual({
      netNewCount: 4,
      outcome: "completed",
      runId: ids.run,
    });
  });
});

describe("failSourcingRun", () => {
  it("maps a failed outcome", async () => {
    const { port } = repository([{ outcome: "failed" }]);
    const result = await port.failSourcingRun({
      claimToken: ids.claim,
      creditsUsedMilli: null,
      errorCode: "provider_timeout",
      jobId: ids.job,
    });
    expect(result).toEqual({ outcome: "failed" });
  });
});

describe("deadLetterSourcingRun", () => {
  it("maps a dead_lettered outcome", async () => {
    const { port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    const result = await port.deadLetterSourcingRun(ids.job);
    expect(result).toEqual({ outcome: "dead_lettered" });
  });

  it("maps a busy outcome with its retry timestamp", async () => {
    const leaseExpiresAt = new Date("2026-09-18T00:03:00.000Z");
    const { port } = repository([{ leaseExpiresAt, outcome: "busy" }]);
    const result = await port.deadLetterSourcingRun(ids.job);
    expect(result).toEqual({
      outcome: "busy",
      retryAt: leaseExpiresAt.toISOString(),
    });
  });
});

describe("loadSourcingRunResultsPage", () => {
  const command = Object.freeze({
    actorAuthUserId: ids.authUser,
    actorMemberId: ids.member,
    roleId: ids.role,
    runId: ids.run,
    strategyId: ids.strategy,
    page: 2,
    pageSize: 25 as const,
    company: "name:ramp",
    tier: "2" as const,
    score: "50_to_80" as const,
  });
  const signalScores = {
    criteria: [],
    facts: {
      tenure: { averageMonths: null, currentMonths: null, employers: 0 },
      trajectory: { label: "unknown", promotions: 0, spanMonths: null },
    },
    judgementPending: 1,
    schemaVersion: 1,
  };
  const row = {
    alsoIn: null,
    resultId: ids.claim,
    candidacyId: ids.member,
    currentCompanyName: "Ramp",
    currentTitle: "AE",
    eligibility: "eligible",
    fullName: "Jane Doe",
    fullyScored: true,
    headline: "Sales",
    linkedinUrl: null,
    matchRank: 26,
    matchScore: 80,
    providerRank: 26,
    rankingReason: "Strong experience",
    signalScores,
    tier: 2,
    evaluationKind: "judgement",
    evaluatedScore: 79.9999,
    band: null,
    checklistEvidence: null,
    displayedScore: 80,
    scoringState: null,
    notFullyScored: false,
  };
  const run = {
    batchSize: 300,
    completedAt: "2026-09-18T00:12:00+00:00",
    createdAt: "2026-09-18T00:11:00.123456+00:00",
    eligibleCount: 124,
    evaluationJobId: ids.job,
    failureCode: null,
    id: ids.run,
    judgementCriteriaCount: 1,
    missingCount: 0,
    netNewCount: 5,
    returnedCount: 124,
    runNumber: 1,
    scoredCount: 124,
    status: "completed",
    kind: "legacy",
    matchCount: 0,
    nearMissCount: 0,
    hiddenCount: 0,
    pendingJudgementCount: 0,
  };
  const pagination = {
    page: 2,
    pageSize: 25,
    totalCount: 26,
    totalPages: 2,
    rangeStart: 26,
    rangeEnd: 26,
    hasPrevious: true,
    hasNext: false,
  };
  function envelope(overrides: Record<string, unknown> = {}) {
    return [
      {
        outcome: "loaded",
        runJson: run,
        rowsJson: [row],
        paginationJson: pagination,
        companyOptionsJson: [{ value: "name:ramp", label: "Ramp" }],
        ...overrides,
      },
    ];
  }

  it("maps the one protected envelope, exact run, page and persisted evidence", async () => {
    const { port, execute } = repository(envelope());
    const result = await port.loadSourcingRunResultsPage(command);
    expect(result).toMatchObject({
      outcome: "loaded",
      run: {
        id: ids.run,
        createdAt: new Date("2026-09-18T00:11:00.123Z"),
        completedAt: new Date("2026-09-18T00:12:00.000Z"),
        eligibleCount: 124,
        scoredCount: 124,
      },
      pagination: { page: 2, totalCount: 26 },
      rows: [
        {
          resultId: ids.claim,
          evaluatedScore: 79.9999,
          tier: 2,
          evaluationKind: "judgement",
          fullyScored: true,
        },
      ],
    });
    // The results door, then the run sources read; nothing else.
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]).toContain("name:ramp");
    expect(execute.mock.calls[1]?.[0].join("?")).toContain(
      "private.load_sourcing_run_sources(",
    );
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      ids.member,
      ids.authUser,
      ids.role,
      [ids.run],
    ]);
  });

  it("reads a search run as a search run when the sources read names it", async () => {
    const { port } = repository(envelope(), [
      {
        outcome: "loaded",
        sourcesJson: [
          { requestedByName: null, runId: ids.run, source: "crust_search" },
        ],
      },
    ]);
    await expect(
      port.loadSourcingRunResultsPage(command),
    ).resolves.toMatchObject({
      run: { requestedByName: null, source: "crust_search" },
    });
  });

  it("maps an import run's source and who requested it from the sources read", async () => {
    const { port } = repository(envelope(), [
      {
        outcome: "loaded",
        sourcesJson: [
          {
            requestedByName: "Synthetic Operator",
            runId: ids.run,
            source: "linkedin_url_import",
          },
        ],
      },
    ]);
    await expect(
      port.loadSourcingRunResultsPage(command),
    ).resolves.toMatchObject({
      outcome: "loaded",
      run: {
        id: ids.run,
        requestedByName: "Synthetic Operator",
        source: "linkedin_url_import",
      },
    });
  });

  it("keeps the results door's own run keys: a key it does not know is refused", async () => {
    const { port } = repository(
      envelope({ runJson: { ...run, source: "linkedin_url_import" } }),
    );
    await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow();
  });

  it.each([
    ["a refusal", [{ outcome: "actor_forbidden", sourcesJson: null }]],
    [
      "an unknown source",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            { requestedByName: null, runId: ids.run, source: "csv_upload" },
          ],
        },
      ],
    ],
    [
      "an extra key",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            {
              extra: 1,
              requestedByName: null,
              runId: ids.run,
              source: "crust_search",
            },
          ],
        },
      ],
    ],
    [
      "an empty requester name",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            { requestedByName: "", runId: ids.run, source: "crust_search" },
          ],
        },
      ],
    ],
    ["no row", []],
  ])(
    "refuses the page when the sources read answers %s",
    async (_name, answer) => {
      const { port } = repository(envelope(), answer);
      await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow();
    },
  );

  describe("the overlap facet", () => {
    const duplicate = {
      ...row,
      candidacyId: null,
      eligibility: "duplicate",
      evaluatedScore: null,
      evaluationKind: null,
      fullyScored: false,
      rankingReason: null,
      tier: null,
    };
    const origin = {
      decision: "approved",
      runId: ids.job,
      runNumber: 2,
      strategyId: ids.member,
      threadNumber: 1,
      threadTitle: "Fintech SDRs",
    };

    it("maps the thread, run and shared decision a duplicate row points at", async () => {
      const { port } = repository(
        envelope({ rowsJson: [{ ...duplicate, alsoIn: origin }] }),
      );
      const result = await port.loadSourcingRunResultsPage(command);
      expect(
        result.outcome === "loaded" ? result.rows[0]?.alsoIn : null,
      ).toEqual(origin);
    });

    it("maps an untitled thread and a Candidacy no sourcing run opened", async () => {
      const untitled = repository(
        envelope({
          rowsJson: [
            { ...duplicate, alsoIn: { ...origin, threadTitle: null } },
          ],
        }),
      );
      const untitledResult =
        await untitled.port.loadSourcingRunResultsPage(command);
      expect(
        untitledResult.outcome === "loaded"
          ? untitledResult.rows[0]?.alsoIn?.threadTitle
          : undefined,
      ).toBeNull();

      const legacy = {
        decision: null,
        runId: null,
        runNumber: null,
        strategyId: null,
        threadNumber: null,
        threadTitle: null,
      };
      const outside = repository(
        envelope({ rowsJson: [{ ...duplicate, alsoIn: legacy }] }),
      );
      const outsideResult =
        await outside.port.loadSourcingRunResultsPage(command);
      expect(
        outsideResult.outcome === "loaded"
          ? outsideResult.rows[0]?.alsoIn
          : undefined,
      ).toEqual(legacy);
    });

    it("refuses a facet on a row that is not a duplicate", async () => {
      const { port } = repository(
        envelope({ rowsJson: [{ ...row, alsoIn: origin }] }),
      );
      await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
        safeDatabaseError,
      );
    });

    it("refuses a row without the key and a half-named origin", async () => {
      const withoutKey = Object.fromEntries(
        Object.entries(duplicate).filter(([key]) => key !== "alsoIn"),
      );
      const samples = [
        withoutKey,
        { ...duplicate, alsoIn: { ...origin, decision: null } },
        { ...duplicate, alsoIn: { ...origin, decision: "deleted" } },
        { ...duplicate, alsoIn: { ...origin, runNumber: 0 } },
        { ...duplicate, alsoIn: { ...origin, runId: "not-a-uuid" } },
        { ...duplicate, alsoIn: { ...origin, extra: true } },
        {
          ...duplicate,
          alsoIn: {
            decision: "approved",
            runId: null,
            runNumber: null,
            strategyId: null,
            threadNumber: null,
            threadTitle: null,
          },
        },
      ];
      for (const sample of samples) {
        const { port } = repository(envelope({ rowsJson: [sample] }));
        await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
          safeDatabaseError,
        );
      }
    });
  });

  it("passes the Decision filter as the twelfth argument, defaulting to all", async () => {
    const defaulted = repository(envelope());
    await defaulted.port.loadSourcingRunResultsPage(command);
    const defaultedValues = defaulted.execute.mock.calls[0]!.slice(1);
    expect(defaultedValues).toHaveLength(12);
    expect(defaultedValues[11]).toBe("all");
    expect(String(defaulted.execute.mock.calls[0]![0].join("?"))).toContain(
      "load_sourcing_run_results_filtered_page",
    );

    const undecided = repository(envelope());
    await undecided.port.loadSourcingRunResultsPage({
      ...command,
      review: "undecided",
    });
    const undecidedValues = undecided.execute.mock.calls[0]!.slice(1);
    expect(undecidedValues).toHaveLength(12);
    expect(undecidedValues[11]).toBe("undecided");
  });

  it("refuses an unknown Decision filter before SQL", async () => {
    const { port, execute } = repository([]);
    expect(
      await port.loadSourcingRunResultsPage({
        ...command,
        review: "bogus",
      } as unknown as typeof command),
    ).toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps a null completed timestamp while a run is evaluating", async () => {
    const { port } = repository(
      envelope({
        runJson: {
          ...run,
          completedAt: null,
          missingCount: 123,
          scoredCount: 1,
          status: "evaluating",
        },
      }),
    );
    const result = await port.loadSourcingRunResultsPage(command);
    expect(result).toMatchObject({
      outcome: "loaded",
      run: { completedAt: null, status: "evaluating" },
    });
  });

  it("refuses malformed JSON timestamps while preserving the safe error", async () => {
    for (const timestamp of [
      new Date("2026-09-18T00:11:00.000Z"),
      "2026-09-18T00:11:00",
      "2026-13-18T00:11:00+00:00",
      "not a timestamp",
      42,
    ]) {
      const { port } = repository(
        envelope({ runJson: { ...run, createdAt: timestamp } }),
      );
      await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
        safeDatabaseError,
      );
    }
    const { port } = repository(
      envelope({ runJson: { ...run, completedAt: "bad timestamp" } }),
    );
    await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("maps the empty filtered set without treating it as an absent run", async () => {
    const { port } = repository(
      envelope({
        rowsJson: [],
        paginationJson: {
          page: 1,
          pageSize: 25,
          totalCount: 0,
          totalPages: 0,
          rangeStart: 0,
          rangeEnd: 0,
          hasPrevious: false,
          hasNext: false,
        },
      }),
    );
    const result = await port.loadSourcingRunResultsPage({
      ...command,
      page: 1,
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      rows: [],
      run: { eligibleCount: 124 },
      pagination: { totalCount: 0 },
    });
  });

  it("loads the last page of a run that keeps more than 500 people", async () => {
    const { port } = repository(
      envelope({
        paginationJson: {
          page: 124,
          pageSize: 25,
          totalCount: 3_076,
          totalPages: 124,
          rangeStart: 3_076,
          rangeEnd: 3_076,
          hasPrevious: true,
          hasNext: false,
        },
      }),
    );
    const result = await port.loadSourcingRunResultsPage({
      ...command,
      page: 124,
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      pagination: { page: 124, totalCount: 3_076 },
    });
  });

  it("loads more than 500 company filter options", async () => {
    const { port } = repository(
      envelope({
        companyOptionsJson: Array.from({ length: 501 }, (_, index) => ({
          value: `name:company ${index}`,
          label: `Company ${index}`,
        })),
      }),
    );
    const result = await port.loadSourcingRunResultsPage(command);
    expect(result).toMatchObject({ outcome: "loaded" });
    expect(
      result.outcome === "loaded" ? result.companyOptions : [],
    ).toHaveLength(501);
  });

  it("refuses a row total above the sanity bound", async () => {
    const { port } = repository(
      envelope({
        paginationJson: {
          page: 4_001,
          pageSize: 25,
          totalCount: 100_001,
          totalPages: 4_001,
          rangeStart: 100_001,
          rangeEnd: 100_001,
          hasPrevious: true,
          hasNext: false,
        },
      }),
    );
    await expect(
      port.loadSourcingRunResultsPage({ ...command, page: 4_001 }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("maps a no-run refusal from a single exact envelope", async () => {
    const { port } = repository([
      {
        outcome: "no_completed_run",
        runJson: null,
        rowsJson: null,
        paginationJson: null,
        companyOptionsJson: null,
      },
    ]);
    expect(
      await port.loadSourcingRunResultsPage({ ...command, runId: null }),
    ).toEqual({ outcome: "no_completed_run" });
  });

  it("refuses mismatched run identity and dishonest score evidence", async () => {
    const { port } = repository(envelope({ runJson: { ...run, id: ids.job } }));
    await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
      safeDatabaseError,
    );
    const altered = repository(
      envelope({ rowsJson: [{ ...row, evaluatedScore: 79.9999, tier: 1 }] }),
    );
    await expect(
      altered.port.loadSourcingRunResultsPage(command),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses inconsistent count, order, and filter option envelopes", async () => {
    const samples = [
      { runJson: { ...run, scoredCount: 123 } },
      { paginationJson: { ...pagination, rangeEnd: 27 } },
      { rowsJson: [row, row] },
      {
        companyOptionsJson: [
          { value: "name:ramp", label: "Ramp" },
          { value: "name:ramp", label: "Ramp" },
        ],
      },
    ];
    for (const sample of samples) {
      const { port } = repository(envelope(sample));
      await expect(port.loadSourcingRunResultsPage(command)).rejects.toThrow(
        safeDatabaseError,
      );
    }
  });

  it("rejects malformed identity, page and company before SQL", async () => {
    for (const invalid of [
      { runId: "" },
      { page: 2_147_483_648 },
      { pageSize: 75 },
      { company: "name: Bad " },
      { company: "name:Bad\nName" },
    ]) {
      const { port, execute } = repository([]);
      expect(
        await port.loadSourcingRunResultsPage({
          ...command,
          ...invalid,
        } as typeof command),
      ).toEqual({ outcome: "role_not_found" });
      expect(execute).not.toHaveBeenCalled();
    }
  });

  const v4NullDetail = Object.freeze({
    ageBasis: null,
    companyHeadcount: null,
    companyStage: null,
    estimatedAge: null,
    graduationYear: null,
    inferredGender: null,
    stageMeasured: null,
    years: null,
  });
  const v5NullDetail = Object.freeze({ companyRoundOn: null });

  // S1 (PRO-300): the 10-arg checklist band filter.
  const checklistEvidence = Object.freeze({
    schemaVersion: 1,
    closeness: 0.75,
    requirements: [
      {
        id: "r1",
        status: "near",
        closeness: 0.75,
        evidence: {
          employer: "Acme",
          months: 9,
          promotions: 0,
          truncated: false,
        },
      },
    ],
  });
  const checklistRow = Object.freeze({
    ...row,
    band: "near_miss",
    checklistEvidence,
    displayedScore: 60,
    matchScore: 80,
  });
  // A stored v1 row is upgraded to the current v6 evidence shape on read:
  // each requirement's evidence gains the S3 (PRO-302) company-facts fields,
  // the PRO-308 age/graduation/gender/stage fields and the PRO-316 round date
  // as explicit nulls, the envelope gains a null PRO-343 evaluator version
  // (the evaluator was not versioned yet), and
  // the S6 (PRO-305) judgement fields default to "none"/null rather than
  // failing to parse.
  const expectedChecklistEvidence = Object.freeze({
    ...checklistEvidence,
    evaluatorVersion: null,
    judgement: { state: "none" },
    schemaVersion: 6,
    requirements: checklistEvidence.requirements.map((requirement) =>
      Object.freeze({
        ...requirement,
        evidence: Object.freeze({
          ...requirement.evidence,
          ...v4NullDetail,
          ...v5NullDetail,
          definitionId: null,
          growthMeasured: null,
          growthPctPerYear: null,
        }),
        judgement: null,
      }),
    ),
  });
  const checklistRun = Object.freeze({
    ...run,
    kind: "checklist",
    matchCount: 1,
    nearMissCount: 1,
    hiddenCount: 1,
  });

  it("maps a checklist row's band, evidence and scaled displayed score", async () => {
    const { port, execute } = repository(
      envelope({ rowsJson: [checklistRow], runJson: checklistRun }),
    );
    const result = await port.loadSourcingRunResultsPage({
      ...command,
      band: "near_miss",
      tier: "all",
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      run: {
        kind: "checklist",
        matchCount: 1,
        nearMissCount: 1,
        hiddenCount: 1,
      },
      rows: [
        {
          band: "near_miss",
          checklistEvidence: expectedChecklistEvidence,
          displayedScore: 60,
          matchScore: 80,
        },
      ],
    });
    expect(execute.mock.calls[0]).toContain("near_miss");
  });

  // A person already surfaced on an earlier run of the Role is stored as a
  // duplicate: it keeps its scanned band but is never evaluated.
  const duplicateChecklistRow = Object.freeze({
    ...row,
    band: "match",
    candidacyId: null,
    checklistEvidence: null,
    displayedScore: null,
    eligibility: "duplicate",
    evaluatedScore: null,
    evaluationKind: null,
    fullyScored: false,
    matchScore: null,
    rankingReason: null,
    tier: null,
  });

  it("maps a duplicate checklist row that has a band and no evidence", async () => {
    const { port } = repository(
      envelope({ rowsJson: [duplicateChecklistRow], runJson: checklistRun }),
    );
    const result = await port.loadSourcingRunResultsPage({
      ...command,
      band: "match",
      tier: "all",
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      rows: [
        {
          band: "match",
          candidacyId: null,
          checklistEvidence: null,
          eligibility: "duplicate",
          fullyScored: false,
        },
      ],
    });
  });

  it("refuses evidence on a never-evaluated row and a band without evidence on an eligible one", async () => {
    for (const rowJson of [
      { ...duplicateChecklistRow, checklistEvidence },
      {
        ...duplicateChecklistRow,
        eligibility: "suppressed",
        checklistEvidence,
      },
      { ...checklistRow, checklistEvidence: null },
    ]) {
      const { port } = repository(
        envelope({ rowsJson: [rowJson], runJson: checklistRun }),
      );
      await expect(
        port.loadSourcingRunResultsPage({ ...command, tier: "all" }),
      ).rejects.toThrow(safeDatabaseError);
    }
  });

  describe("checklist evidence upgrade to v6 (PRO-308, PRO-316, PRO-343)", () => {
    const v3Detail = {
      definitionId: "hg",
      employer: "Acme",
      growthMeasured: "today",
      growthPctPerYear: 31.5,
      months: 9,
      promotions: 1,
      truncated: false,
    };
    const stored = (
      schemaVersion: number,
      detail: object,
      extra = {},
      envelopeExtra = {},
    ) =>
      Object.freeze({
        ...checklistRow,
        checklistEvidence: {
          schemaVersion,
          closeness: 1,
          ...envelopeExtra,
          requirements: [
            {
              id: "r1",
              status: "pass",
              closeness: 1,
              evidence: detail,
              ...extra,
            },
          ],
          ...(schemaVersion >= 3 ? { judgement: { state: "complete" } } : {}),
        },
      });
    const loadEvidence = async (sample: unknown) => {
      const { port } = repository(
        envelope({ rowsJson: [sample], runJson: checklistRun }),
      );
      const result = await port.loadSourcingRunResultsPage({
        ...command,
        band: "all",
      });
      if (result.outcome !== "loaded") throw new Error("expected loaded");
      return result.rows[0]!.checklistEvidence;
    };

    it("upgrades a v2 row, preserving its values and nulling the new keys", async () => {
      const evidence = await loadEvidence(stored(2, v3Detail));
      expect(evidence).toMatchObject({
        evaluatorVersion: null,
        judgement: { state: "none" },
        schemaVersion: 6,
        requirements: [
          {
            evidence: { ...v4NullDetail, ...v5NullDetail, ...v3Detail },
            judgement: null,
          },
        ],
      });
    });

    it("upgrades a v3 row, keeping its judgement", async () => {
      const judgement = { explanation: "Led payments.", verdict: "met" };
      const evidence = await loadEvidence(stored(3, v3Detail, { judgement }));
      expect(evidence).toMatchObject({
        evaluatorVersion: null,
        judgement: { state: "complete" },
        schemaVersion: 6,
        requirements: [
          {
            evidence: { ...v4NullDetail, ...v5NullDetail, ...v3Detail },
            judgement,
          },
        ],
      });
    });

    it("upgrades a v4 row, keeping its values", async () => {
      const detail = { ...v4NullDetail, ...v3Detail, estimatedAge: 31 };
      const sample = stored(4, detail, { judgement: null });
      expect(await loadEvidence(sample)).toEqual({
        ...sample.checklistEvidence,
        requirements: [
          {
            ...sample.checklistEvidence.requirements[0],
            evidence: { ...detail, ...v5NullDetail },
          },
        ],
        evaluatorVersion: null,
        schemaVersion: 6,
      });
    });

    it("upgrades a v5 row, leaving the evaluator version unknown", async () => {
      const detail = {
        ...v4NullDetail,
        ...v3Detail,
        companyRoundOn: "2026-03-15",
        estimatedAge: 31,
      };
      const sample = stored(5, detail, { judgement: null });
      expect(await loadEvidence(sample)).toEqual({
        ...sample.checklistEvidence,
        evaluatorVersion: null,
        schemaVersion: 6,
      });
    });

    it("passes a v6 row through unchanged, with or without an evaluator version", async () => {
      const detail = {
        ...v4NullDetail,
        ...v3Detail,
        companyRoundOn: "2026-03-15",
        estimatedAge: 31,
      };
      for (const evaluatorVersion of [1, null]) {
        const sample = stored(
          6,
          detail,
          { judgement: null },
          { evaluatorVersion },
        );
        expect(await loadEvidence(sample)).toEqual(sample.checklistEvidence);
      }
    });

    it("passes a v7 row through unchanged and refuses one without evaluator version 2 or later", async () => {
      const detail = {
        ...v4NullDetail,
        ...v3Detail,
        companyRoundOn: "2026-03-15",
        estimatedAge: 31,
      };
      const v7 = {
        evaluatorVersion: 2,
        profileSchemaVersion: 5,
        provider: "exa",
      };
      const sample = stored(7, detail, { judgement: null }, v7);
      expect(await loadEvidence(sample)).toEqual(sample.checklistEvidence);
      for (const envelopeExtra of [
        {},
        { ...v7, evaluatorVersion: 1 },
        { ...v7, evaluatorVersion: null },
      ]) {
        const { port } = repository(
          envelope({
            rowsJson: [stored(7, detail, { judgement: null }, envelopeExtra)],
            runJson: checklistRun,
          }),
        );
        await expect(
          port.loadSourcingRunResultsPage({ ...command, band: "all" }),
        ).rejects.toThrow();
      }
    });

    it("refuses a v6 row whose evaluator version is missing or not a positive integer", async () => {
      for (const envelopeExtra of [
        {},
        { evaluatorVersion: 0 },
        { evaluatorVersion: 1.5 },
        { evaluatorVersion: "1" },
      ]) {
        const { port } = repository(
          envelope({
            rowsJson: [
              stored(
                6,
                { ...v4NullDetail, ...v5NullDetail, ...v3Detail },
                {},
                envelopeExtra,
              ),
            ],
            runJson: checklistRun,
          }),
        );
        await expect(
          port.loadSourcingRunResultsPage({ ...command, band: "all" }),
        ).rejects.toThrow(safeDatabaseError);
      }
    });

    it("refuses a v7 row", async () => {
      const { port } = repository(
        envelope({
          rowsJson: [
            stored(
              7,
              { ...v4NullDetail, ...v5NullDetail, ...v3Detail },
              {},
              { evaluatorVersion: 1 },
            ),
          ],
          runJson: checklistRun,
        }),
      );
      await expect(
        port.loadSourcingRunResultsPage({ ...command, band: "all" }),
      ).rejects.toThrow(safeDatabaseError);
    });
  });

  // PRO-302 S3 follow-up: `candidate_evaluations_kind_check` explicitly
  // allows a `checklist` row's `score` to be null (a version with no ranking
  // criteria has nothing to compute one from), but this reader's own
  // `evaluationKind === "checklist"` branch used to require a numeric score
  // regardless -- a real spec with an `employer_definition` requirement and
  // no ranking preference reproduced this and reached "Results aren't
  // available right now" for a genuinely valid, fully-scored Match row.
  it("accepts a checklist row with no ranking criteria and therefore no score", async () => {
    const unrankedChecklistRow = Object.freeze({
      ...checklistRow,
      band: "match",
      displayedScore: null,
      evaluatedScore: null,
      evaluationKind: "checklist",
      matchScore: null,
      tier: 1,
    });
    const { port } = repository(
      envelope({ rowsJson: [unrankedChecklistRow], runJson: checklistRun }),
    );
    const result = await port.loadSourcingRunResultsPage({
      ...command,
      band: "all",
      tier: "all",
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      rows: [
        {
          band: "match",
          displayedScore: null,
          evaluatedScore: null,
          evaluationKind: "checklist",
          matchScore: null,
        },
      ],
    });
  });

  it("defaults the band argument to 'all' for a caller that predates it", async () => {
    const { port, execute } = repository(envelope());
    await port.loadSourcingRunResultsPage(command);
    expect(execute.mock.calls[0]).toContain("all");
  });

  it("refuses a request that narrows both tier and band at once, before SQL", async () => {
    const { port, execute } = repository([]);
    expect(
      await port.loadSourcingRunResultsPage({
        ...command,
        band: "match",
      }),
    ).toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a checklist row whose band and evidence disagree, or whose displayed score contradicts a null match score", async () => {
    const samples = [
      { ...checklistRow, checklistEvidence: null },
      { ...checklistRow, band: null },
      { ...checklistRow, matchScore: null, displayedScore: 60 },
      { ...checklistRow, band: "hidden" },
    ];
    for (const sample of samples) {
      const { port } = repository(
        envelope({ rowsJson: [sample], runJson: checklistRun }),
      );
      await expect(
        port.loadSourcingRunResultsPage({ ...command, band: "all" }),
      ).rejects.toThrow(safeDatabaseError);
    }
  });
});

const pageId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("claimSourcingScanPage", () => {
  it("maps a claimed page row", async () => {
    const { port } = repository([
      {
        claimToken: ids.claim,
        companyId: ids.company,
        cursorIn: null,
        jobId: ids.job,
        leaseExpiresAt: new Date("2026-09-26T00:03:00.000Z"),
        nextEligibleAt: null,
        outcome: "page",
        pageId,
        pageOrdinal: 1,
        pageSize: 100,
        roleId: ids.role,
        runId: ids.run,
        specJson: { kind: "checklist" },
        poolAsOfDate: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 27000,
        stopReason: null,
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 1);
    expect(result.outcome).toBe("page");
    if (result.outcome !== "page") return;
    expect(result.pageId).toBe(pageId);
    expect(result.pageOrdinal).toBe(1);
    expect(result.cursorIn).toBeNull();
    expect(result.remainingCreditMilli).toBe(27000);
    expect(result.remainingCostMicroUsd).toBeNull();
    expect(result.variant).toBeNull();
  });

  const exaPageRow = {
    claimToken: ids.claim,
    companyId: ids.company,
    cursorIn: "1",
    jobId: ids.job,
    leaseExpiresAt: new Date("2026-09-26T00:03:00.000Z"),
    nextEligibleAt: null,
    outcome: "page",
    pageId,
    pageOrdinal: 2,
    pageSize: 100,
    poolAsOfDate: "2026-10-15",
    queryVariant: { numResults: 25, query: "staff engineers formerly at Acme" },
    remainingCostMicroUsd: "2493000",
    remainingCreditMilli: null,
    roleId: ids.role,
    runId: ids.run,
    specJson: { kind: "checklist", schemaVersion: 2 },
    stopReason: null,
    variantIndex: 1,
  };

  it("maps an Exa page row: its variant and its dollar headroom, and no credits", async () => {
    const { execute, port } = repository([exaPageRow]);
    const result = await port.claimSourcingScanPage(ids.job, 2);
    expect(result).toMatchObject({
      outcome: "page",
      pageOrdinal: 2,
      poolAsOfDate: "2026-10-15",
      remainingCostMicroUsd: 2_493_000,
      remainingCreditMilli: null,
      variant: {
        index: 1,
        numResults: 25,
        query: "staff engineers formerly at Acme",
      },
    });
    expect(
      String((execute.mock.calls[0]![0] as readonly string[]).join("?")),
    ).toContain("private.claim_sourcing_run_page_v2(");
  });

  it.each([
    ["a variant that is not an object", { queryVariant: "just a string" }],
    [
      "a variant with no query",
      { queryVariant: { numResults: 10, query: "" } },
    ],
    [
      "a variant asking for more than a hundred results",
      { queryVariant: { numResults: 101, query: "q" } },
    ],
    ["credits beside a variant", { remainingCreditMilli: 1000 }],
    ["a negative dollar headroom", { remainingCostMicroUsd: -1 }],
    ["a variant index that is not a count", { variantIndex: -1 }],
  ])("refuses an Exa page row with %s", async (_name, override) => {
    const { port } = repository([{ ...exaPageRow, ...override }]);
    await expect(port.claimSourcingScanPage(ids.job, 2)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("refuses a Crust page row that carries a variant or a dollar headroom", async () => {
    const crustRow = {
      ...exaPageRow,
      queryVariant: null,
      remainingCostMicroUsd: null,
      remainingCreditMilli: 27000,
      variantIndex: null,
    };
    for (const override of [
      { queryVariant: { numResults: 10, query: "q" } },
      { remainingCostMicroUsd: 5 },
    ]) {
      const { port } = repository([{ ...crustRow, ...override }]);
      await expect(port.claimSourcingScanPage(ids.job, 2)).rejects.toThrow(
        safeDatabaseError,
      );
    }
  });

  it("carries the pinned spec on an Exa run's stop", async () => {
    const { port } = repository([
      {
        ...exaPageRow,
        outcome: "stop",
        pageId: null,
        pageOrdinal: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        stopReason: "pool_exhausted",
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 4);
    expect(result).toMatchObject({
      outcome: "stop",
      specJson: { kind: "checklist", schemaVersion: 2 },
      stopReason: "pool_exhausted",
    });
  });

  it.each([null, -1, 1.5, "27000"])(
    "refuses a page claim whose remaining budget is %s",
    async (remainingCreditMilli) => {
      const { port } = repository([
        {
          claimToken: ids.claim,
          companyId: ids.company,
          cursorIn: null,
          jobId: ids.job,
          leaseExpiresAt: new Date("2026-09-26T00:03:00.000Z"),
          nextEligibleAt: null,
          outcome: "page",
          pageId,
          pageOrdinal: 1,
          pageSize: 100,
          roleId: ids.role,
          runId: ids.run,
          specJson: { kind: "checklist" },
          poolAsOfDate: null,
          queryVariant: null,
          remainingCostMicroUsd: null,
          remainingCreditMilli,
          stopReason: null,
          variantIndex: null,
        },
      ]);
      await expect(port.claimSourcingScanPage(ids.job, 1)).rejects.toThrow(
        safeDatabaseError,
      );
    },
  );

  it("maps a waiting row without exposing a page", async () => {
    const { port } = repository([
      {
        claimToken: null,
        companyId: null,
        cursorIn: null,
        jobId: ids.job,
        leaseExpiresAt: null,
        nextEligibleAt: new Date("2026-09-26T00:00:02.000Z"),
        outcome: "waiting",
        pageId: null,
        pageOrdinal: null,
        pageSize: null,
        roleId: null,
        runId: ids.run,
        specJson: null,
        poolAsOfDate: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: null,
        stopReason: null,
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 2);
    expect(result).toEqual({
      nextEligibleAt: "2026-09-26T00:00:02.000Z",
      outcome: "waiting",
    });
  });

  it("maps a stop row with its reason and a fresh claim token", async () => {
    const { port } = repository([
      {
        claimToken: ids.claim,
        companyId: null,
        cursorIn: null,
        jobId: ids.job,
        leaseExpiresAt: new Date("2026-09-26T00:03:00.000Z"),
        nextEligibleAt: null,
        outcome: "stop",
        pageId: null,
        pageOrdinal: null,
        pageSize: null,
        roleId: null,
        runId: ids.run,
        specJson: null,
        poolAsOfDate: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: null,
        stopReason: "target_reached",
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 3);
    expect(result).toEqual({
      claimToken: ids.claim,
      jobId: ids.job,
      outcome: "stop",
      runId: ids.run,
      specJson: null,
      stopReason: "target_reached",
    });
  });

  it("maps a bare outcome without throwing", async () => {
    const { port } = repository([
      {
        claimToken: null,
        companyId: null,
        cursorIn: null,
        jobId: ids.job,
        leaseExpiresAt: null,
        nextEligibleAt: null,
        outcome: "already_settled",
        pageId: null,
        pageOrdinal: null,
        pageSize: null,
        roleId: null,
        runId: null,
        specJson: null,
        poolAsOfDate: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: null,
        stopReason: null,
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 1);
    expect(result).toEqual({ outcome: "already_settled" });
  });

  it("maps a requester the claim found inactive to its own outcome", async () => {
    const { port } = repository([
      {
        claimToken: null,
        companyId: null,
        cursorIn: null,
        jobId: ids.job,
        leaseExpiresAt: null,
        nextEligibleAt: null,
        outcome: "requester_inactive",
        pageId: null,
        pageOrdinal: null,
        pageSize: null,
        roleId: null,
        runId: ids.run,
        specJson: null,
        poolAsOfDate: null,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: null,
        stopReason: null,
        variantIndex: null,
      },
    ]);
    const result = await port.claimSourcingScanPage(ids.job, 1);
    expect(result).toEqual({ outcome: "requester_inactive" });
  });

  it("refuses an invalid ordinal without querying", async () => {
    const { port, execute } = repository([]);
    const result = await port.claimSourcingScanPage(ids.job, 0);
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("markSourcingScanPageDispatched", () => {
  it("maps a dispatched outcome", async () => {
    const { port } = repository([{ outcome: "dispatched" }]);
    const result = await port.markSourcingScanPageDispatched({
      claimToken: ids.claim,
      jobId: ids.job,
      pageId,
    });
    expect(result).toEqual({ outcome: "dispatched" });
  });
});

describe("settleSourcingScanPage", () => {
  const settleCommand = Object.freeze({
    claimToken: ids.claim,
    creditsUsedMilli: 1000,
    cursorOut: null,
    cursorState: "provider_exhausted" as const,
    failureCode: null,
    jobId: ids.job,
    outcome: "persisted" as const,
    pageId,
    poolTotalCount: 1,
    requirementPassCounts: [{ id: "r1", passedCount: 1 }],
    returnedCount: 1,
  });

  it("maps a persisted settlement's derived run counts", async () => {
    const { port } = repository([
      {
        hiddenCount: 0,
        matchCount: 1,
        nearMissCount: 0,
        outcome: "persisted",
        scannedCount: 1,
      },
    ]);
    const result = await port.settleSourcingScanPage(settleCommand);
    expect(result).toEqual({
      hiddenCount: 0,
      matchCount: 1,
      nearMissCount: 0,
      outcome: "persisted",
      scannedCount: 1,
    });
  });

  it("maps a replay without throwing", async () => {
    const { port } = repository([
      {
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        outcome: "replayed",
        scannedCount: null,
      },
    ]);
    const result = await port.settleSourcingScanPage(settleCommand);
    expect(result.outcome).toBe("replayed");
  });
});

describe("deadLetterSourcingScan", () => {
  it("maps a dead_lettered outcome", async () => {
    const { port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    const result = await port.deadLetterSourcingScan(ids.job);
    expect(result).toEqual({ outcome: "dead_lettered" });
  });

  it("maps a busy outcome to an ISO retry timestamp", async () => {
    const { port } = repository([
      {
        leaseExpiresAt: new Date("2026-09-26T00:03:00.000Z"),
        outcome: "busy",
      },
    ]);
    const result = await port.deadLetterSourcingScan(ids.job);
    expect(result).toEqual({
      outcome: "busy",
      retryAt: "2026-09-26T00:03:00.000Z",
    });
  });

  it("defaults the failure code to workflow_retries_exhausted", async () => {
    const { execute, port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    await port.deadLetterSourcingScan(ids.job);
    const call = execute.mock.calls[0]!;
    expect(call[2]).toBe("workflow_retries_exhausted");
  });

  it("passes a given failure code through to the door", async () => {
    const { execute, port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    await port.deadLetterSourcingScan(ids.job, "provider_rate_limited");
    const call = execute.mock.calls[0]!;
    expect(call[2]).toBe("provider_rate_limited");
  });
});

describe("completeSourcingChecklistRescore", () => {
  it("maps an evaluating outcome for a rescore that still awaits the AI judge", async () => {
    const { port } = repository([
      {
        hiddenCount: 0,
        matchCount: 2,
        nearMissCount: 1,
        notRecheckedCount: 0,
        outcome: "evaluating",
        runId: ids.run,
      },
    ]);
    expect(
      await port.completeSourcingChecklistRescore({
        claimToken: ids.claim,
        jobId: ids.job,
      }),
    ).toMatchObject({ outcome: "evaluating", runId: ids.run });
  });
});

describe("drawSourcingLabelSamples", () => {
  const now = new Date("2026-10-12T10:41:00.000Z");

  it("calls the worker-only draw door and maps its counts", async () => {
    const { execute, port } = repository([{ runsDrawn: 3, samplesDrawn: 21 }]);
    expect(
      await port.drawSourcingLabelSamples({ batchSize: 25, now, perKind: 5 }),
    ).toEqual({ runsDrawn: 3, samplesDrawn: 21 });
    const [strings, ...values] = execute.mock.calls[0]!;
    const sql = String(strings.join("?"));
    expect(sql).toContain("private.draw_sourcing_label_samples");
    expect(sql).toContain("?::pg_catalog.int4");
    expect(sql).toContain("?::pg_catalog.timestamptz");
    expect(values).toEqual([25, 5, now]);
  });

  it.each([
    { batchSize: 0, perKind: 5 },
    { batchSize: 51, perKind: 5 },
    { batchSize: 25, perKind: 0 },
    { batchSize: 25, perKind: 51 },
    { batchSize: 1.5, perKind: 5 },
  ])("refuses invalid sizes %j without a query", async (sizes) => {
    const { execute, port } = repository([{ runsDrawn: 0, samplesDrawn: 0 }]);
    await expect(
      port.drawSourcingLabelSamples({ ...sizes, now }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an invalid clock without a query", async () => {
    const { execute, port } = repository([{ runsDrawn: 0, samplesDrawn: 0 }]);
    await expect(
      port.drawSourcingLabelSamples({
        batchSize: 25,
        now: new Date("not a date"),
        perKind: 5,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [] },
    { rows: [{ runsDrawn: 1 }] },
    { rows: [{ runsDrawn: -1, samplesDrawn: 0 }] },
    { rows: [{ runsDrawn: 1, samplesDrawn: 1.5 }] },
    { rows: [{ extra: true, runsDrawn: 1, samplesDrawn: 2 }] },
    {
      rows: [
        { runsDrawn: 1, samplesDrawn: 2 },
        { runsDrawn: 1, samplesDrawn: 2 },
      ],
    },
  ])("maps a malformed result %j to the safe error", async ({ rows }) => {
    const { port } = repository(rows);
    await expect(
      port.drawSourcingLabelSamples({ batchSize: 25, now, perKind: 5 }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("maps a failing query to the safe error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    const port = createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    );
    await expect(
      port.drawSourcingLabelSamples({ batchSize: 25, now, perKind: 5 }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("redactExpiredAutonomousRejectProfiles", () => {
  const now = new Date("2026-11-21T10:23:00.000Z");

  it("calls the worker-only redaction door and maps its count", async () => {
    const { execute, port } = repository([{ redactedCount: 7 }]);
    expect(
      await port.redactExpiredAutonomousRejectProfiles({ batchSize: 250, now }),
    ).toBe(7);
    const [strings, ...values] = execute.mock.calls[0]!;
    const sql = String(strings.join("?"));
    expect(sql).toContain(
      "private.redact_expired_autonomous_reject_profiles_v3",
    );
    expect(sql).toContain("?::pg_catalog.int4");
    expect(sql).toContain("?::pg_catalog.timestamptz");
    expect(values).toEqual([250, now]);
  });

  it.each([0, 251, 1.5, -1])(
    "refuses a batch size of %s without a query",
    async (batchSize) => {
      const { execute, port } = repository([{ redactedCount: 0 }]);
      await expect(
        port.redactExpiredAutonomousRejectProfiles({ batchSize, now }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("refuses an invalid clock without a query", async () => {
    const { execute, port } = repository([{ redactedCount: 0 }]);
    await expect(
      port.redactExpiredAutonomousRejectProfiles({
        batchSize: 250,
        now: new Date("not a date"),
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [] },
    { rows: [{ redactedCount: -1 }] },
    { rows: [{ redactedCount: 1.5 }] },
    { rows: [{ redactedCount: 251 }] },
    { rows: [{ extra: true, redactedCount: 1 }] },
    { rows: [{ redactedCount: 1 }, { redactedCount: 1 }] },
  ])("maps a malformed result %j to the safe error", async ({ rows }) => {
    const { port } = repository(rows);
    await expect(
      port.redactExpiredAutonomousRejectProfiles({ batchSize: 250, now }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("maps a failing query to the safe error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    const port = createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    );
    await expect(
      port.redactExpiredAutonomousRejectProfiles({ batchSize: 250, now }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
