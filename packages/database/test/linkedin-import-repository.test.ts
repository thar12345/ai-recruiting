import { describe, expect, it, vi } from "vitest";

import {
  createLinkedInImportRepository,
  type LinkedInImportQueryExecutor,
} from "../src/linkedin-import-repository.ts";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  claim: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  company: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  import: "66666666-6666-4666-8666-666666666666",
  importRow: "99999999-9999-4999-8999-999999999999",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  outbox: "77777777-7777-4777-8777-777777777777",
  result: "88888888-8888-4888-8888-888888888888",
  role: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  strategy: "44444444-4444-4444-8444-444444444444",
  version: "55555555-5555-4555-8555-555555555555",
});

class RepositoryError extends Error {}

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createLinkedInImportRepository(
      execute as unknown as LinkedInImportQueryExecutor,
      () => new RepositoryError("closed"),
    ),
  };
}

function sqlOf(execute: ReturnType<typeof vi.fn>): string {
  return (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
}

const request = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  correlationId: ids.job,
  idempotencyKey: "key-1",
  roleId: ids.role,
  strategyId: ids.strategy,
  urls: ["https://www.linkedin.com/in/jane-doe"],
  versionId: ids.version,
  versionLockVersion: BigInt(3),
});

const createdRow = Object.freeze({
  companyId: ids.company,
  importId: ids.import,
  jobId: ids.job,
  outboxEventId: ids.outbox,
  outcome: "created",
  roleId: ids.role,
  runId: ids.run,
  runNumber: 4,
  wasReplayed: false,
});

