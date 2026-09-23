import { describe, expect, it } from "vitest";

import { toModelPreviewSample } from "../src/sourcing-profile-projection.ts";

const structuralProfile = {
  currentCompanyName: "Example Co",
  currentEmployment: [
    {
      companyId: 42,
      employerName: "Example Co",
      endDate: null,
      startDate: { precision: "month", value: "2024-02" },
      title: "Staff Engineer",
    },
  ],
  currentTitle: "Staff Engineer",
  headline: "Distributed systems engineer",
  location: "Toronto, Canada",
  pastEmployment: [
    {
      companyId: 41,
      employerName: "Prior Co",
      endDate: { precision: "year", value: "2024" },
      startDate: { precision: "year", value: "2020" },
      title: "Engineer",
    },
  ],
  schools: [
    {
      endDate: { precision: "year", value: "2020" },
      name: "Example University",
      startDate: { precision: "year", value: "2016" },
    },
  ],
};

describe("toModelPreviewSample", () => {
  it("keeps the established nested structural fields and partial dates", () => {
    expect(toModelPreviewSample(structuralProfile)).toEqual(structuralProfile);
  });

  it("gives v2 and richer v3 snapshots identical model input", () => {
    const v2 = { ...structuralProfile, schemaVersion: 2 };
    const v3 = {
      ...structuralProfile,
      collectionEvidence: {
        currentEmployment: { receivedCount: 1 },
        pastEmployment: { receivedCount: 1 },
        schools: { receivedCount: 1 },
      },
      currentEmployment: structuralProfile.currentEmployment.map((entry) => ({
        ...entry,
        arbitraryNestedValue: "do not send",
      })),
      schemaVersion: 3,
      schools: structuralProfile.schools.map((school) => ({
        ...school,
        degree: "Bachelor of Science",
        degreeTruncated: false,
        description: "Private-looking source text",
        descriptionTruncated: false,
        location: "Toronto, Canada",
        locationTruncated: false,
      })),
    };
    expect(toModelPreviewSample(v3)).toEqual(toModelPreviewSample(v2));
  });

  it("excludes identities, contacts and arbitrary nested values", () => {
    const projected = toModelPreviewSample({
      ...structuralProfile,
      fullName: "Person Name",
      linkedinUrl: "https://www.linkedin.com/in/person",
      photoUrl: "https://images.example.test/person.jpg",
      schools: [
        {
          ...structuralProfile.schools[0],
          contact: { email: "person@example.test" },
          description: "not model input",
        },
      ],
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain("Person Name");
    expect(serialized).not.toContain("linkedin");
    expect(serialized).not.toContain("example.test");
    expect(serialized).not.toContain("not model input");
  });
});
