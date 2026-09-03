import { describe, expect, it, vi } from "vitest";

import { createCompanyBrainEditRepository } from "../src/company-brain-edit-repository.ts";

const command = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000101",
  actorMemberId: "00000000-0000-4000-8000-000000000102",
  companyId: "00000000-0000-4000-8000-000000000201",
  correlationId: "00000000-0000-4000-8000-000000000301",
  expectedCurrentVersionId: "00000000-0000-4000-8000-000000000401",
  expectedLockVersion: 2,
  idempotencyKey: "00000000-0000-4000-8000-000000000501",
  snapshot: [],
} as const;

describe("Company Brain edit repository", () => {
  it("maps a replay and uses an int8 CAS cast", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        outcome: "replayed",
        versionId: "00000000-0000-4000-8000-000000000601",
        versionNumber: 3,
        wasReplayed: true,
      },
    ]);
    await expect(
      createCompanyBrainEditRepository(execute).editCompanyBrain(command),
    ).resolves.toMatchObject({ outcome: "replayed", wasReplayed: true });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "?::pg_catalog.int8",
    );
  });

  it("maps a source-free conflict and rejects malformed output", async () => {
    await expect(
      createCompanyBrainEditRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "stale",
            versionId: null,
            versionNumber: null,
            wasReplayed: false,
          },
        ]),
      ).editCompanyBrain(command),
    ).resolves.toEqual({
      outcome: "stale",
      versionId: null,
      versionNumber: null,
      wasReplayed: false,
    });
    await expect(
      createCompanyBrainEditRepository(
        vi.fn().mockResolvedValue([
          {
            outcome: "created",
            versionId: null,
            versionNumber: 3,
            wasReplayed: false,
          },
        ]),
      ).editCompanyBrain(command),
    ).rejects.toThrow("Company Brain edit database unavailable");
  });
});
