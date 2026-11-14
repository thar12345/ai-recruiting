import { describe, expect, it, vi } from "vitest";

import {
  loadCompanyBrainState,
  loadCompanyIdentity,
  loadCompanyIdentityById,
  loadCompanyRoles,
  type CompanyBrainReadPort,
  type CompanyBrainReadSnapshot,
} from "../src/company-brain.ts";

const actor = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
});
const companyId = "00000000-0000-4000-8000-000000000301";
const now = new Date("2026-09-02T17:00:00.000Z");
const sectionNames = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const;

function snapshot(
  overrides: Partial<CompanyBrainReadSnapshot> = {},
): CompanyBrainReadSnapshot {
  return Object.freeze({
    brainId: "00000000-0000-4000-8000-000000000401",
    companyId,
    currentVersion: null,
    latestJob: null,
    lockVersion: 0,
    ...overrides,
  });
}

function port(value: CompanyBrainReadSnapshot): CompanyBrainReadPort {
  return Object.freeze({
    loadCompanyBrain: vi.fn().mockResolvedValue({ outcome: "loaded", value }),
    loadCompanyIdentity: vi.fn().mockResolvedValue({
      outcome: "loaded",
      value: {
        companyId,
        name: "Acme",
        primaryDomain: "acme.example",
        slug: "acme",
        status: "active",
      },
    }),
    loadCompanyIdentityById: vi.fn().mockResolvedValue({
      outcome: "loaded",
      value: {
        companyId,
        logoVersion: null,
        name: "Acme",
        primaryDomain: "acme.example",
        slug: "acme",
        status: "active",
      },
    }),
    loadCompanyRoles: vi.fn().mockResolvedValue({
      outcome: "loaded",
      value: Object.freeze([]),
    }),
  });
}

