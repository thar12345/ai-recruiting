import { describe, expect, it, vi } from "vitest";

import {
  linkedInImportMaximumRows,
  sourcingChecklistSpecV2Schema,
} from "@provena/contracts";

import {
  floorImportBand,
  isCanonicalLinkedInImportUrl,
  loadLinkedInImports,
  loadLinkedInImportsByThread,
  loadLinkedInImportStatus,
  requestLinkedInImport,
  runLinkedInImportRow,
  unavailableLinkedInProfileEnrich,
  type ClaimLinkedInImportRowPortResult,
  type LinkedInImportReadPort,
  type LinkedInImportRequestPort,
  type LinkedInImportRunPort,
  type LinkedInProfileEnrichOutcome,
  type LinkedInProfileEnrichPort,
  type RequestLinkedInImportCommand,
} from "../src/linkedin-import.ts";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  claim: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  company: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  correlation: "33333333-3333-4333-8333-333333333333",
  importRow: "99999999-9999-4999-8999-999999999999",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  role: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  strategy: "44444444-4444-4444-8444-444444444444",
  version: "55555555-5555-4555-8555-555555555555",
});

const url = "https://www.linkedin.com/in/jane-doe-import";

const requestCommand: RequestLinkedInImportCommand = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  correlationId: ids.correlation,
  idempotencyKey: "import-1",
  roleId: ids.role,
  strategyId: ids.strategy,
  urls: [url],
  versionId: ids.version,
  versionLockVersion: BigInt(3),
});

const created = Object.freeze({
  companyId: ids.company,
  importId: "66666666-6666-4666-8666-666666666666",
  jobId: ids.job,
  outboxEventId: "77777777-7777-4777-8777-777777777777",
  outcome: "created" as const,
  roleId: ids.role,
  runId: ids.run,
  runNumber: 4,
  wasReplayed: false,
});

function requestPort(
  result: Awaited<
    ReturnType<LinkedInImportRequestPort["requestLinkedInImport"]>
  >,
): LinkedInImportRequestPort {
  return { requestLinkedInImport: vi.fn().mockResolvedValue(result) };
}

describe("isCanonicalLinkedInImportUrl", () => {
  it.each([
    ["https://www.linkedin.com/in/jane-doe", true],
    ["https://www.linkedin.com/in/jane-doe/", false],
    ["http://www.linkedin.com/in/jane-doe", false],
    ["https://linkedin.com/in/jane-doe", false],
    ["https://www.linkedin.com/in/Jane-Doe", false],
    ["https://www.linkedin.com/company/acme", false],
    ["not a url", false],
  ])("%s -> %s", (value, expected) => {
    expect(isCanonicalLinkedInImportUrl(value)).toBe(expected);
  });
});

