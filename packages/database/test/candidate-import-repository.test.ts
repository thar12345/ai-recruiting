import { describe, expect, it, vi } from "vitest";
import { buildSuppliedCandidateImportProfile } from "@provena/application";
import { createCandidateImportRepository } from "../src/candidate-import-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";
const query = {
  importId: id,
  importRowId: id,
  rowRevisionId: id,
  expectedGeneration: 1,
  correlationId: id,
};

describe("private import worker projections", () => {
  it("requires bounded persisted totals when a replay has no remaining rows", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          schemaVersion: 1,
          outcome: "ready",
          roleId: id,
          sourcingRunId: id,
          rows: [],
          failedCount: 1,
          pendingCount: 0,
          succeededCount: 2,
        },
      },
    ]);
    const repository = createCandidateImportRepository(execute);
    expect(
      await repository.loadCandidateImportWorkPage({
        importId: id,
        expectedGeneration: 1,
        correlationId: id,
        maximumRows: 50,
      }),
    ).toMatchObject({
      failedCount: 1,
      pendingCount: 0,
      succeededCount: 2,
      rows: [],
    });
    execute.mockResolvedValue([
      {
        result: {
          schemaVersion: 1,
          outcome: "ready",
          roleId: id,
          sourcingRunId: id,
          rows: [],
        },
      },
    ]);
    await expect(
      repository.loadCandidateImportWorkPage({
        importId: id,
        expectedGeneration: 1,
        correlationId: id,
        maximumRows: 50,
      }),
    ).rejects.toThrow();
  });
  it("validates a selected profile before it can enter the private worker step", async () => {
    const profile = buildSuppliedCandidateImportProfile({
      company: "Synthetic",
      fullName: "Synthetic Person",
      title: "Engineer",
      profileText: "Synthetic evidence",
      linkedInUrl: null,
      location: null,
    });
    if (profile === null) throw new Error("Invalid fixture");
    const value = {
      schemaVersion: 1,
      outcome: "selected",
      sourceReceiptId: id,
      requestHash: "a".repeat(64),
      profileChecksum: "b".repeat(64),
      profile,
    };
    const execute = vi.fn().mockResolvedValue([{ result: value }]);
    expect(
      await createCandidateImportRepository(execute).admitCandidateImportLookup(
        query,
      ),
    ).toMatchObject({ outcome: "selected", sourceReceiptId: id, profile });
    execute.mockResolvedValue([
      {
        result: {
          ...value,
          profile: { ...profile, email: "not-allowed@example.test" },
        },
      },
    ]);
    await expect(
      createCandidateImportRepository(execute).admitCandidateImportLookup(
        query,
      ),
    ).rejects.toThrow();
  });
  it.each(["calling", "uncertain"] as const)(
    "refuses %s without its exact durable claim token",
    async (outcome) => {
      const execute = vi.fn().mockResolvedValue([
        {
          result: {
            schemaVersion: 1,
            outcome,
            attemptId: id,
            requestHash: "a".repeat(64),
          },
        },
      ]);
      await expect(
        createCandidateImportRepository(execute).admitCandidateImportLookup(
          query,
        ),
      ).rejects.toThrow();
    },
  );
});
