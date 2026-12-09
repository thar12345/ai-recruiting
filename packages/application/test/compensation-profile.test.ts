import { describe, expect, it } from "vitest";

import type { SourcingProfileV5 } from "@provena/contracts";

import { buildCompensationProfile } from "../src/compensation-profile.ts";

const currentJob = {
  employerName: "Example Software",
  title: "Senior Software Engineer",
  startDate: { precision: "month", value: "2024-02" },
  endDate: null,
  location: "Toronto, Canada",
  providerCompanyId: "private-provider-company-id",
} as const;

const previousJob = {
  employerName: "Previous Software",
  title: "Software Engineer",
  startDate: { precision: "year", value: "2020" },
  endDate: { precision: "month", value: "2024-01" },
  location: "Vancouver, Canada",
  providerCompanyId: "another-provider-company-id",
} as const;

function profile(changes: Partial<SourcingProfileV5> = {}): SourcingProfileV5 {
  return {
    schemaVersion: 5,
    currentCompanyName: "Example Software",
    currentTitle: "Senior Software Engineer",
    currentEmployment: [currentJob],
    pastEmployment: [previousJob],
    location: "Toronto, Canada",
    firstName: "Avery",
    fullName: "Avery Quill",
    exaPersonId: "private-provider-person-id",
    linkedinUrl: "https://www.linkedin.com/in/avery-quill",
    photoUrl: "https://images.example.test/avery.jpg",
    observedAt: "2026-11-30T00:00:00Z",
    profileText:
      "## Experience\n### Senior Software Engineer at Example Software\nBuilt testing agents adopted by five engineering teams. Owned the distributed execution service.",
    schools: [
      {
        name: "Example University",
        degree: "Computer Science",
        startYear: 2016,
        endYear: 2020,
      },
    ],
    ...changes,
  };
}

describe("buildCompensationProfile", () => {
  it("preserves career dates and the work narrative needed to interpret a title", () => {
    const projected = buildCompensationProfile(profile());
    expect(projected).toMatchObject({
      projectionVersion: 1,
      location: "Toronto, Canada",
      historyTruncated: false,
      currentEmployment: [
        {
          employerName: currentJob.employerName,
          title: currentJob.title,
          startDate: currentJob.startDate,
          endDate: null,
        },
      ],
      pastEmployment: [
        {
          employerName: previousJob.employerName,
          title: previousJob.title,
          startDate: previousJob.startDate,
          endDate: previousJob.endDate,
        },
      ],
    });
    expect(projected?.workNarrative).toContain(
      "Built testing agents adopted by five engineering teams.",
    );
    expect(projected?.workNarrative).toContain(
      "Owned the distributed execution service.",
    );
  });

  it("keeps job locations when they differ from the person's location", () => {
    const projected = buildCompensationProfile(
      profile({
        location: "Toronto, Canada",
        currentEmployment: [
          { ...currentJob, location: "New York, United States" },
        ],
        pastEmployment: [
          { ...previousJob, location: "London, United Kingdom" },
        ],
      }),
    );
    expect(projected?.location).toBe("Toronto, Canada");
    expect(projected?.currentEmployment[0]?.location).toBe(
      "New York, United States",
    );
    expect(projected?.pastEmployment[0]?.location).toBe(
      "London, United Kingdom",
    );
  });

  it("omits identity, school dates, provider identifiers and arbitrary legacy fields", () => {
    const input = {
      ...profile(),
      schemaVersion: 2,
      roleBudget: "CAD 250000 total",
      email: "avery@example.test",
      currentEmployment: [{ ...currentJob, contact: "sensitive@example.test" }],
      profileText:
        "## Experience\nAvery Quill built testing agents. Contact avery@example.test. https://www.linkedin.com/in/avery-quill",
    };
    const serialized = JSON.stringify(buildCompensationProfile(input));
    for (const omitted of [
      "Avery Quill",
      "avery@example.test",
      "sensitive@example.test",
      "linkedin.com",
      "images.example.test",
      "private-provider-person-id",
      "private-provider-company-id",
      "another-provider-company-id",
      "Example University",
      "2016",
      "250000",
      "roleBudget",
    ]) {
      expect(serialized).not.toContain(omitted);
    }
    expect(serialized).toContain("built testing agents");
  });

  it("abstains when a former employer appears only in a headline", () => {
    expect(
      buildCompensationProfile(
        profile({
          currentEmployment: [],
          currentCompanyName: null,
          currentTitle: null,
          headline: "Previously at Example Software",
        }),
      ),
    ).toBeNull();
  });

  it("requires a title and employer for a current role", () => {
    expect(
      buildCompensationProfile(
        profile({ currentEmployment: [{ ...currentJob, title: null }] }),
      ),
    ).toBeNull();
    expect(
      buildCompensationProfile(
        profile({ currentEmployment: [{ ...currentJob, employerName: null }] }),
      ),
    ).toBeNull();
  });

  it("keeps multiple ongoing jobs for the estimator to resolve", () => {
    const projected = buildCompensationProfile(
      profile({
        currentEmployment: [
          currentJob,
          {
            ...currentJob,
            employerName: "Example Studio",
            title: "Advisor",
          },
        ],
      }),
    );
    expect(projected?.currentEmployment.map((entry) => entry.title)).toEqual([
      "Senior Software Engineer",
      "Advisor",
    ]);
  });

  it("allows an absent narrative without manufacturing descriptions", () => {
    const input = profile();
    delete input.profileText;
    expect(buildCompensationProfile(input)?.workNarrative).toBeNull();
  });

  it("abstains on redacted, unsupported and malformed versioned profiles", () => {
    for (const input of [
      null,
      { redacted: true },
      { ...profile(), schemaVersion: 999 },
      { ...profile(), currentEmployment: "invalid" },
      { ...profile(), currentEmployment: [{ ...currentJob, title: 42 }] },
      {
        ...profile(),
        currentEmployment: [
          {
            ...currentJob,
            startDate: { precision: "month", value: "2024-99" },
          },
        ],
      },
    ]) {
      expect(buildCompensationProfile(input)).toBeNull();
    }
  });

  it("bounds legacy histories and narrative without claiming known completeness", () => {
    const projected = buildCompensationProfile({
      ...profile(),
      schemaVersion: 2,
      currentEmployment: Array.from({ length: 25 }, () => currentJob),
      pastEmployment: Array.from({ length: 25 }, () => previousJob),
      profileText: "Built distributed systems. ".repeat(500),
    });
    expect(projected?.currentEmployment).toHaveLength(20);
    expect(projected?.pastEmployment).toHaveLength(20);
    expect(projected?.workNarrative?.length).toBeLessThanOrEqual(4_000);
    expect(projected?.historyTruncated).toBe(true);
  });

  it("refuses an oversized v5 history instead of treating a partial history as complete", () => {
    expect(
      buildCompensationProfile({
        ...profile(),
        pastEmployment: Array.from({ length: 21 }, () => previousJob),
      }),
    ).toBeNull();
  });
});