describe("requestLinkedInImport", () => {
  it("writes intent through the port and returns the created import", async () => {
    const port = requestPort(created);
    const result = await requestLinkedInImport(port, requestCommand);
    expect(result).toEqual({
      import: {
        companyId: ids.company,
        importId: created.importId,
        jobId: ids.job,
        outboxEventId: created.outboxEventId,
        roleId: ids.role,
        runId: ids.run,
        runNumber: 4,
        wasReplayed: false,
      },
      ok: true,
    });
    expect(port.requestLinkedInImport).toHaveBeenCalledWith(requestCommand);
  });

  it("returns a replay with no outbox row to wake", async () => {
    const result = await requestLinkedInImport(
      requestPort({
        ...created,
        outboxEventId: null,
        outcome: "replayed",
        wasReplayed: true,
      }),
      requestCommand,
    );
    expect(result).toMatchObject({
      import: { outboxEventId: null, wasReplayed: true },
      ok: true,
    });
  });

  it.each([
    ["actor_forbidden", "linkedin_import_forbidden", "forbidden"],
    ["checklist_required", "linkedin_import_checklist_required", "conflict"],
    ["conflict", "linkedin_import_conflict", "conflict"],
    ["idempotency_conflict", "linkedin_import_conflict", "conflict"],
    ["import_active", "import_active", "conflict"],
    ["invalid_request", "linkedin_import_invalid", "validation"],
    ["not_approved", "linkedin_import_not_approved", "conflict"],
    [
      "role_brain_not_approved",
      "linkedin_import_role_brain_not_approved",
      "conflict",
    ],
    ["role_inactive", "linkedin_import_role_inactive", "conflict"],
    ["role_locked", "linkedin_import_role_locked", "conflict"],
    ["role_not_found", "linkedin_import_role_not_found", "not_found"],
    ["thread_archived", "linkedin_import_thread_archived", "conflict"],
    ["thread_not_found", "linkedin_import_thread_not_found", "not_found"],
  ] as const)("maps the refusal %s to %s", async (outcome, code, kind) => {
    const result = await requestLinkedInImport(
      requestPort({ outcome }),
      requestCommand,
    );
    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it.each([
    ["no URL", { urls: [] }],
    [
      "more URLs than the cap",
      {
        urls: Array.from(
          { length: linkedInImportMaximumRows + 1 },
          (_, index) => `https://www.linkedin.com/in/person-${index}`,
        ),
      },
    ],
    ["a repeated URL", { urls: [url, url] }],
    ["a URL that is not canonical", { urls: ["https://linkedin.com/in/x/"] }],
    ["a blank idempotency key", { idempotencyKey: " " }],
    ["an overlong idempotency key", { idempotencyKey: "k".repeat(201) }],
    ["a negative lock version", { versionLockVersion: BigInt(-1) }],
    [
      "a lock version past bigint",
      { versionLockVersion: BigInt("9223372036854775808") },
    ],
    ["an actor that is not a UUID", { actorMemberId: "member" }],
    ["a role that is not a UUID", { roleId: "role" }],
  ] as const)(
    "refuses %s without calling the port",
    async (_name, override) => {
      const port = requestPort(created);
      const result = await requestLinkedInImport(port, {
        ...requestCommand,
        ...override,
      });
      expect(result).toEqual({
        error: { code: "linkedin_import_invalid", kind: "validation" },
        ok: false,
      });
      expect(port.requestLinkedInImport).not.toHaveBeenCalled();
    },
  );

  it("accepts exactly the maximum number of URLs", async () => {
    const port = requestPort(created);
    const result = await requestLinkedInImport(port, {
      ...requestCommand,
      urls: Array.from(
        { length: linkedInImportMaximumRows },
        (_, index) => `https://www.linkedin.com/in/person-${index}`,
      ),
    });
    expect(result.ok).toBe(true);
  });
});

describe("loading imports", () => {
  const command = Object.freeze({
    actorAuthUserId: ids.actorAuth,
    actorMemberId: ids.actorMember,
    roleId: ids.role,
  });
  const readPort = (
    overrides: Partial<LinkedInImportReadPort> = {},
  ): LinkedInImportReadPort => ({
    loadLinkedInImports: vi
      .fn()
      .mockResolvedValue({ imports: [], outcome: "loaded" }),
    loadLinkedInImportsByThread: vi
      .fn()
      .mockResolvedValue({ imports: [], outcome: "loaded" }),
    loadLinkedInImportStatus: vi
      .fn()
      .mockResolvedValue({ active: null, outcome: "loaded" }),
    ...overrides,
  });

  it("returns the loaded imports and the loaded status", async () => {
    const port = readPort();
    await expect(loadLinkedInImports(port, command)).resolves.toEqual({
      imports: [],
      ok: true,
    });
    await expect(loadLinkedInImportStatus(port, command)).resolves.toEqual({
      active: null,
      ok: true,
    });
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "not_found"],
  ] as const)("reads the refusal %s as %s", async (outcome, code) => {
    const port = readPort({
      loadLinkedInImports: vi.fn().mockResolvedValue({ outcome }),
      loadLinkedInImportStatus: vi.fn().mockResolvedValue({ outcome }),
    });
    await expect(loadLinkedInImports(port, command)).resolves.toEqual({
      error: { code },
      ok: false,
    });
    await expect(loadLinkedInImportStatus(port, command)).resolves.toEqual({
      error: { code },
      ok: false,
    });
  });

  describe("by chat", () => {
    const byThread = { ...command, strategyId: ids.strategy };

    it("returns the chat's imports", async () => {
      const port = readPort();
      await expect(
        loadLinkedInImportsByThread(port, byThread),
      ).resolves.toEqual({ imports: [], ok: true });
      expect(port.loadLinkedInImportsByThread).toHaveBeenCalledWith(byThread);
    });

    it.each([
      ["actor_forbidden", "forbidden"],
      ["role_not_found", "not_found"],
      ["thread_not_found", "not_found"],
    ] as const)("reads the refusal %s as %s", async (outcome, code) => {
      const port = readPort({
        loadLinkedInImportsByThread: vi.fn().mockResolvedValue({ outcome }),
      });
      await expect(
        loadLinkedInImportsByThread(port, byThread),
      ).resolves.toEqual({ error: { code }, ok: false });
    });

    it.each(["roleId", "strategyId", "actorMemberId", "actorAuthUserId"])(
      "refuses a %s that is not a UUID before reading",
      async (key) => {
        const port = readPort();
        await expect(
          loadLinkedInImportsByThread(port, { ...byThread, [key]: "nope" }),
        ).resolves.toEqual({ error: { code: "invalid_request" }, ok: false });
        expect(port.loadLinkedInImportsByThread).not.toHaveBeenCalled();
      },
    );
  });

  it("refuses an identifier that is not a UUID before reading", async () => {
    const port = readPort();
    const bad = { ...command, roleId: "nope" };
    await expect(loadLinkedInImports(port, bad)).resolves.toEqual({
      error: { code: "invalid_request" },
      ok: false,
    });
    await expect(loadLinkedInImportStatus(port, bad)).resolves.toEqual({
      error: { code: "invalid_request" },
      ok: false,
    });
    expect(port.loadLinkedInImports).not.toHaveBeenCalled();
    expect(port.loadLinkedInImportStatus).not.toHaveBeenCalled();
  });
});

describe("floorImportBand", () => {
  it.each([
    ["match", "match"],
    ["near_miss", "near_miss"],
    ["hidden", "near_miss"],
  ] as const)("%s -> %s", (band, expected) => {
    expect(floorImportBand(band)).toBe(expected);
  });
});

describe("unavailableLinkedInProfileEnrich", () => {
  it("fails closed and reports that nothing was dispatched", async () => {
    await expect(
      unavailableLinkedInProfileEnrich.enrich(
        { phase: "profile", profileUrl: url },
        { correlationId: ids.job, deadline: new Date() },
      ),
    ).resolves.toEqual({
      dispatched: false,
      errorCode: "provider_not_configured",
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
    });
  });
});

const checklistSpec = Object.freeze({
  definitions: [] as const,
  filters: [
    {
      companyIds: null,
      field: "current_title" as const,
      max: null,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: ["Founding Account Executive"],
    },
  ],
  kind: "checklist" as const,
  notes: { answers: [], assumptions: [] },
  ranking: [],
  requirements: [
    {
      allowance: { max: null, min: null },
      id: "r1",
      label: "Held a founding title",
      origin: "member" as const,
      rule: {
        kind: "title_held" as const,
        scope: "any" as const,
        values: ["Founding Account Executive"],
      },
    },
    {
      allowance: { max: null, min: null },
      id: "r2",
      label: "Held a chief title",
      origin: "member" as const,
      rule: {
        kind: "title_held" as const,
        scope: "any" as const,
        values: ["Chief Astronaut"],
      },
    },
  ],
  schemaVersion: 1 as const,
  sort: "stable" as const,
});

function profile(
  profileUrl: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    basic_profile: {
      current_title: "Founding Account Executive",
      headline: "Sales @ Acme",
      name: "Jane Doe",
    },
    crustdata_person_id: 4_402_117,
    education: { schools: [] },
    experience: {
      employment_details: {
        current: [
          {
            crustdata_company_id: 1,
            end_date: null,
            name: "Acme",
            start_date: "2022-01-01T00:00:00",
            title: "Founding Account Executive",
          },
        ],
        past: [],
      },
    },
    social_handles: {
      professional_network_identifier: { profile_url: profileUrl },
    },
    ...overrides,
  };
}

