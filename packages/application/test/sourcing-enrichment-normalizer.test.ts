import { describe, expect, it } from "vitest";

import { sourcingEnrichedProfileIsThin } from "@provena/domain";

import {
  normalizeSourcingDevPlatformEvidence,
  normalizeSourcingEnrichedProfile,
} from "../src/sourcing-enrichment-normalizer.ts";
import { normalizeProfessionalSearchProfile } from "../src/sourcing-search-normalizer.ts";

const observedAt = "2026-09-12T00:00:00.000Z";

function enrichedPerson(overrides: Record<string, unknown> = {}) {
  return {
    crustdata_person_id: 4242,
    basic_profile: {
      name: "Synthetic Candidate",
      headline: "Senior Software Engineer",
      current_title: "Senior Software Engineer",
      summary:
        "Builds distributed payment systems. Leads the ledger platform team.",
      location: {
        raw: "New York, New York, United States",
        city: "New York",
        state: "New York",
        country: "United States",
      },
      normalized_title: { matched_title: "Software Engineer" },
    },
    social_handles: {
      professional_network_identifier: {
        profile_url: "https://www.linkedin.com/in/synthetic-candidate",
      },
      twitter_identifier: { slug: "synthetic-twitter-handle" },
    },
    experience: {
      employment_details: {
        current: [
          {
            name: "Synthetic Payments",
            title: "Senior Software Engineer",
            description:
              "Owned the payments ledger end to end. Migrated it to an event log.",
            start_date: "2022-01-01T00:00:00",
            business_email_verified: true,
            seniority_level: "Senior",
          },
        ],
        past: [
          {
            name: "Synthetic Logistics",
            title: "Software Engineer",
            description: "Backend services.",
            start_date: "2018-03-01T00:00:00",
            end_date: "2021-12-01T00:00:00",
          },
        ],
      },
    },
    education: { schools: [{ school: "Synthetic University", degree: "BS" }] },
    skills: { professional_network_skills: ["Go", "Kafka", "Go", " "] },
    honors: [{ title: "Hackathon winner", issuer: "Synthetic Guild" }],
    profile_ranking: { profile_rank: 812, quality: "high" },
    metadata: { updated_at: "2026-08-01T00:00:00" },
    contact: {
      personal_emails: [{ email: "private@example.com", status: "valid" }],
    },
    ...overrides,
  };
}

