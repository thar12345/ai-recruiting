import { describe, expect, it, vi } from "vitest";

import { createCandidateImportRepository } from "../src/candidate-import-repository.js";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const normalized = Object.freeze({
  company: "Analytical Engines",
  fullName: "Ada Lovelace",
  linkedInUrl: null,
  location: "London",
  profileText: "Published the first algorithm.",
  title: "Mathematician",
});

describe("Candidate Import repository", () => {
  it("maps the atomic commit and retains the exact committed artifact", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          artifactId: id("10"),
          importId: id("11"),
          outcome: "created",
          outboxEventId: id("12"),
          runId: id("13"),
          schemaVersion: 1,
        },
      },
    ]);
    const command = {
      actorAuthUserId: id("1"),
      actorMemberId: id("2"),
      artifact: {
        artifactId: id("10"),
        bucket: "candidate-imports" as const,
        mediaType: "text/csv" as const,
        objectPath: `${id("3")}/${id("4")}/${id("10")}/candidates.csv`,
        originalFilename: "candidates.csv",
        sha256: "a".repeat(64),
        sizeBytes: 100,
      },
      correlationId: id("5"),
      idempotencyKey: id("6"),
      inputSha256: "a".repeat(64),
      roleId: id("4"),
      rows: [{ normalized, raw: { full_name: "Ada Lovelace" }, rowNumber: 2 }],
      selectionSha256: "b".repeat(64),
      source: "candidate_csv" as const,
    };

    await expect(
      createCandidateImportRepository(execute).commitCandidateImport(command),
    ).resolves.toMatchObject({ artifactId: id("10"), outcome: "created" });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.commit_candidate_import",
    );
    expect(execute.mock.calls[0]).toHaveLength(11);
    expect(execute.mock.calls[0]?.[7]).toBe(JSON.stringify(command.rows));
  });

  it("passes the bounded receipt and private profile only to settlement", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          failedCount: 0,
          outcome: "settled",
          pendingCount: 0,
          schemaVersion: 1,
          sourcingRunId: id("20"),
          succeededCount: 1,
        },
      },
    ]);
    const receipt = {
      creditsUsedMilli: null,
      cursorState: null,
      endpoint: "profile" as const,
      evidence: null,
      evidenceChecksum: null,
      maximumCreditsMilli: 0,
      providerDispatched: false,
      providerRequestId: null,
      requestCardinality: 1 as const,
      requestHash: "c".repeat(64),
      totalCount: null,
      usageOutcome: "not_dispatched" as const,
    };

    await expect(
      createCandidateImportRepository(execute).settleCandidateImportRow({
        correlationId: id("21"),
        errorCode: "url_lookup_release_blocked",
        expectedGeneration: 1,
        importId: id("22"),
        importRowId: id("23"),
        profile: null,
        profileChecksum: null,
        receipt,
        resolution: "needs_information",
        rowRevisionId: id("24"),
      }),
    ).resolves.toEqual({
      failedCount: 0,
      outcome: "settled",
      pendingCount: 0,
      sourcingRunId: id("20"),
      succeededCount: 1,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.settle_candidate_import_row",
    );
    expect(execute.mock.calls[0]?.[9]).toBe(JSON.stringify(receipt));
  });

  it("rejects malformed success payloads instead of inventing identifiers", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          artifactId: null,
          importId: "not-a-uuid",
          outcome: "replayed",
          outboxEventId: id("30"),
          runId: id("31"),
          schemaVersion: 1,
        },
      },
    ]);
    const repository = createCandidateImportRepository(
      execute,
      () => new TypeError("bad candidate import result"),
    );

    await expect(
      repository.commitCandidateImport({
        actorAuthUserId: id("1"),
        actorMemberId: id("2"),
        artifact: null,
        correlationId: id("32"),
        idempotencyKey: id("33"),
        inputSha256: "a".repeat(64),
        roleId: id("4"),
        rows: [{ normalized, raw: {}, rowNumber: 1 }],
        selectionSha256: "b".repeat(64),
        source: "linkedin_urls",
      }),
    ).rejects.toThrow("bad candidate import result");
  });
});