const checklistSpecV2 = sourcingChecklistSpecV2Schema.parse({
  definitions: [],
  kind: "checklist",
  notes: { answers: [], assumptions: [] },
  queryPlan: {
    schemaVersion: 1,
    variants: [{ numResults: 10, query: "founding account executives" }],
  },
  ranking: [],
  requirements: checklistSpec.requirements,
  schemaVersion: 2,
});

const rowClaim = Object.freeze({
  claimToken: ids.claim,
  companyId: ids.company,
  importRowId: ids.importRow,
  jobId: ids.job,
  linkedinUrl: url,
  outcome: "row" as const,
  poolAsOfDate: "2026-10-01",
  remainingCreditMilli: 250_000,
  roleId: ids.role,
  rowOrdinal: 2,
  runId: ids.run,
  specJson: checklistSpec,
});

const clock = { now: () => new Date("2026-10-19T00:00:00.000Z") };

const matched = (
  personData: Record<string, unknown>,
): LinkedInProfileEnrichOutcome => ({
  dispatched: true,
  metadata: { creditsUsedMilli: 1000 },
  outcome: "accepted",
  value: { matchStatus: "matched", personData },
});

function runPort(
  claim: ClaimLinkedInImportRowPortResult,
  overrides: Partial<LinkedInImportRunPort> = {},
): LinkedInImportRunPort {
  return {
    claimLinkedInImportRow: vi.fn().mockResolvedValue(claim),
    completeLinkedInImport: vi.fn(),
    deadLetterLinkedInImport: vi.fn(),
    persistSourcingRunChunk: vi.fn().mockResolvedValue({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 1,
      runDuplicateCount: 0,
    }),
    settleLinkedInImportRow: vi
      .fn()
      .mockResolvedValue({ outcome: "settled" as const }),
    ...overrides,
  };
}

