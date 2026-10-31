import { describe, expect, it } from "vitest";

import { sourcingJudgeProfileProjectionVersion } from "@provena/contracts";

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

// Training rows are reproducible only while the judge's input is. This pins
// the exact bytes `toModelPreviewSample` produces for a fixture exercising
// every projected key and every dropping rule. If it fails, the projection
// changed: bump `sourcingJudgeProfileProjectionVersion` and replace the
// literal below in the same change. Do not edit the literal alone.
describe("toModelPreviewSample byte stability", () => {
  const stabilityFixture = {
    currentCompanyName: "Example Co",
    currentEmployment: [
      {
        companyId: 42,
        employerName: "Example Co",
        endDate: null,
        startDate: { precision: "day", value: "2024-02-29" },
        title: "Staff Engineer",
        unprojected: "dropped",
      },
      {
        companyId: -1,
        employerName: "x".repeat(301),
        endDate: { precision: "month", value: "2025-13" },
        startDate: { precision: "month", value: "2023-07" },
        title: null,
      },
    ],
    currentTitle: "Staff Engineer",
    fullName: "Person Name",
    headline: "Distributed systems engineer",
    location: "Toronto, Canada",
    pastEmployment: Array.from({ length: 11 }, (_, index) => ({
      companyId: index + 1,
      employerName: `Prior Co ${String(index)}`,
      endDate: { precision: "year", value: "2022" },
      startDate: { precision: "year", value: "2020" },
      title: "Engineer",
    })),
    schools: [
      {
        endDate: { precision: "year", value: "2020" },
        name: "Example University",
        startDate: null,
      },
      { endDate: null, school: "Legacy School", startDate: null },
      { name: "y".repeat(301) },
    ],
  };

  it("matches the pinned bytes for projection version 1", () => {
    expect(JSON.stringify(toModelPreviewSample(stabilityFixture))).toBe(
      '{"currentCompanyName":"Example Co","currentEmployment":[{"companyId":42,"employerName":"Example Co","endDate":null,"startDate":{"precision":"day","value":"2024-02-29"},"title":"Staff Engineer"},{"companyId":null,"employerName":null,"endDate":null,"startDate":{"precision":"month","value":"2023-07"},"title":null}],"currentTitle":"Staff Engineer","headline":"Distributed systems engineer","location":"Toronto, Canada","pastEmployment":[{"companyId":1,"employerName":"Prior Co 0","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":2,"employerName":"Prior Co 1","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":3,"employerName":"Prior Co 2","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":4,"employerName":"Prior Co 3","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":5,"employerName":"Prior Co 4","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":6,"employerName":"Prior Co 5","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":7,"employerName":"Prior Co 6","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":8,"employerName":"Prior Co 7","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":9,"employerName":"Prior Co 8","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"},{"companyId":10,"employerName":"Prior Co 9","endDate":{"precision":"year","value":"2022"},"startDate":{"precision":"year","value":"2020"},"title":"Engineer"}],"schools":[{"endDate":{"precision":"year","value":"2020"},"name":"Example University","startDate":null},{"endDate":null,"name":"Legacy School","startDate":null}]}',
    );
  });

  // Changes together with the pinned literal above; see the comment there.
  it("names the projection version the pinned bytes belong to", () => {
    expect(sourcingJudgeProfileProjectionVersion).toBe(1);
  });
});

// PRO-485: a v5 (Exa) snapshot carries string company ids, school years and
// no headline. The judge's input must not change with the provider, so a v5
// snapshot and a v4 one with the same fields project to the same bytes, and
// the projection version stays 1.
describe("toModelPreviewSample for a v5 snapshot", () => {
  const v4Fixture = {
    collectionEvidence: {
      currentEmployment: { receivedCount: 1 },
      employmentTruncated: false,
      pastEmployment: { receivedCount: 1 },
      schools: { receivedCount: 1 },
    },
    currentCompanyName: "Example Co",
    currentEmployment: [
      {
        companyId: null,
        employerName: "Example Co",
        endDate: null,
        startDate: { precision: "month", value: "2024-02" },
        title: "Staff Engineer",
      },
    ],
    currentTitle: "Staff Engineer",
    headline: null,
    linkedinUrl: "https://www.linkedin.com/in/person",
    location: "Toronto, Canada",
    pastEmployment: [
      {
        companyId: null,
        employerName: "Prior Co",
        endDate: { precision: "month", value: "2024-01" },
        startDate: { precision: "month", value: "2020-06" },
        title: "Engineer",
      },
    ],
    schemaVersion: 4,
    schools: [
      {
        degree: "BSc",
        endDate: { precision: "year", value: "2020" },
        name: "Example University",
        startDate: { precision: "year", value: "2016" },
      },
    ],
  };

  const v5Fixture = {
    currentCompanyName: "Example Co",
    currentEmployment: [
      {
        employerName: "Example Co",
        endDate: null,
        location: "Toronto, Canada",
        providerCompanyId: "synthetic-company-42",
        startDate: { precision: "month", value: "2024-02" },
        title: "Staff Engineer",
      },
    ],
    currentTitle: "Staff Engineer",
    exaPersonId: "synthetic-person-1",
    firstName: "Person",
    fullName: "Person Name",
    linkedinUrl: "https://www.linkedin.com/in/person",
    location: "Toronto, Canada",
    observedAt: "2026-03-14T00:00:00.000Z",
    pastEmployment: [
      {
        employerName: "Prior Co",
        endDate: { precision: "month", value: "2024-01" },
        location: null,
        providerCompanyId: "synthetic-company-41",
        startDate: { precision: "month", value: "2020-06" },
        title: "Engineer",
      },
    ],
    schemaVersion: 5,
    schools: [
      {
        degree: "BSc",
        endYear: 2020,
        name: "Example University",
        startYear: 2016,
      },
    ],
  };

  it("projects to the same bytes as a v4 snapshot with the same fields", () => {
    expect(JSON.stringify(toModelPreviewSample(v5Fixture))).toBe(
      JSON.stringify(toModelPreviewSample(v4Fixture)),
    );
  });

  it("matches the pinned bytes, which carry no provider company id", () => {
    expect(JSON.stringify(toModelPreviewSample(v5Fixture))).toBe(
      '{"currentCompanyName":"Example Co","currentEmployment":[{"companyId":null,"employerName":"Example Co","endDate":null,"startDate":{"precision":"month","value":"2024-02"},"title":"Staff Engineer"}],"currentTitle":"Staff Engineer","headline":null,"location":"Toronto, Canada","pastEmployment":[{"companyId":null,"employerName":"Prior Co","endDate":{"precision":"month","value":"2024-01"},"startDate":{"precision":"month","value":"2020-06"},"title":"Engineer"}],"schools":[{"endDate":{"precision":"year","value":"2020"},"name":"Example University","startDate":{"precision":"year","value":"2016"}}]}',
    );
  });

  it("keeps the projection version at 1", () => {
    expect(sourcingJudgeProfileProjectionVersion).toBe(1);
  });

  it("sends the model neither the provider's ids nor the person's own", () => {
    const serialized = JSON.stringify(toModelPreviewSample(v5Fixture));
    expect(serialized).not.toContain("synthetic-company");
    expect(serialized).not.toContain("synthetic-person");
    expect(serialized).not.toContain("Person Name");
    expect(serialized).not.toContain("linkedin");
  });
});
