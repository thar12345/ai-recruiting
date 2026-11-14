import { describe, expect, it, vi } from "vitest";

import { createCompanyBrainReadRepository } from "../src/company-brain-repository.ts";

const actor = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
});
const companyId = "00000000-0000-4000-8000-000000000301";
const brainId = "00000000-0000-4000-8000-000000000401";
const versionId = "00000000-0000-4000-8000-000000000501";
const timestamp = "2026-09-02T12:00:00.000Z";

function executor(result: unknown) {
  return vi.fn().mockResolvedValue(result);
}

function repository(result: unknown) {
  return createCompanyBrainReadRepository(
    executor(result),
    () => new Error("safe"),
  );
}

function coverage(value: "supported" | "unknown" = "supported") {
  return Object.fromEntries(
    [
      "what_they_do",
      "stage_and_funding",
      "competitor",
      "talent_source",
      "selling_point",
    ].map((section) => [
      section,
      {
        coverage: value,
        human_edit_reason: null,
        provenance: "ai_researched",
        researched_at: timestamp,
      },
    ]),
  );
}

describe("the Company Brain read repository", () => {
  it("maps the persisted primary domain into Company identity", async () => {
    await expect(
      repository([
        {
          companyId,
          companyName: "Acme",
          companySlug: "acme",
          companyStatus: "active",
          logoVersion: "4",
          outcome: "loaded",
          primaryDomain: "acme.example",
        },
      ]).loadCompanyIdentity({ ...actor, slug: "acme" }),
    ).resolves.toEqual({
      outcome: "loaded",
      value: {
        companyId,
        logoVersion: "4",
        name: "Acme",
        primaryDomain: "acme.example",
        slug: "acme",
        status: "active",
      },
    });
  });

  it("reads a Company identity by id through the by-id door only", async () => {
    const execute = executor([
      {
        companyId,
        companyName: "Acme",
        companySlug: "acme",
        companyStatus: "active",
        logoVersion: null,
        outcome: "loaded",
        primaryDomain: null,
      },
    ]);
    const reads = createCompanyBrainReadRepository(
      execute,
      () => new Error("safe"),
    );

    await expect(
      reads.loadCompanyIdentityById({
        ...actor,
        companyId: companyId.toUpperCase(),
      }),
    ).resolves.toEqual({
      outcome: "loaded",
      value: {
        companyId,
        logoVersion: null,
        name: "Acme",
        primaryDomain: null,
        slug: "acme",
        status: "active",
      },
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.load_company_identity_by_id(");
    expect(values).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      companyId.toUpperCase(),
    ]);
  });

  it.each(["actor_forbidden", "not_found"] as const)(
    "maps the %s outcome of the by-id door and rejects stray data",
    async (outcome) => {
      const empty = {
        companyId: null,
        companyName: null,
        companySlug: null,
        companyStatus: null,
        logoVersion: null,
        outcome,
        primaryDomain: null,
      };

      await expect(
        repository([empty]).loadCompanyIdentityById({ ...actor, companyId }),
      ).resolves.toEqual({ outcome });
      await expect(
        repository([{ ...empty, companyName: "Acme" }]).loadCompanyIdentityById(
          { ...actor, companyId },
        ),
      ).rejects.toThrow("safe");
    },
  );

  it("fails closed when the by-id door returns another Company or a malformed row", async () => {
    const loaded = {
      companyId: "00000000-0000-4000-8000-000000000399",
      companyName: "Acme",
      companySlug: "acme",
      companyStatus: "active",
      logoVersion: null,
      outcome: "loaded",
      primaryDomain: null,
    };

    await expect(
      repository([loaded]).loadCompanyIdentityById({ ...actor, companyId }),
    ).rejects.toThrow("safe");
    await expect(
      repository([
        { ...loaded, companyId, providerDetail: "x" },
      ]).loadCompanyIdentityById({ ...actor, companyId }),
    ).rejects.toThrow("safe");
    await expect(
      repository([]).loadCompanyIdentityById({ ...actor, companyId }),
    ).rejects.toThrow("safe");
  });

  it("fails closed on a malformed logo version in Company identity", async () => {
    await expect(
      repository([
        {
          companyId,
          companyName: "Acme",
          companySlug: "acme",
          companyStatus: "active",
          logoVersion: "-1",
          outcome: "loaded",
          primaryDomain: null,
        },
      ]).loadCompanyIdentity({ ...actor, slug: "acme" }),
    ).rejects.toThrow("safe");
  });

  it("strictly maps a grounded current version", async () => {
    const result = [
      {
        brainId,
        companyId,
        currentVersion: {
          coverage: coverage(),
          createdAt: timestamp,
          items: [
            {
              itemId: "00000000-0000-4000-8000-000000000601",
              ordinal: 0,
              originKind: "web_researched",
              section: "what_they_do",
              sources: [
                {
                  publishedAt: null,
                  publisher: "example.com",
                  retrievedAt: timestamp,
                  sourceId: "00000000-0000-4000-8000-000000000701",
                  title: "Company overview",
                  url: "https://example.com/company",
                },
              ],
              stableKey: "what_they_do:primary",
              text: "Builds a recruiting operations platform.",
            },
            ...[
              "stage_and_funding",
              "competitor",
              "talent_source",
              "selling_point",
            ].map((section, index) => ({
              itemId: `00000000-0000-4000-8000-00000000060${index + 2}`,
              ordinal: 0,
              originKind: "human_authored",
              section,
              sources: [],
              stableKey: `${section}:primary`,
              text: `Supported ${section}`,
            })),
          ],
          schemaVersion: 2,
          versionId,
          versionNumber: 1,
        },
        latestJob: {
          completedAt: timestamp,
          createdAt: timestamp,
          errorCode: null,
          executionAttemptCount: 1,
          heartbeatAt: timestamp,
          jobId: "00000000-0000-4000-8000-000000000801",
          leaseExpiresAt: null,
          startedAt: timestamp,
          status: "succeeded",
        },
        lockVersion: 1n,
        outcome: "loaded",
      },
    ];

    const mapped = await repository(result).loadCompanyBrain({
      ...actor,
      companyId,
    });
    expect(mapped).toMatchObject({ outcome: "loaded" });
    if (mapped.outcome !== "loaded") return;
    expect(mapped.value.companyId).toBe(companyId);
    expect(mapped.value.currentVersion).toMatchObject({
      schemaVersion: 2,
      versionId,
    });
    expect(mapped.value.currentVersion?.sections).toHaveLength(5);
    expect(mapped.value.currentVersion?.sections[0]).toMatchObject({
      coverage: "supported",
      section: "what_they_do",
    });
    expect(mapped.value.currentVersion?.sections[0]?.items[0]).toMatchObject({
      sources: [{ url: "https://example.com/company" }],
      text: "Builds a recruiting operations platform.",
    });
  });

  it("reads nine-section research with multiple overview bullets and refuses those sections in historical versions", async () => {
    const sections = [
      "what_they_do",
      "customers_and_business_model",
      "competitor",
      "technology_and_engineering",
      "stage_and_funding",
      "growth_and_momentum",
      "founders_and_team",
      "selling_point",
      "talent_source",
    ];
    const currentVersion = {
      coverage: Object.fromEntries(
        sections.map((section) => [
          section,
          {
            coverage: "supported",
            human_edit_reason: "Reviewed",
            provenance: "cpl_edited",
            researched_at: null,
          },
        ]),
      ),
      createdAt: timestamp,
      items: sections.flatMap((section, index) =>
        Array.from(
          { length: section === "what_they_do" ? 2 : 1 },
          (_, ordinal) => ({
            itemId: `00000000-0000-4000-8000-${String(100 + index * 10 + ordinal).padStart(12, "0")}`,
            ordinal,
            originKind: "human_authored",
            section,
            sources: [],
            stableKey: `${section}:${ordinal}`,
            text: `Concrete research ${section} ${ordinal}`,
          }),
        ),
      ),
      schemaVersion: 3,
      versionId,
      versionNumber: 1,
    };
    const row = {
      brainId,
      companyId,
      currentVersion,
      latestJob: null,
      lockVersion: 1,
      outcome: "loaded",
    };
    const mapped = await repository([row]).loadCompanyBrain({
      ...actor,
      companyId,
    });
    expect(mapped.outcome).toBe("loaded");
    if (mapped.outcome !== "loaded") return;
    expect(mapped.value.currentVersion?.sections).toHaveLength(9);
    expect(mapped.value.currentVersion?.sections[0]?.items).toHaveLength(2);
    await expect(
      repository([
        { ...row, currentVersion: { ...currentVersion, schemaVersion: 2 } },
      ]).loadCompanyBrain({ ...actor, companyId }),
    ).rejects.toThrow("safe");
  });

  it("maps rootless and empty Role projections without inventing records", async () => {
    await expect(
      repository([
        {
          brainId: null,
          companyId,
          currentVersion: null,
          latestJob: null,
          lockVersion: null,
          outcome: "loaded",
        },
      ]).loadCompanyBrain({ ...actor, companyId }),
    ).resolves.toEqual({
      outcome: "loaded",
      value: {
        brainId: null,
        companyId,
        currentVersion: null,
        latestJob: null,
        lockVersion: null,
      },
    });

    await expect(
      repository([
        {
          companyId,
          outcome: "loaded",
          roleCreatedAt: null,
          roleId: null,
          roleStatus: null,
          roleTitle: null,
        },
      ]).loadCompanyRoles({ ...actor, companyId }),
    ).resolves.toEqual({ outcome: "loaded", value: [] });
  });

  it("treats schema-v1 items as legacy and never as sourced machine facts", async () => {
    const legacyCoverage = Object.fromEntries(
      [
        "what_they_do",
        "stage_and_funding",
        "competitor",
        "talent_source",
        "selling_point",
      ].map((section) => [section, section === "what_they_do"]),
    );
    const result = [
      {
        brainId,
        companyId,
        currentVersion: {
          coverage: legacyCoverage,
          createdAt: timestamp,
          items: [
            {
              itemId: "00000000-0000-4000-8000-000000000601",
              ordinal: 0,
              originKind: null,
              section: "what_they_do",
              sources: [],
              stableKey: null,
              text: "Stored legacy fact",
            },
          ],
          schemaVersion: 1,
          versionId,
          versionNumber: 1,
        },
        latestJob: null,
        lockVersion: 0,
        outcome: "loaded",
      },
    ];

    const mapped = await repository(result).loadCompanyBrain({
      ...actor,
      companyId,
    });
    expect(mapped.outcome).toBe("loaded");
    if (mapped.outcome !== "loaded") return;
    expect(mapped.value.currentVersion?.sections).toHaveLength(5);
    expect(mapped.value.currentVersion?.sections[0]).toMatchObject({
      items: [{ origin: "legacy_unverified", sources: [] }],
      provenance: "legacy_unverified",
    });
  });

  it("rejects unsafe source URLs and malformed exact projections with a safe error", async () => {
    const malformed = repository([
      {
        companyId,
        companyName: "Acme",
        primaryDomain: "acme.example",
        companySlug: "acme",
        companyStatus: "active",
        outcome: "loaded",
        providerDetail: "must not pass",
      },
    ]);
    await expect(
      malformed.loadCompanyIdentity({ ...actor, slug: "acme" }),
    ).rejects.toThrow("safe");

    const unsafe = repository([
      {
        brainId,
        companyId,
        currentVersion: {
          coverage: coverage("unknown"),
          createdAt: timestamp,
          items: [
            {
              itemId: "00000000-0000-4000-8000-000000000601",
              ordinal: 0,
              originKind: "web_researched",
              section: "what_they_do",
              sources: [
                {
                  publishedAt: null,
                  publisher: "localhost",
                  retrievedAt: timestamp,
                  sourceId: "00000000-0000-4000-8000-000000000701",
                  title: "Unsafe",
                  url: "https://localhost/company",
                },
              ],
              stableKey: "what_they_do:primary",
              text: "Unsafe",
            },
          ],
          schemaVersion: 2,
          versionId,
          versionNumber: 1,
        },
        latestJob: null,
        lockVersion: 1,
        outcome: "loaded",
      },
    ]);
    await expect(
      unsafe.loadCompanyBrain({ ...actor, companyId }),
    ).rejects.toThrow("safe");
  });

  it("requires the protected result to match the requested Company", async () => {
    const otherCompany = "00000000-0000-4000-8000-000000000999";
    await expect(
      repository([
        {
          companyId: otherCompany,
          outcome: "loaded",
          roleCreatedAt: timestamp,
          roleId: "00000000-0000-4000-8000-000000000901",
          roleStatus: "active",
          roleTitle: "Account Executive",
        },
      ]).loadCompanyRoles({ ...actor, companyId }),
    ).rejects.toThrow("safe");
  });
});