function enrichPort(
  outcome: LinkedInProfileEnrichOutcome | Error,
): LinkedInProfileEnrichPort & { enrich: ReturnType<typeof vi.fn> } {
  return {
    enrich: vi.fn(async () => {
      if (outcome instanceof Error) throw outcome;
      return outcome;
    }),
    provider: "crust",
  };
}

function persistedChunk(port: LinkedInImportRunPort) {
  return vi.mocked(port.persistSourcingRunChunk).mock.calls[0]?.[0];
}

function settledWith(port: LinkedInImportRunPort) {
  return vi.mocked(port.settleLinkedInImportRow).mock.calls.map(([c]) => c);
}

describe("runLinkedInImportRow claim branches", () => {
  it.each(["row_settled", "duplicate", "suppressed", "ambiguous"] as const)(
    "continues past a %s row without a fetch or a persist",
    async (outcome) => {
      const port = runPort({ outcome });
      const enrich = enrichPort(matched(profile(url)));
      await expect(
        runLinkedInImportRow(port, enrich, ids.job, 2, clock),
      ).resolves.toEqual({ outcome: "continue" });
      expect(enrich.enrich).not.toHaveBeenCalled();
      expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
      expect(port.settleLinkedInImportRow).not.toHaveBeenCalled();
    },
  );

  it("returns the wake time of a rate-gated row", async () => {
    const port = runPort({
      nextEligibleAt: "2026-10-19T00:00:02.000Z",
      outcome: "waiting",
    });
    const enrich = enrichPort(matched(profile(url)));
    await expect(
      runLinkedInImportRow(port, enrich, ids.job, 2, clock),
    ).resolves.toEqual({
      nextEligibleAt: "2026-10-19T00:00:02.000Z",
      outcome: "waiting",
    });
    expect(enrich.enrich).not.toHaveBeenCalled();
  });

  it.each(["already_settled", "not_found", "role_inactive"] as const)(
    "passes %s through",
    async (outcome) => {
      const port = runPort({ outcome });
      await expect(
        runLinkedInImportRow(
          port,
          enrichPort(matched(profile(url))),
          ids.job,
          2,
          clock,
        ),
      ).resolves.toEqual({ outcome });
    },
  );

  describe("the stop past the last row", () => {
    const stop = {
      claimToken: ids.claim,
      jobId: ids.job,
      outcome: "stop",
      runId: ids.run,
    } as const;

    it.each(["completed", "evaluating", "replayed"] as const)(
      "completes the import when the database answers %s",
      async (outcome) => {
        const port = runPort(stop, {
          completeLinkedInImport: vi
            .fn()
            .mockResolvedValue({ netNewCount: 1, outcome, runId: ids.run }),
        });
        await expect(
          runLinkedInImportRow(
            port,
            enrichPort(matched(profile(url))),
            ids.job,
            9,
            clock,
          ),
        ).resolves.toEqual({ outcome: "completed", runId: ids.run });
        expect(port.completeLinkedInImport).toHaveBeenCalledWith({
          claimToken: ids.claim,
          jobId: ids.job,
        });
      },
    );

    it("reports a role that went inactive", async () => {
      const port = runPort(stop, {
        completeLinkedInImport: vi.fn().mockResolvedValue({
          netNewCount: null,
          outcome: "role_inactive",
          runId: null,
        }),
      });
      await expect(
        runLinkedInImportRow(
          port,
          enrichPort(matched(profile(url))),
          ids.job,
          9,
          clock,
        ),
      ).resolves.toEqual({ outcome: "role_inactive" });
    });

    it.each(["rows_unsettled", "stale", "lease_expired"] as const)(
      "fails the step when completion answers %s",
      async (outcome) => {
        const port = runPort(stop, {
          completeLinkedInImport: vi
            .fn()
            .mockResolvedValue({ netNewCount: null, outcome, runId: null }),
        });
        await expect(
          runLinkedInImportRow(
            port,
            enrichPort(matched(profile(url))),
            ids.job,
            9,
            clock,
          ),
        ).resolves.toEqual({ outcome: "failed" });
      },
    );
  });
});