describe("Person Enrich professional snapshot", () => {
  it("produces a schema 2 profile-enrich snapshot with enriched evidence present", async () => {
    const result = await normalizeSourcingEnrichedProfile(enrichedPerson(), {
      observedAt,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const snapshot = result.record.snapshot;
    expect(snapshot.schemaVersion).toBe(2);
    expect(snapshot.evidenceScope).toBe("profile_enrich");
    expect(snapshot.profileSummary).toMatchObject({
      availability: "present",
      sourceFieldId: "basic_profile.summary",
    });
    expect(snapshot.skills).toEqual({
      availability: "present",
      sourceFieldId: "basic_profile.skills",
      truncation: null,
      value: ["Go", "Kafka"],
    });
    expect(snapshot.honors).toMatchObject({
      availability: "present",
      value: ["Hackathon winner, Synthetic Guild"],
    });
    expect(snapshot.certifications).toMatchObject({
      availability: "not_entitled",
      sourceFieldId: "basic_profile.certifications",
    });
    expect(snapshot.currentEmployment[0]?.description).toMatchObject({
      availability: "present",
      sourceFieldId: "employment.current.0.description",
    });
    expect(
      "profileRanking" in snapshot ? snapshot.profileRanking : null,
    ).toMatchObject({ availability: "present", value: 812 });
    expect(snapshot.providerPersonId).toMatchObject({ value: 4242 });
    expect(sourcingEnrichedProfileIsThin(snapshot)).toBe(false);
  });

  it("never copies contact data or unrequested handles", async () => {
    const result = await normalizeSourcingEnrichedProfile(enrichedPerson(), {
      observedAt,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("private@example.com");
    expect(serialized).not.toContain("synthetic-twitter-handle");
    expect(serialized).not.toMatch(/email|phone|contact/iu);
  });

  it("records missing enriched facts as absent and keeps a thin profile thin", async () => {
    const result = await normalizeSourcingEnrichedProfile(
      enrichedPerson({
        basic_profile: { name: "Synthetic Thin", headline: "Engineer" },
        experience: {
          employment_details: {
            current: [
              {
                name: "Synthetic Startup",
                title: "Engineer",
                description: "Writes code.",
              },
            ],
            past: [],
          },
        },
        skills: null,
        honors: [],
      }),
      { observedAt },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.snapshot.profileSummary.availability).toBe("absent");
    expect(result.record.snapshot.skills.availability).toBe("absent");
    expect(result.record.snapshot.honors.availability).toBe("absent");
    expect(sourcingEnrichedProfileIsThin(result.record.snapshot)).toBe(true);
  });

  it("marks an unfamiliar enriched wire type unsupported instead of failing", async () => {
    const result = await normalizeSourcingEnrichedProfile(
      enrichedPerson({ skills: { professional_network_skills: "Go" } }),
      { observedAt },
    );
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.record.snapshot.skills.availability).toBe("unsupported");
  });

  it("refuses a value that is not a profile", async () => {
    await expect(
      normalizeSourcingEnrichedProfile(["not", "a", "profile"], { observedAt }),
    ).resolves.toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("leaves Search snapshots on their original not-requested evidence", async () => {
    const search = await normalizeProfessionalSearchProfile(enrichedPerson(), {
      inputOrdinal: 0,
      observedAt,
      profileSchemaVersion: 2,
    });
    expect(search.ok).toBe(true);
    if (!search.ok) return;
    expect(search.value.record.snapshot.evidenceScope).toBe("search");
    expect(search.value.record.snapshot.profileSummary.availability).toBe(
      "not_requested",
    );
    expect(search.value.record.snapshot.skills.availability).toBe(
      "not_requested",
    );
    expect(search.value.record.snapshot.certifications.availability).toBe(
      "not_requested",
    );
  });
});

describe("GitHub dev-platform evidence", () => {
  const github = {
    profile_url: "https://github.com/synthlogin",
    name: "Synthetic Candidate",
    email: "private@example.com",
    bio: "Personal bio",
    total_repos: 3,
    total_stars: 111,
    max_stars: 90,
    all_languages: ["Rust"],
    repos: [
      {
        full_name: "synthlogin/ledger",
        description:
          "Ledger by synthlogin (Synthetic Candidate), see https://example.org, github.com/synthlogin/ledger, @friend or mail a@b.co",
        primary_language: "Go",
        stars: 12,
        topics: ["kafka", "synthlogin", "event-sourcing"],
        github_pushed_at: "2026-07-01T10:00:00Z",
      },
      {
        full_name: "synthlogin/queue",
        description: "A fast queue.",
        primary_language: "Go",
        stars: 30,
        topics: [],
        github_pushed_at: "2026-05-01T10:00:00Z",
      },
      {
        full_name: "other/fork",
        is_fork: true,
        primary_language: "C",
        stars: 90,
        github_pushed_at: "2026-08-01T10:00:00Z",
      },
    ],
  };

  it("keeps bounded aggregates and redacts identity from descriptions", () => {
    const result = normalizeSourcingDevPlatformEvidence({
      dev_platform_profiles: [github],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.availability).toBe("present");
    expect(result.evidence.sourceFieldId).toBe("basic_profile.dev_platform");
    const value = result.evidence.value!;
    expect(value.primaryLanguages).toEqual(["Go", "Rust"]);
    expect(value.repositoryCount).toBe(3);
    expect(value.totalStars).toBe(111);
    expect(value.maximumRepositoryStars).toBe(90);
    expect(value.lastPushedOn).toBe("2026-08-01");
    expect(value.topRepositories.map((repo) => repo.stars)).toEqual([30, 12]);
    const serialized = JSON.stringify(result).toLowerCase();
    for (const forbidden of [
      "synthlogin",
      "synthetic candidate",
      "synthetic",
      "candidate",
      "private@example.com",
      "a@b.co",
      "@friend",
      "https://",
      "github.com",
      "personal bio",
      'ledger"',
    ])
      expect(serialized).not.toContain(forbidden);
    expect(value.topRepositories[1]?.topics).toEqual([
      "kafka",
      "event-sourcing",
    ]);
  });

  it("treats no GitHub profile as absent evidence, never a failure", () => {
    for (const personData of [
      {},
      { dev_platform_profiles: null },
      { dev_platform_profiles: [] },
    ])
      expect(normalizeSourcingDevPlatformEvidence(personData)).toEqual({
        ok: true,
        evidence: {
          availability: "absent",
          sourceFieldId: "basic_profile.dev_platform",
          truncation: null,
          value: null,
        },
      });
  });

  it("refuses a malformed dev-platform answer", () => {
    expect(
      normalizeSourcingDevPlatformEvidence({ dev_platform_profiles: "x" }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(normalizeSourcingDevPlatformEvidence(null)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });
});
