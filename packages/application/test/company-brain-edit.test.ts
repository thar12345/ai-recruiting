import { describe, expect, it, vi } from "vitest";

import {
  editCompanyBrain,
  type CompanyBrainEditPort,
  type CompanyBrainReadPort,
} from "../src/index.ts";

const ids = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000101",
  actorMemberId: "00000000-0000-4000-8000-000000000102",
  brainId: "00000000-0000-4000-8000-000000000201",
  companyId: "00000000-0000-4000-8000-000000000301",
  correlationId: "00000000-0000-4000-8000-000000000401",
  idempotencyKey: "00000000-0000-4000-8000-000000000402",
  itemId: "00000000-0000-4000-8000-000000000501",
  versionId: "00000000-0000-4000-8000-000000000601",
};
const sections = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const;

function repository(): CompanyBrainEditPort & CompanyBrainReadPort {
  return {
    editCompanyBrain: vi.fn().mockResolvedValue({
      outcome: "created",
      versionId: "00000000-0000-4000-8000-000000000602",
      versionNumber: 2,
      wasReplayed: false,
    }),
    loadCompanyBrain: vi.fn().mockResolvedValue({
      outcome: "loaded",
      value: {
        brainId: ids.brainId,
        companyId: ids.companyId,
        currentVersion: {
          createdAt: new Date(),
          schemaVersion: 2,
          sections: sections.map((section, index) => ({
            coverage: index === 0 ? "supported" : "unknown",
            items:
              index === 0
                ? [
                    {
                      itemId: ids.itemId,
                      ordinal: 0,
                      origin: "web_researched",
                      sources: [],
                      stableKey: "what:1",
                      text: "Old fact",
                    },
                  ]
                : [],
            provenance: "ai_researched",
            researchedAt: new Date(),
            section,
          })),
          versionId: ids.versionId,
          versionNumber: 1,
        },
        latestJob: null,
        lockVersion: 1,
      },
    }),
    loadCompanyIdentity: vi.fn(),
    loadCompanyIdentityById: vi.fn(),
    loadCompanyRoles: vi.fn(),
  };
}

function command() {
  return {
    ...ids,
    expectedCurrentVersionId: ids.versionId,
    expectedLockVersion: 1,
    snapshot: sections.map((section, index) => ({
      coverage: index === 0 ? ("supported" as const) : ("unknown" as const),
      editReason: index === 0 ? "Corrected fact" : null,
      items: index === 0 ? [{ itemId: ids.itemId, text: "New fact" }] : [],
      section,
    })),
  };
}

describe("editCompanyBrain", () => {
  it("compares current state and persists the normalized complete snapshot", async () => {
    const port = repository();
    await expect(editCompanyBrain(port, command())).resolves.toMatchObject({
      ok: true,
      version: { versionNumber: 2 },
    });
    expect(port.editCompanyBrain).toHaveBeenCalledOnce();
  });

  it("lets persistence distinguish a stale CAS from an exact replay", async () => {
    const port = repository();
    vi.mocked(port.editCompanyBrain).mockResolvedValueOnce({
      outcome: "stale",
      versionId: null,
      versionNumber: null,
      wasReplayed: false,
    });
    await expect(
      editCompanyBrain(port, { ...command(), expectedLockVersion: 0 }),
    ).resolves.toMatchObject({ ok: false, error: { kind: "conflict" } });
    vi.mocked(port.editCompanyBrain).mockResolvedValueOnce({
      outcome: "replayed",
      versionId: "00000000-0000-4000-8000-000000000602",
      versionNumber: 2,
      wasReplayed: true,
    });
    await expect(
      editCompanyBrain(port, { ...command(), expectedLockVersion: 0 }),
    ).resolves.toMatchObject({
      ok: true,
      version: { versionNumber: 2, wasReplayed: true },
    });
    expect(port.editCompanyBrain).toHaveBeenCalledTimes(2);
  });

  it("rejects a no-op before writing", async () => {
    const port = repository();
    const noOp = command();
    noOp.snapshot[0] = {
      ...noOp.snapshot[0]!,
      editReason: null,
      items: [{ itemId: ids.itemId, text: "Old fact" }],
    };
    await expect(editCompanyBrain(port, noOp)).resolves.toMatchObject({
      ok: false,
      error: { code: "company_brain_edit_no_op" },
    });
    expect(port.editCompanyBrain).not.toHaveBeenCalled();
  });
});
