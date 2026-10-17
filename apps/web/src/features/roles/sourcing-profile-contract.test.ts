// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  sourcingProfileResponseSchema,
  type SourcingProfileResponse,
} from "./sourcing-profile-contract";

const evidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 1,
};
const profile = {
  collectionEvidence: {
    currentEmployment: evidence,
    pastEmployment: evidence,
    schools: evidence,
  },
  currentCompanyName: "Ramp",
  currentEmployment: [
    {
      employerDomain: "ramp.com",
      employerName: "Ramp",
      endDate: null,
      startDate: { precision: "month" as const, value: "2025-10" },
      title: "Founding AE",
    },
  ],
  currentTitle: "Founding AE",
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: "New York",
  pastEmployment: [],
  photoUrl: "https://images.example.test/river.jpg",
  richerDetailsSaved: true,
  schools: [
    {
      degree: "BA",
      degreeTruncated: false,
      description: null,
      descriptionTruncated: false,
      endDate: { precision: "year" as const, value: "2021" },
      location: null,
      locationTruncated: null,
      name: "Baruch College",
      startDate: null,
    },
  ],
};
const loaded: SourcingProfileResponse = {
  profile,
  schemaVersion: 4,
  status: "loaded",
};

describe("sourcingProfileResponseSchema", () => {
  it("accepts a loaded profile and an unsupported one", () => {
    expect(sourcingProfileResponseSchema.parse(loaded)).toEqual(loaded);
    expect(
      sourcingProfileResponseSchema.parse({ status: "unsupported_profile" }),
    ).toEqual({ status: "unsupported_profile" });
  });

  it("accepts an employer with no known domain", () => {
    const position = { ...profile.currentEmployment[0], employerDomain: null };

    expect(
      sourcingProfileResponseSchema.safeParse({
        ...loaded,
        profile: { ...profile, currentEmployment: [position] },
      }).success,
    ).toBe(true);
  });

  it.each([
    ["a missing employer domain", undefined],
    ["an employer domain with www.", "www.ramp.com"],
    ["an employer domain in capitals", "Ramp.com"],
    ["an employer domain with a scheme", "https://ramp.com"],
    ["a single-label employer domain", "localhost"],
  ])("refuses %s", (_name, employerDomain) => {
    const position = { ...profile.currentEmployment[0], employerDomain };

    expect(
      sourcingProfileResponseSchema.safeParse({
        ...loaded,
        profile: { ...profile, currentEmployment: [position] },
      }).success,
    ).toBe(false);
  });

  it("accepts a profile with nothing optional saved", () => {
    const bare = {
      ...profile,
      currentCompanyName: null,
      currentEmployment: [],
      currentTitle: null,
      headline: null,
      linkedinUrl: null,
      location: null,
      photoUrl: null,
      schools: [],
    };

    expect(
      sourcingProfileResponseSchema.safeParse({ ...loaded, profile: bare })
        .success,
    ).toBe(true);
  });

  it.each([
    ["an unknown status", { status: "pending" }],
    ["a loaded answer with no profile", { schemaVersion: 4, status: "loaded" }],
    [
      "an unsupported answer with a profile",
      { profile, status: "unsupported_profile" },
    ],
    ["an unknown field", { ...loaded, extra: true }],
    [
      "an unknown profile field",
      { ...loaded, profile: { ...profile, email: "a@b.test" } },
    ],
    [
      "a photo that is not https",
      {
        ...loaded,
        profile: { ...profile, photoUrl: "http://images.example.test/a" },
      },
    ],
    [
      "a photo that is not a URL",
      { ...loaded, profile: { ...profile, photoUrl: "javascript:alert(1)" } },
    ],
    [
      "a LinkedIn link that is not https",
      { ...loaded, profile: { ...profile, linkedinUrl: "ftp://example.test" } },
    ],
    ["an empty name", { ...loaded, profile: { ...profile, fullName: "" } }],
    [
      "a name past the stored limit",
      { ...loaded, profile: { ...profile, fullName: "x".repeat(301) } },
    ],
    [
      "an unknown date precision",
      {
        ...loaded,
        profile: {
          ...profile,
          currentEmployment: [
            {
              ...profile.currentEmployment[0],
              startDate: { precision: "decade", value: "2020" },
            },
          ],
        },
      },
    ],
    [
      "more schools than are stored",
      {
        ...loaded,
        profile: {
          ...profile,
          schools: Array.from({ length: 50 }, () => profile.schools[0]),
        },
      },
    ],
    [
      "a negative count",
      {
        ...loaded,
        profile: {
          ...profile,
          collectionEvidence: {
            ...profile.collectionEvidence,
            schools: { ...evidence, receivedCount: -1 },
          },
        },
      },
    ],
    ["a schema version of zero", { ...loaded, schemaVersion: 0 }],
  ])("refuses %s", (_name, body) => {
    expect(sourcingProfileResponseSchema.safeParse(body).success).toBe(false);
  });
});
