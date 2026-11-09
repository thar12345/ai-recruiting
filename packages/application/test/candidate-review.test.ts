import { describe, expect, it } from "vitest";
import { decodeCandidateReviewProfile } from "../src/candidate-review.ts";

describe("decodeCandidateReviewProfile", () => {
  it("decodes dated v2 profile fields and rejects unsafe URLs", () => {
    const profile = decodeCandidateReviewProfile(2, {
      fullName: "Ada Lovelace",
      location: "Toronto",
      photoUrl: "javascript:alert(1)",
      linkedinUrl: "https://www.linkedin.com/in/ada-lovelace",
      currentEmployment: [
        {
          name: "Ignored",
          employerName: "Analytical Engines",
          title: "Engineer",
          startDate: { precision: "month", value: "2024-03" },
        },
      ],
      pastEmployment: [],
      schools: [
        {
          name: "University of London",
          startDate: { precision: "year", value: "2020" },
        },
      ],
    });
    expect(profile?.photoUrl).toBeNull();
    expect(profile?.currentEmployment[0]?.startDate).toEqual({
      precision: "month",
      value: "2024-03",
    });
    expect(profile?.schools[0]?.name).toBe("University of London");
  });

  it("preserves legacy v1 location, photo, and undated schools", () => {
    const profile = decodeCandidateReviewProfile(1, {
      fullName: "Grace Hopper",
      location: "New York",
      photoUrl: "https://images.example.test/grace.jpg",
      linkedinUrl: "https://linkedin.com/in/grace-hopper",
      currentEmployment: [{ employerName: "US Navy", title: "Rear Admiral" }],
      pastEmployment: [],
      schools: [{ name: "Yale University" }],
    });
    expect(profile).toMatchObject({
      location: "New York",
      photoUrl: "https://images.example.test/grace.jpg",
    });
    expect(profile?.schools).toEqual([
      {
        degree: null,
        degreeTruncated: null,
        description: null,
        descriptionTruncated: null,
        endDate: null,
        location: null,
        locationTruncated: null,
        name: "Yale University",
        startDate: null,
      },
    ]);
    expect(profile?.richerDetailsSaved).toBe(false);
    expect(profile?.collectionEvidence.schools).toEqual({
      invalidWithinLimitCount: null,
      omittedByLimitCount: null,
      receivedCount: null,
    });
  });

  it("rejects unsupported versions and malformed required identity", () => {
    expect(decodeCandidateReviewProfile(4, { fullName: "Ada" })).toBeNull();
    expect(decodeCandidateReviewProfile(2, { fullName: "" })).toBeNull();
  });

  it("decodes a v5 Exa profile with year-precision schools and whole collections", () => {
    const profile = decodeCandidateReviewProfile(5, {
      schemaVersion: 5,
      exaPersonId: "exa-person-1",
      firstName: "Ada",
      fullName: "Ada Lovelace",
      currentCompanyName: "Analytical Engines",
      currentTitle: "Founding engineer",
      linkedinUrl: "https://www.linkedin.com/in/ada-lovelace",
      location: "London, United Kingdom",
      observedAt: "2026-10-01T00:00:00Z",
      currentEmployment: [
        {
          employerName: "Analytical Engines",
          endDate: null,
          location: null,
          providerCompanyId: "company-1",
          startDate: { precision: "month", value: "2024-03" },
          title: "Founding engineer",
        },
      ],
      pastEmployment: [],
      schools: [
        {
          degree: "BSc Mathematics",
          endYear: 2012,
          name: "UCL",
          startYear: 2009,
        },
        {
          degree: null,
          endYear: null,
          name: "Open University",
          startYear: null,
        },
      ],
    });
    expect(profile).toMatchObject({
      fullName: "Ada Lovelace",
      headline: null,
      photoUrl: null,
      location: "London, United Kingdom",
      linkedinUrl: "https://www.linkedin.com/in/ada-lovelace",
      richerDetailsSaved: true,
    });
    expect(profile?.currentEmployment).toEqual([
      {
        employerDomain: null,
        employerName: "Analytical Engines",
        title: "Founding engineer",
        startDate: { precision: "month", value: "2024-03" },
        endDate: null,
      },
    ]);
    expect(profile?.schools).toEqual([
      expect.objectContaining({
        name: "UCL",
        degree: "BSc Mathematics",
        startDate: { precision: "year", value: "2009" },
        endDate: { precision: "year", value: "2012" },
      }),
      expect.objectContaining({
        name: "Open University",
        degree: null,
        startDate: null,
        endDate: null,
      }),
    ]);
    expect(profile?.collectionEvidence.schools).toEqual({
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 0,
      receivedCount: 2,
    });
  });

  it("shows a saved v5 headline and still reads older snapshots without one", () => {
    const profile = { schemaVersion: 5, fullName: "Avery Quillfeather" };
    expect(
      decodeCandidateReviewProfile(5, {
        ...profile,
        headline: "Growth at Example",
      })?.headline,
    ).toBe("Growth at Example");
    expect(decodeCandidateReviewProfile(5, profile)?.headline).toBeNull();
  });

  it("shows a v5 profile's photo, and only over https", () => {
    const stored = {
      schemaVersion: 5,
      exaPersonId: "exa-person-1",
      fullName: "Ada Lovelace",
      currentEmployment: [],
      pastEmployment: [],
      schools: [],
    };
    const photoUrl = "https://media.licdn.com/dms/image/synthetic/photo.jpg";
    expect(
      decodeCandidateReviewProfile(5, { ...stored, photoUrl })?.photoUrl,
    ).toBe(photoUrl);
    expect(
      decodeCandidateReviewProfile(5, {
        ...stored,
        photoUrl: "http://images.example.test/a.jpg",
      })?.photoUrl,
    ).toBeNull();
    expect(decodeCandidateReviewProfile(5, stored)?.photoUrl).toBeNull();
  });

  it("never carries a v5 profile's judge-only text into what a card shows", () => {
    const stored = {
      schemaVersion: 5,
      exaPersonId: "exa-person-1",
      firstName: "Ada",
      fullName: "Ada Lovelace",
      currentCompanyName: "Analytical Engines",
      currentTitle: "Founding engineer",
      linkedinUrl: "https://www.linkedin.com/in/ada-lovelace",
      location: "London, United Kingdom",
      observedAt: null,
      currentEmployment: [],
      pastEmployment: [],
      schools: [],
    };
    const withText = decodeCandidateReviewProfile(5, {
      ...stored,
      profileText: "## About\nSynthetic narrative for the judge only.",
    });
    expect(withText).toEqual(decodeCandidateReviewProfile(5, stored));
    expect(JSON.stringify(withText)).not.toContain("profileText");
    expect(JSON.stringify(withText)).not.toContain("narrative");
  });

  it("requires the embedded v5 tag and refuses a version nobody decodes", () => {
    expect(decodeCandidateReviewProfile(5, { fullName: "Ada" })).toBeNull();
    expect(
      decodeCandidateReviewProfile(4, { fullName: "Ada", schemaVersion: 5 }),
    ).toBeNull();
    expect(
      decodeCandidateReviewProfile(5, { fullName: "", schemaVersion: 5 }),
    ).toBeNull();
    expect(
      decodeCandidateReviewProfile(6, { fullName: "Ada", schemaVersion: 6 }),
    ).toBeNull();
  });

  it("decodes v3 education details and truthful collection loss", () => {
    const profile = decodeCandidateReviewProfile(3, {
      schemaVersion: 3,
      fullName: "Ada Lovelace",
      currentEmployment: [
        {
          employerName: "Analytical Engines",
          startDate: { precision: "month", value: "2024-03" },
          title: "Engineer",
        },
      ],
      pastEmployment: [],
      schools: [
        {
          degree: "Bachelor of Science",
          degreeTruncated: false,
          description: "Research\nEngineering society",
          descriptionTruncated: true,
          location: "London, UK",
          locationTruncated: false,
          name: "University of London",
          startDate: { precision: "year", value: "2020" },
        },
      ],
      collectionEvidence: {
        currentEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 2,
          receivedCount: 12,
        },
        pastEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
        schools: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 1,
        },
      },
    });
    expect(profile?.richerDetailsSaved).toBe(true);
    expect(profile?.schools[0]).toMatchObject({
      degree: "Bachelor of Science",
      description: "Research\nEngineering society",
      descriptionTruncated: true,
      location: "London, UK",
    });
    // The supplied current-history evidence contradicts the one saved entry,
    // so the reader declines to make a loss claim.
    expect(
      profile?.collectionEvidence.currentEmployment.receivedCount,
    ).toBeNull();
    expect(profile?.collectionEvidence.schools.receivedCount).toBe(1);
  });

  it("requires an embedded v3 tag and degrades malformed optional details", () => {
    expect(
      decodeCandidateReviewProfile(3, { fullName: "Ada", schemaVersion: 2 }),
    ).toBeNull();
    expect(
      decodeCandidateReviewProfile(2, { fullName: "Ada", schemaVersion: 3 }),
    ).toBeNull();
    const profile = decodeCandidateReviewProfile(3, {
      schemaVersion: 3,
      fullName: "Ada",
      schools: [
        {
          degree: "x".repeat(301),
          degreeTruncated: false,
          description: { unexpected: true },
          descriptionTruncated: true,
          location: null,
          locationTruncated: true,
          name: "University",
        },
      ],
    });
    expect(profile?.schools[0]).toMatchObject({
      degree: null,
      degreeTruncated: null,
      description: null,
      descriptionTruncated: null,
      location: null,
      locationTruncated: null,
    });
  });

  it("validates a v3 row's truncation evidence against v3's own 10-entry limit, not v4's wider 20 (S1, PRO-300)", () => {
    // v4 raised the shared employment cap to 20, but this row is v3: it was
    // written when the limit was 10, so its stored omittedByLimitCount (5)
    // is only truthful against that original limit.
    const tenSaved = Array.from({ length: 10 }, (_, index) => ({
      employerName: `Company ${String(index)}`,
      title: "Engineer",
    }));
    const profile = decodeCandidateReviewProfile(3, {
      schemaVersion: 3,
      fullName: "Ada Lovelace",
      currentEmployment: tenSaved,
      pastEmployment: [],
      schools: [],
      collectionEvidence: {
        currentEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 5,
          receivedCount: 15,
        },
        pastEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
        schools: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
      },
    });
    expect(profile?.collectionEvidence.currentEmployment).toEqual({
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 5,
      receivedCount: 15,
    });
  });

  it("decodes v4 with the wider 20-entry limit and employmentTruncated evidence", () => {
    const twentySaved = Array.from({ length: 20 }, (_, index) => ({
      employerName: `Company ${String(index)}`,
      title: "Engineer",
    }));
    const profile = decodeCandidateReviewProfile(4, {
      schemaVersion: 4,
      fullName: "Grace Hopper",
      currentEmployment: [],
      pastEmployment: twentySaved,
      schools: [],
      collectionEvidence: {
        currentEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
        employmentTruncated: true,
        pastEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 5,
          receivedCount: 25,
        },
        schools: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
      },
    });
    expect(profile?.richerDetailsSaved).toBe(true);
    expect(profile?.collectionEvidence.pastEmployment).toEqual({
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 5,
      receivedCount: 25,
    });
  });

  it("decodes only a canonical employer domain and reads anything else as unknown", () => {
    const profile = decodeCandidateReviewProfile(4, {
      schemaVersion: 4,
      fullName: "Grace Hopper",
      currentEmployment: [
        { employerDomain: "ramp.com", employerName: "Ramp" },
        { employerName: "No Website" },
        { employerDomain: null, employerName: "Null Website" },
      ],
      pastEmployment: [
        { employerDomain: "www.ramp.com", employerName: "Prefixed" },
        { employerDomain: "Ramp.com", employerName: "Uppercase" },
        { employerDomain: "http://ramp.com", employerName: "Scheme" },
        { employerDomain: "localhost", employerName: "Local" },
        { employerDomain: 42, employerName: "Number" },
        { employerDomain: "bit.ly", employerName: "Shortener" },
        { employerDomain: "careers.linkedin.com", employerName: "Job Board" },
        { employerDomain: "linkedin.com", employerName: "LinkedIn" },
      ],
      schools: [],
    });
    expect(
      profile?.currentEmployment.map((position) => position.employerDomain),
    ).toEqual(["ramp.com", null, null]);
    expect(
      profile?.pastEmployment.map((position) => position.employerDomain),
    ).toEqual([null, null, null, null, null, null, null, "linkedin.com"]);
  });
});