describe("Company Brain reads", () => {
  it("maps identity and Company-scoped Roles without widening their projections", async () => {
    const repository = port(snapshot());

    await expect(
      loadCompanyIdentity(repository, { ...actor, slug: " acme " }),
    ).resolves.toEqual({
      identity: {
        companyId,
        name: "Acme",
        primaryDomain: "acme.example",
        slug: "acme",
        status: "active",
      },
      ok: true,
    });
    await expect(
      loadCompanyRoles(repository, { ...actor, companyId }),
    ).resolves.toEqual({ ok: true, roles: [] });
    expect(repository.loadCompanyIdentity).toHaveBeenCalledWith({
      ...actor,
      slug: "acme",
    });
  });

  it("loads a Company identity by id and maps every refusal", async () => {
    const repository = port(snapshot());

    await expect(
      loadCompanyIdentityById(repository, { ...actor, companyId }),
    ).resolves.toEqual({
      identity: {
        companyId,
        logoVersion: null,
        name: "Acme",
        primaryDomain: "acme.example",
        slug: "acme",
        status: "active",
      },
      ok: true,
    });
    expect(repository.loadCompanyIdentityById).toHaveBeenCalledWith({
      ...actor,
      companyId,
    });

    vi.mocked(repository.loadCompanyIdentityById).mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(
      loadCompanyIdentityById(repository, { ...actor, companyId }),
    ).resolves.toEqual({
      error: { code: "company_forbidden", kind: "forbidden" },
      ok: false,
    });
    vi.mocked(repository.loadCompanyIdentityById).mockResolvedValueOnce({
      outcome: "not_found",
    });
    await expect(
      loadCompanyIdentityById(repository, { ...actor, companyId }),
    ).resolves.toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
  });

  it("does not query for an invalid actor or Company id", async () => {
    const repository = port(snapshot());

    await expect(
      loadCompanyIdentityById(repository, {
        ...actor,
        companyId: "not-a-uuid",
      }),
    ).resolves.toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
    await expect(
      loadCompanyIdentityById(repository, {
        actorAuthUserId: "not-a-uuid",
        actorMemberId: actor.actorMemberId,
        companyId,
      }),
    ).resolves.toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
    expect(repository.loadCompanyIdentityById).not.toHaveBeenCalled();
  });

  it("keeps content state independent from a pending refresh", async () => {
    const repository = port(
      snapshot({
        currentVersion: Object.freeze({
          createdAt: new Date("2026-08-01T00:00:00.000Z"),
          schemaVersion: 2,
          sections: Object.freeze(
            sectionNames.map((section) =>
              Object.freeze({
                coverage: "supported" as const,
                items: Object.freeze([]),
                provenance: "ai_researched" as const,
                researchedAt: new Date("2026-08-01T00:00:00.000Z"),
                section,
              }),
            ),
          ),
          versionId: "00000000-0000-4000-8000-000000000501",
          versionNumber: 1,
        }),
        latestJob: Object.freeze({
          completedAt: null,
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
          errorCode: null,
          executionAttemptCount: 0,
          heartbeatAt: null,
          jobId: "00000000-0000-4000-8000-000000000601",
          leaseExpiresAt: null,
          startedAt: null,
          status: "pending",
        }),
      }),
    );

    await expect(
      loadCompanyBrainState(repository, { ...actor, asOf: now, companyId }),
    ).resolves.toMatchObject({
      ok: true,
      view: {
        content: { state: "completed" },
        research: { state: "pending" },
      },
    });
  });

  it("marks an expired processing lease as retrying", async () => {
    const repository = port(
      snapshot({
        latestJob: Object.freeze({
          completedAt: null,
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
          errorCode: null,
          executionAttemptCount: 1,
          heartbeatAt: new Date("2026-09-02T16:50:00.000Z"),
          jobId: "00000000-0000-4000-8000-000000000601",
          leaseExpiresAt: new Date("2026-09-02T16:55:00.000Z"),
          startedAt: new Date("2026-09-02T16:49:00.000Z"),
          status: "processing",
        }),
      }),
    );

    await expect(
      loadCompanyBrainState(repository, { ...actor, asOf: now, companyId }),
    ).resolves.toMatchObject({
      ok: true,
      view: { content: { state: "absent" }, research: { state: "retrying" } },
    });
  });

  it("keeps an all-human Brain non-retryable after a stale refresh", async () => {
    const repository = port(
      snapshot({
        currentVersion: Object.freeze({
          createdAt: now,
          schemaVersion: 2,
          sections: Object.freeze(
            sectionNames.map((section) =>
              Object.freeze({
                coverage: "unknown" as const,
                items: Object.freeze([]),
                provenance: "cpl_edited" as const,
                researchedAt: null,
                section,
              }),
            ),
          ),
          versionId: "00000000-0000-4000-8000-000000000501",
          versionNumber: 2,
        }),
        latestJob: Object.freeze({
          completedAt: now,
          createdAt: now,
          errorCode: "stale_superseded",
          executionAttemptCount: 1,
          heartbeatAt: now,
          jobId: "00000000-0000-4000-8000-000000000601",
          leaseExpiresAt: null,
          startedAt: now,
          status: "cancelled",
        }),
      }),
    );

    await expect(
      loadCompanyBrainState(repository, { ...actor, asOf: now, companyId }),
    ).resolves.toMatchObject({
      ok: true,
      view: {
        refresh: { state: "human_owned", terminalJobId: null },
        research: { state: "stale" },
      },
    });
  });

  it("maps only sanitized terminal failure categories", async () => {
    const repository = port(
      snapshot({
        latestJob: Object.freeze({
          completedAt: now,
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
          errorCode: "provider_credits_exhausted",
          executionAttemptCount: 1,
          heartbeatAt: now,
          jobId: "00000000-0000-4000-8000-000000000601",
          leaseExpiresAt: null,
          startedAt: now,
          status: "failed",
        }),
      }),
    );

    await expect(
      loadCompanyBrainState(repository, { ...actor, asOf: now, companyId }),
    ).resolves.toMatchObject({
      ok: true,
      view: {
        research: { failureKind: "credits", state: "failed" },
      },
    });
  });

  it("fails closed for malformed actors and protected denial outcomes", async () => {
    const repository = port(snapshot());
    await expect(
      loadCompanyIdentity(repository, {
        actorAuthUserId: "not-a-uuid",
        actorMemberId: actor.actorMemberId,
        slug: "acme",
      }),
    ).resolves.toEqual({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });

    vi.mocked(repository.loadCompanyBrain).mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(
      loadCompanyBrainState(repository, { ...actor, asOf: now, companyId }),
    ).resolves.toEqual({
      error: { code: "company_forbidden", kind: "forbidden" },
      ok: false,
    });
  });
});