describe("requestLinkedInImport", () => {
  it("calls the web door with the typed arguments and maps a created import", async () => {
    const { port, execute } = repository([createdRow]);
    await expect(port.requestLinkedInImport(request)).resolves.toEqual(
      createdRow,
    );
    expect(sqlOf(execute)).toContain("private.request_linkedin_import(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMember,
      ids.actorAuth,
      ids.role,
      ids.strategy,
      ids.version,
      BigInt(3),
      ["https://www.linkedin.com/in/jane-doe"],
      "key-1",
      ids.job,
    ]);
  });

  it("maps a replay with no outbox row", async () => {
    const { port } = repository([
      {
        ...createdRow,
        outboxEventId: null,
        outcome: "replayed",
        wasReplayed: true,
      },
    ]);
    await expect(port.requestLinkedInImport(request)).resolves.toMatchObject({
      outboxEventId: null,
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it.each([
    "actor_forbidden",
    "checklist_required",
    "conflict",
    "idempotency_conflict",
    "import_active",
    "invalid_request",
    "not_approved",
    "role_brain_not_approved",
    "role_inactive",
    "role_locked",
    "role_not_found",
    "thread_archived",
    "thread_not_found",
  ])("maps the refusal %s without the identifiers", async (outcome) => {
    const { port } = repository([
      {
        ...Object.fromEntries(Object.keys(createdRow).map((k) => [k, null])),
        outcome,
        wasReplayed: null,
      },
    ]);
    await expect(port.requestLinkedInImport(request)).resolves.toEqual({
      outcome,
    });
  });

  it("answers invalid_request for an identifier that is not a UUID, without a query", async () => {
    const { port, execute } = repository([createdRow]);
    await expect(
      port.requestLinkedInImport({ ...request, roleId: "nope" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [{ ...createdRow, outcome: "maybe" }]],
    ["an extra key", [{ ...createdRow, extra: 1 }]],
    ["a missing key", [{ ...createdRow, runNumber: undefined }]],
    ["no row", []],
    ["two rows", [createdRow, createdRow]],
    ["a bad run number", [{ ...createdRow, runNumber: 0 }]],
    ["a non-UUID import id", [{ ...createdRow, importId: "x" }]],
  ])("refuses %s with the repository error", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(port.requestLinkedInImport(request)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it("wraps a failed query in the repository error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    const port = createLinkedInImportRepository(
      execute as unknown as LinkedInImportQueryExecutor,
      () => new RepositoryError("closed"),
    );
    await expect(port.requestLinkedInImport(request)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });
});

const importRow = Object.freeze({
  band: "match",
  candidacyId: ids.result,
  candidacyState: "surfaced",
  eligibility: "eligible",
  errorCode: null,
  exclusionReason: null,
  fullName: "Jane Doe",
  headline: "Sales @ Acme",
  linkedinUrl: "https://www.linkedin.com/in/jane-doe",
  outcome: "imported",
  resultId: ids.result,
  reviewDisposition: "pending",
  rowNumber: 1,
  status: "succeeded",
});

const importJson = Object.freeze({
  completedAt: "2026-10-19T12:00:00.000Z",
  createdAt: new Date("2026-10-19T11:00:00.000Z"),
  failedRowCount: 0,
  importId: ids.import,
  importedByName: "Synthetic Operator",
  rowCount: 1,
  rows: [importRow],
  runId: ids.run,
  runNumber: 4,
  runStatus: "completed",
  status: "completed",
  strategyId: ids.strategy,
  succeededRowCount: 1,
});

const read = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  roleId: ids.role,
});

describe("loadLinkedInImports", () => {
  it("maps every import and row, normalising timestamps", async () => {
    const { port, execute } = repository([
      { importsJson: [importJson], outcome: "loaded" },
    ]);
    const result = await port.loadLinkedInImports(read);
    expect(sqlOf(execute)).toContain("private.load_linkedin_imports(");
    expect(result).toMatchObject({
      imports: [
        {
          completedAt: "2026-10-19T12:00:00.000Z",
          createdAt: "2026-10-19T11:00:00.000Z",
          importedByName: "Synthetic Operator",
          rows: [
            {
              band: "match",
              candidacyState: "surfaced",
              fullName: "Jane Doe",
              outcome: "imported",
              rowNumber: 1,
            },
          ],
          succeededRowCount: 1,
        },
      ],
      outcome: "loaded",
    });
  });

  it("reads a Member with no display name as a null name, not a failed read", async () => {
    const { port } = repository([
      {
        importsJson: [{ ...importJson, importedByName: null }],
        outcome: "loaded",
      },
    ]);

    await expect(port.loadLinkedInImports(read)).resolves.toMatchObject({
      imports: [{ importedByName: null, importId: ids.import }],
      outcome: "loaded",
    });
  });

  it.each(["", 7])(
    "refuses an imported-by name of %j",
    async (importedByName) => {
      const { port } = repository([
        {
          importsJson: [{ ...importJson, importedByName }],
          outcome: "loaded",
        },
      ]);

      await expect(port.loadLinkedInImports(read)).rejects.toBeInstanceOf(
        RepositoryError,
      );
    },
  );

  it.each(["actor_forbidden", "role_not_found"])(
    "passes the refusal %s through",
    async (outcome) => {
      const { port } = repository([{ importsJson: null, outcome }]);
      await expect(port.loadLinkedInImports(read)).resolves.toEqual({
        outcome,
      });
    },
  );

  it("answers role_not_found for an identifier that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.loadLinkedInImports({ ...read, roleId: "nope" }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown row outcome", { ...importRow, outcome: "approved" }],
    ["an unknown error code", { ...importRow, errorCode: "boom" }],
    ["an unknown band", { ...importRow, band: "gold" }],
    ["an extra row key", { ...importRow, extra: true }],
    ["a missing row key", { ...importRow, headline: undefined }],
    ["a zero row number", { ...importRow, rowNumber: 0 }],
    ["an empty name", { ...importRow, fullName: "" }],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([
      { importsJson: [{ ...importJson, rows: [row] }], outcome: "loaded" },
    ]);
    await expect(port.loadLinkedInImports(read)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it.each([
    ["more imports than the door returns", Array(11).fill(importJson)],
    ["a non-array list", {}],
    [
      "more rows than an import holds",
      [{ ...importJson, rows: Array(51).fill(importRow) }],
    ],
    ["an extra import key", [{ ...importJson, extra: 1 }]],
    ["a bad timestamp", [{ ...importJson, createdAt: "yesterday" }]],
  ])("refuses %s", async (_name, importsJson) => {
    const { port } = repository([{ importsJson, outcome: "loaded" }]);
    await expect(port.loadLinkedInImports(read)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });
});

describe("loadLinkedInImportsByThread", () => {
  const byThread = { ...read, strategyId: ids.strategy };
  const importByThread = { ...importJson, failureCode: null };

  it("calls the by-chat door and maps every import with its run's failure code", async () => {
    const { port, execute } = repository([
      {
        importsJson: [
          importByThread,
          { ...importByThread, failureCode: "sourcing_scoring_incomplete" },
        ],
        outcome: "loaded",
      },
    ]);
    const result = await port.loadLinkedInImportsByThread(byThread);
    expect(sqlOf(execute)).toContain("private.load_linkedin_imports_v2(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMember,
      ids.actorAuth,
      ids.role,
      byThread.strategyId,
    ]);
    expect(result).toMatchObject({
      imports: [
        { failureCode: null, importId: ids.import },
        { failureCode: "sourcing_scoring_incomplete" },
      ],
      outcome: "loaded",
    });
  });

  it("leaves the Role-wide read's failure code null, since that door has none", async () => {
    const { port } = repository([
      { importsJson: [importJson], outcome: "loaded" },
    ]);
    await expect(port.loadLinkedInImports(read)).resolves.toMatchObject({
      imports: [{ failureCode: null }],
    });
  });

  it.each(["actor_forbidden", "role_not_found", "thread_not_found"])(
    "passes the refusal %s through",
    async (outcome) => {
      const { port } = repository([{ importsJson: null, outcome }]);
      await expect(port.loadLinkedInImportsByThread(byThread)).resolves.toEqual(
        { outcome },
      );
    },
  );

  it("answers thread_not_found for a chat id that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.loadLinkedInImportsByThread({ ...byThread, strategyId: "nope" }),
    ).resolves.toEqual({ outcome: "thread_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing failure code", importJson],
    ["an extra key", { ...importByThread, extra: true }],
    ["a failure code that is not text", { ...importByThread, failureCode: 7 }],
  ])("refuses an import with %s", async (_name, entry) => {
    const { port } = repository([{ importsJson: [entry], outcome: "loaded" }]);
    await expect(
      port.loadLinkedInImportsByThread(byThread),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("loadLinkedInImportStatus", () => {
  const active = Object.freeze({
    importId: ids.import,
    outcome: "loaded",
    rowCount: 5,
    runId: ids.run,
    runStatus: "running",
    settledRowCount: 2,
  });

  it("maps the import in flight", async () => {
    const { port, execute } = repository([active]);
    await expect(port.loadLinkedInImportStatus(read)).resolves.toEqual({
      active: {
        importId: ids.import,
        rowCount: 5,
        runId: ids.run,
        runStatus: "running",
        settledRowCount: 2,
      },
      outcome: "loaded",
    });
    expect(sqlOf(execute)).toContain("private.load_linkedin_import_status(");
  });

  it("maps no import in flight to a null", async () => {
    const { port } = repository([
      {
        importId: null,
        outcome: "loaded",
        rowCount: null,
        runId: null,
        runStatus: null,
        settledRowCount: null,
      },
    ]);
    await expect(port.loadLinkedInImportStatus(read)).resolves.toEqual({
      active: null,
      outcome: "loaded",
    });
  });

  it("refuses a status that names a field without an import", async () => {
    const { port } = repository([{ ...active, importId: null }]);
    await expect(port.loadLinkedInImportStatus(read)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });

  it.each(["actor_forbidden", "role_not_found"])(
    "passes the refusal %s through",
    async (outcome) => {
      const { port } = repository([
        {
          importId: null,
          outcome,
          rowCount: null,
          runId: null,
          runStatus: null,
          settledRowCount: null,
        },
      ]);
      await expect(port.loadLinkedInImportStatus(read)).resolves.toEqual({
        outcome,
      });
    },
  );

  it("answers role_not_found for an identifier that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.loadLinkedInImportStatus({ ...read, actorMemberId: "x" }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});

const claimBase = Object.freeze({
  claimToken: null,
  companyId: null,
  importRowId: null,
  jobId: null,
  leaseExpiresAt: null,
  linkedinUrl: null,
  nextEligibleAt: null,
  outcome: "row",
  poolAsOfDate: null,
  remainingCreditMilli: null,
  roleId: null,
  rowOrdinal: null,
  runId: null,
  specJson: null,
});

describe("claimLinkedInImportRow", () => {
  const rowClaim = Object.freeze({
    ...claimBase,
    claimToken: ids.claim,
    companyId: ids.company,
    importRowId: ids.importRow,
    jobId: ids.job,
    leaseExpiresAt: "2026-10-19T12:03:00.000Z",
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    outcome: "row",
    poolAsOfDate: "2026-10-01",
    remainingCreditMilli: 250_000,
    roleId: ids.role,
    rowOrdinal: 2,
    runId: ids.run,
    specJson: { kind: "checklist" },
  });

  it("maps a claimed row and calls the worker door with the ordinal", async () => {
    const { port, execute } = repository([rowClaim]);
    await expect(port.claimLinkedInImportRow(ids.job, 2)).resolves.toEqual({
      claimToken: ids.claim,
      companyId: ids.company,
      importRowId: ids.importRow,
      jobId: ids.job,
      linkedinUrl: "https://www.linkedin.com/in/jane-doe",
      outcome: "row",
      poolAsOfDate: "2026-10-01",
      remainingCreditMilli: 250_000,
      roleId: ids.role,
      rowOrdinal: 2,
      runId: ids.run,
      specJson: { kind: "checklist" },
    });
    expect(sqlOf(execute)).toContain("private.claim_linkedin_import_row(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.job, 2]);
  });

  it("maps a row whose run pinned no date", async () => {
    const { port } = repository([{ ...rowClaim, poolAsOfDate: null }]);
    await expect(
      port.claimLinkedInImportRow(ids.job, 2),
    ).resolves.toMatchObject({ outcome: "row", poolAsOfDate: null });
  });

  it("refuses a malformed pinned date", async () => {
    const { port } = repository([{ ...rowClaim, poolAsOfDate: "10/01/2026" }]);
    await expect(
      port.claimLinkedInImportRow(ids.job, 2),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    "already_settled",
    "ambiguous",
    "duplicate",
    "not_found",
    "role_inactive",
    "row_settled",
    "suppressed",
  ])("maps the closed outcome %s to a bare result", async (outcome) => {
    const { port } = repository([{ ...claimBase, outcome }]);
    await expect(port.claimLinkedInImportRow(ids.job, 2)).resolves.toEqual({
      outcome,
    });
  });

  it("maps a rate-gated row to its wake time", async () => {
    const { port } = repository([
      {
        ...claimBase,
        nextEligibleAt: new Date("2026-10-19T12:00:02.000Z"),
        outcome: "waiting",
      },
    ]);
    await expect(port.claimLinkedInImportRow(ids.job, 2)).resolves.toEqual({
      nextEligibleAt: "2026-10-19T12:00:02.000Z",
      outcome: "waiting",
    });
  });

  it("maps the stop past the last row", async () => {
    const { port } = repository([
      {
        ...claimBase,
        claimToken: ids.claim,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
      },
    ]);
    await expect(port.claimLinkedInImportRow(ids.job, 9)).resolves.toEqual({
      claimToken: ids.claim,
      jobId: ids.job,
      outcome: "stop",
      runId: ids.run,
    });
  });

  it("answers not_found for a bad job id or ordinal, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(port.claimLinkedInImportRow("nope", 1)).resolves.toEqual({
      outcome: "not_found",
    });
    await expect(port.claimLinkedInImportRow(ids.job, 0)).resolves.toEqual({
      outcome: "not_found",
    });
    await expect(port.claimLinkedInImportRow(ids.job, 1.5)).resolves.toEqual({
      outcome: "not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [{ ...claimBase, outcome: "later" }]],
    ["an extra key", [{ ...claimBase, outcome: "stop", extra: 1 }]],
    ["no row", []],
    ["a zero ordinal", [{ ...rowClaim, rowOrdinal: 0 }]],
    ["a negative credit headroom", [{ ...rowClaim, remainingCreditMilli: -1 }]],
  ])("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.claimLinkedInImportRow(ids.job, 2),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("settleLinkedInImportRow", () => {
  const command = Object.freeze({
    claimToken: ids.claim,
    companyCreditsUsedMilli: null,
    creditsUsedMilli: 1000,
    errorCode: null,
    importRowId: ids.importRow,
    jobId: ids.job,
    outcome: "imported" as const,
  });

  it.each(["lease_expired", "replayed", "settled", "stale"])(
    "maps %s",
    async (outcome) => {
      const { port, execute } = repository([{ outcome }]);
      await expect(port.settleLinkedInImportRow(command)).resolves.toEqual({
        outcome,
      });
      expect(sqlOf(execute)).toContain("private.settle_linkedin_import_row(");
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.job,
        ids.claim,
        ids.importRow,
        "imported",
        null,
        1000,
        null,
      ]);
    },
  );

  it("answers stale for an identifier that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.settleLinkedInImportRow({ ...command, importRowId: "x" }),
    ).resolves.toEqual({ outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an unknown outcome", async () => {
    const { port } = repository([{ outcome: "done" }]);
    await expect(port.settleLinkedInImportRow(command)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });
});

describe("completeLinkedInImport", () => {
  const completion = { claimToken: ids.claim, jobId: ids.job };

  it.each([
    "completed",
    "evaluating",
    "lease_expired",
    "replayed",
    "role_inactive",
    "rows_unsettled",
    "stale",
  ])("maps %s", async (outcome) => {
    const { port, execute } = repository([
      { netNewCount: 1, outcome, runId: ids.run },
    ]);
    await expect(port.completeLinkedInImport(completion)).resolves.toEqual({
      netNewCount: 1,
      outcome,
      runId: ids.run,
    });
    expect(sqlOf(execute)).toContain("private.complete_linkedin_import(");
  });

  it("maps a refusal that names no run", async () => {
    const { port } = repository([
      { netNewCount: null, outcome: "rows_unsettled", runId: null },
    ]);
    await expect(port.completeLinkedInImport(completion)).resolves.toEqual({
      netNewCount: null,
      outcome: "rows_unsettled",
      runId: null,
    });
  });

  it("answers stale for an identifier that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.completeLinkedInImport({ claimToken: "x", jobId: ids.job }),
    ).resolves.toEqual({ netNewCount: null, outcome: "stale", runId: null });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", { netNewCount: null, outcome: "ok", runId: null }],
    [
      "a negative count",
      { netNewCount: -1, outcome: "completed", runId: ids.run },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(
      port.completeLinkedInImport(completion),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("deadLetterLinkedInImport", () => {
  it.each(["dead_lettered", "not_found", "replayed"])(
    "maps %s",
    async (outcome) => {
      const { port, execute } = repository([{ leaseExpiresAt: null, outcome }]);
      await expect(port.deadLetterLinkedInImport(ids.job)).resolves.toEqual({
        outcome,
      });
      expect(sqlOf(execute)).toContain("private.dead_letter_linkedin_import(");
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.job,
        "workflow_retries_exhausted",
      ]);
    },
  );

  it("passes the failure code through", async () => {
    const { port, execute } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    await port.deadLetterLinkedInImport(ids.job, "provider_credits_exhausted");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.job,
      "provider_credits_exhausted",
    ]);
  });

  it("maps a live lease to the time to retry", async () => {
    const { port } = repository([
      {
        leaseExpiresAt: new Date("2026-10-19T12:03:00.000Z"),
        outcome: "busy",
      },
    ]);
    await expect(port.deadLetterLinkedInImport(ids.job)).resolves.toEqual({
      outcome: "busy",
      retryAt: "2026-10-19T12:03:00.000Z",
    });
  });

  it("answers not_found for a job id that is not a UUID, without a query", async () => {
    const { port, execute } = repository([]);
    await expect(port.deadLetterLinkedInImport("x")).resolves.toEqual({
      outcome: "not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an unknown outcome", async () => {
    const { port } = repository([{ leaseExpiresAt: null, outcome: "gone" }]);
    await expect(port.deadLetterLinkedInImport(ids.job)).rejects.toBeInstanceOf(
      RepositoryError,
    );
  });
});