describe("runLinkedInImportRow a claimed row", () => {
  it("fetches once, evaluates, persists one row and settles it imported", async () => {
    const port = runPort(rowClaim);
    const enrich = enrichPort(matched(profile(url)));

    await expect(
      runLinkedInImportRow(port, enrich, ids.job, 2, clock),
    ).resolves.toEqual({ outcome: "continue" });

    expect(enrich.enrich).toHaveBeenCalledOnce();
    expect(enrich.enrich).toHaveBeenCalledWith(
      { phase: "profile", profileUrl: url },
      {
        correlationId: ids.job,
        deadline: new Date("2026-10-19T00:00:30.000Z"),
      },
    );
    const persist = vi.mocked(port.persistSourcingRunChunk).mock.calls;
    expect(persist).toHaveLength(1);
    const chunk = persist[0]?.[0];
    expect(chunk).toMatchObject({ claimToken: ids.claim, jobId: ids.job });
    expect(chunk?.rows).toHaveLength(1);
    expect(chunk?.rows[0]).toMatchObject({
      linkedinUrl: url,
      matchRank: 2,
    });
    expect(settledWith(port)).toEqual([
      {
        claimToken: ids.claim,
        companyCreditsUsedMilli: null,
        creditsUsedMilli: 1000,
        errorCode: null,
        importRowId: ids.importRow,
        jobId: ids.job,
        outcome: "imported",
      },
    ]);
  });

  it("stores the numeric provider id as the string a search stores", async () => {
    const port = runPort(rowClaim);
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url))),
      ids.job,
      2,
      clock,
    );
    const chunk = persistedChunk(port);
    expect(JSON.stringify(chunk?.rows[0])).toContain('"4402117"');
  });

  it("stores a profile that reports no address under the matched URL", async () => {
    const port = runPort(rowClaim);
    await runLinkedInImportRow(
      port,
      enrichPort(
        matched(
          profile(url, {
            social_handles: { professional_network_identifier: {} },
          }),
        ),
      ),
      ids.job,
      2,
      clock,
    );
    const chunk = persistedChunk(port);
    expect(chunk?.rows[0]?.linkedinUrl).toBe(url);
  });

  it("floors a profile the checklist would hide at Near miss, keeping its evidence", async () => {
    const port = runPort(rowClaim);
    await runLinkedInImportRow(
      port,
      enrichPort(
        matched(
          profile(url, {
            basic_profile: {
              current_title: "Plumber",
              headline: "Pipes",
              name: "Jane Doe",
            },
            experience: {
              employment_details: {
                current: [
                  {
                    crustdata_company_id: 1,
                    end_date: null,
                    name: "Acme",
                    start_date: "2022-01-01T00:00:00",
                    title: "Plumber",
                  },
                ],
                past: [],
              },
            },
          }),
        ),
      ),
      ids.job,
      2,
      clock,
    );
    const chunk = persistedChunk(port);
    const row = chunk?.rows[0];
    expect(row?.band).toBe("near_miss");
    expect(
      row?.checklistEvidence?.requirements.map(
        (requirement) => requirement.status,
      ),
    ).toEqual(["fail", "fail"]);
    expect(settledWith(port)[0]?.outcome).toBe("imported");
  });

  it("keeps a Match a Match", async () => {
    const port = runPort({
      ...rowClaim,
      specJson: {
        ...checklistSpec,
        requirements: [checklistSpec.requirements[0]],
      },
    });
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url))),
      ids.job,
      2,
      clock,
    );
    const chunk = persistedChunk(port);
    expect(chunk?.rows[0]?.band).toBe("match");
  });

  it("falls back to today when the run pinned no compile date", async () => {
    const port = runPort({ ...rowClaim, poolAsOfDate: null });
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url))),
      ids.job,
      2,
      clock,
    );
    expect(port.persistSourcingRunChunk).toHaveBeenCalledOnce();
  });

  it("persists a v2 spec on a v4 profile, banded by the evaluator with the import provider", async () => {
    const port = runPort({ ...rowClaim, specJson: checklistSpecV2 });
    const enrich = enrichPort(matched(profile(url)));

    await expect(
      runLinkedInImportRow(port, enrich, ids.job, 2, clock),
    ).resolves.toEqual({ outcome: "continue" });

    expect(enrich.enrich).toHaveBeenCalledOnce();
    const row = persistedChunk(port)?.rows[0];
    expect(row).toMatchObject({ band: "near_miss", linkedinUrl: url });
    expect(row?.checklistEvidence).toMatchObject({
      profileSchemaVersion: 4,
      provider: "import",
    });
    expect(
      row?.checklistEvidence?.requirements.map(
        (requirement) => requirement.status,
      ),
    ).toEqual(["pass", "fail"]);
    expect(settledWith(port)).toEqual([
      expect.objectContaining({ errorCode: null, outcome: "imported" }),
    ]);
  });

  it("floors a v2 spec's Hidden profile at Near miss", async () => {
    const port = runPort({
      ...rowClaim,
      specJson: checklistSpecV2,
    });
    await runLinkedInImportRow(
      port,
      enrichPort(
        matched(
          profile(url, {
            basic_profile: {
              current_title: "Plumber",
              headline: "Pipes",
              name: "Jane Doe",
            },
            experience: {
              employment_details: {
                current: [
                  {
                    crustdata_company_id: 1,
                    end_date: null,
                    name: "Acme",
                    start_date: "2022-01-01T00:00:00",
                    title: "Plumber",
                  },
                ],
                past: [],
              },
            },
          }),
        ),
      ),
      ids.job,
      2,
      clock,
    );
    expect(persistedChunk(port)?.rows[0]?.band).toBe("near_miss");
  });

  it("looks up no company facts for a v2 spec, whatever its definitions need", async () => {
    const definitionSpec = sourcingChecklistSpecV2Schema.parse({
      ...checklistSpecV2,
      definitions: [
        {
          id: "recently-funded",
          kind: "company_class",
          name: "Raised in the last year",
          predicate: {
            foundedAfter: null,
            fundingStages: null,
            maxHeadcount: null,
            minHeadcount: null,
            minTotalRaisedUsd: 0,
            raisedWithinMonths: 12,
          },
        },
      ],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "funded",
          label: "Worked at a recently funded company",
          origin: "member",
          rule: {
            definitionId: "recently-funded",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "current",
          },
        },
      ],
    });
    const port = runPort({ ...rowClaim, specJson: definitionSpec });
    const admitCompanyFactFetch = vi.fn();
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url))),
      ids.job,
      2,
      clock,
      {
        clock,
        provider: { fetchCompanies: vi.fn() },
        store: { admitCompanyFactFetch },
      } as never,
    );
    expect(admitCompanyFactFetch).not.toHaveBeenCalled();
    expect(port.persistSourcingRunChunk).toHaveBeenCalledOnce();
    // The profile is persisted with the requirement honestly unverified, never
    // passed on facts nobody looked up.
    expect(
      persistedChunk(port)?.rows[0]?.checklistEvidence?.requirements.map(
        (requirement) => requirement.status,
      ),
    ).toEqual(["unverified"]);
  });

  it("persists a v2 spec's judged requirement as pending the judge, for the evaluation that follows", async () => {
    const judgedSpec = sourcingChecklistSpecV2Schema.parse({
      ...checklistSpecV2,
      requirements: [
        checklistSpec.requirements[0],
        {
          allowance: { max: null, min: null },
          id: "led-a-team",
          label: "Led a team of five sellers",
          origin: "member",
          rule: {
            kind: "judgement",
            text: "Led a team of at least five sellers",
          },
        },
      ],
    });
    const port = runPort({ ...rowClaim, specJson: judgedSpec });
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url))),
      ids.job,
      2,
      clock,
    );
    const row = persistedChunk(port)?.rows[0];
    expect(
      row?.checklistEvidence?.requirements.map(
        (requirement) => requirement.status,
      ),
    ).toEqual(["pass", "pending_judgement"]);
    // Still reviewable: the judge settles it after the import completes.
    expect(row?.band).toBe("match");
    expect(settledWith(port)).toEqual([
      expect.objectContaining({ errorCode: null, outcome: "imported" }),
    ]);
  });

  it.each([
    ["a legacy spec", { kind: "legacy" }],
    ["a spec of no known schema", { kind: "checklist", schemaVersion: 3 }],
  ])("settles %s failed, before any fetch", async (_name, specJson) => {
    const port = runPort({ ...rowClaim, specJson });
    const enrich = enrichPort(matched(profile(url)));
    await expect(
      runLinkedInImportRow(port, enrich, ids.job, 2, clock),
    ).resolves.toEqual({ outcome: "continue" });
    expect(enrich.enrich).not.toHaveBeenCalled();
    expect(settledWith(port)).toEqual([
      {
        claimToken: ids.claim,
        companyCreditsUsedMilli: null,
        creditsUsedMilli: null,
        errorCode: "sourcing_run_spec_invalid",
        importRowId: ids.importRow,
        jobId: ids.job,
        outcome: "failed",
      },
    ]);
  });

  it.each([
    ["provider_not_configured", "configuration_unavailable"],
    ["provider_identity_ambiguous", "profile_identity_ambiguous"],
    ["provider_invalid_request", "provider_invalid_request"],
    ["provider_authentication_failed", "provider_authentication_failed"],
    ["provider_credits_exhausted", "provider_credits_exhausted"],
    ["provider_not_entitled", "provider_not_entitled"],
    ["provider_rate_limited", "provider_rate_limited"],
    ["provider_unavailable", "provider_unavailable"],
    ["provider_timeout", "provider_timeout"],
    ["provider_response_malformed", "provider_response_invalid"],
    ["provider_response_oversized", "provider_response_invalid"],
    ["provider_response_over_cardinality", "provider_response_invalid"],
  ] as const)(
    "settles the provider failure %s as %s and persists nothing",
    async (providerCode, stored) => {
      const port = runPort(rowClaim);
      const enrich = enrichPort({
        dispatched: true,
        errorCode: providerCode,
        metadata: { creditsUsedMilli: null },
        outcome: "failed",
      });
      await expect(
        runLinkedInImportRow(port, enrich, ids.job, 2, clock),
      ).resolves.toEqual({ outcome: "continue" });
      expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
      expect(settledWith(port)).toEqual([
        expect.objectContaining({ errorCode: stored, outcome: "failed" }),
      ]);
    },
  );

  it.each([
    ["not_found", "profile_not_found"],
    ["redacted", "profile_redacted"],
  ] as const)("settles an answer of %s as %s", async (matchStatus, stored) => {
    const port = runPort(rowClaim);
    const enrich = enrichPort({
      dispatched: true,
      metadata: { creditsUsedMilli: 1000 },
      outcome: "accepted",
      value: { matchStatus, personData: null },
    });
    await runLinkedInImportRow(port, enrich, ids.job, 2, clock);
    expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
    expect(settledWith(port)).toEqual([
      expect.objectContaining({
        creditsUsedMilli: 1000,
        errorCode: stored,
        outcome: "failed",
      }),
    ]);
  });

  it("settles a profile with no name as profile_invalid", async () => {
    const port = runPort(rowClaim);
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile(url, { basic_profile: {} }))),
      ids.job,
      2,
      clock,
    );
    expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
    expect(settledWith(port)).toEqual([
      expect.objectContaining({
        creditsUsedMilli: 1000,
        errorCode: "profile_invalid",
        outcome: "failed",
      }),
    ]);
  });

  it("refuses a profile that reports a different address", async () => {
    const port = runPort(rowClaim);
    await runLinkedInImportRow(
      port,
      enrichPort(matched(profile("https://www.linkedin.com/in/someone-else"))),
      ids.job,
      2,
      clock,
    );
    expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
    expect(settledWith(port)).toEqual([
      expect.objectContaining({
        errorCode: "profile_mismatch",
        outcome: "failed",
      }),
    ]);
  });

  it.each([
    [
      "an ambiguous outcome",
      {
        dispatched: true,
        errorCode: "provider_timeout",
        metadata: { creditsUsedMilli: null },
        outcome: "ambiguous",
      } satisfies LinkedInProfileEnrichOutcome,
    ],
    ["an adapter that throws", new Error("socket hang up")],
  ] as const)(
    "settles %s as ambiguous, never failed",
    async (_name, result) => {
      const port = runPort(rowClaim);
      await expect(
        runLinkedInImportRow(port, enrichPort(result), ids.job, 2, clock),
      ).resolves.toEqual({ outcome: "continue" });
      expect(port.persistSourcingRunChunk).not.toHaveBeenCalled();
      expect(settledWith(port)).toEqual([
        expect.objectContaining({
          creditsUsedMilli: null,
          errorCode: "sourcing_search_outcome_unknown",
          outcome: "ambiguous",
        }),
      ]);
    },
  );

  it("reports busy and does not settle when the lease is gone after the fetch", async () => {
    const port = runPort(rowClaim, {
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "lease_expired",
        persistedCount: 0,
        runDuplicateCount: 0,
      }),
    });
    await expect(
      runLinkedInImportRow(
        port,
        enrichPort(matched(profile(url))),
        ids.job,
        2,
        clock,
      ),
    ).resolves.toEqual({ outcome: "busy" });
    expect(port.settleLinkedInImportRow).not.toHaveBeenCalled();
  });

  it.each(["lease_expired", "stale"] as const)(
    "reports busy when the settle door answers %s",
    async (outcome) => {
      const port = runPort(rowClaim, {
        settleLinkedInImportRow: vi.fn().mockResolvedValue({ outcome }),
      });
      await expect(
        runLinkedInImportRow(
          port,
          enrichPort(matched(profile(url))),
          ids.job,
          2,
          clock,
        ),
      ).resolves.toEqual({ outcome: "busy" });
    },
  );

  it("treats a replayed settle as done", async () => {
    const port = runPort(rowClaim, {
      settleLinkedInImportRow: vi
        .fn()
        .mockResolvedValue({ outcome: "replayed" }),
    });
    await expect(
      runLinkedInImportRow(
        port,
        enrichPort(matched(profile(url))),
        ids.job,
        2,
        clock,
      ),
    ).resolves.toEqual({ outcome: "continue" });
  });
});
