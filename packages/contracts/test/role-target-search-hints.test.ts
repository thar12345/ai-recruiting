import { describe, expect, it } from "vitest";

import {
  roleTargetSearchHintsSchema,
  roleTargetSearchHintsSchemaVersion,
} from "../src/index.ts";

const valid = {
  earlyJoinRule: { beforeStage: "series_c", headcountUnder: 50 },
  feeders: [
    {
      companyName: "Feeder One",
      earlyJoin: { basis: "round", before: "2023-03-01", status: "known" },
      marketCompanyId: "5e0f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
      peopleCount: 12,
      providerCompanyId: "4419",
      shareBp: 2000,
    },
    {
      companyName: "Feeder Two",
      earlyJoin: { status: "unknown" },
      marketCompanyId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
      peopleCount: 3,
      providerCompanyId: null,
      shareBp: 500,
    },
  ],
  schemaVersion: 1,
  studyId: "2b7d9e10-3f4a-4b5c-8d6e-7f8a9b0c1d2e",
  studyQuality: "usable",
  titleVariants: [
    {
      normalizedTitle: "account executive",
      peopleCount: 20,
      title: "Account Executive",
    },
    { normalizedTitle: null, peopleCount: 5, title: "Sales Lead" },
  ],
  usualTimeInRole: { medianMonths: 30, sampleSize: 24 },
};

describe("role target search hints", () => {
  it("accepts a full value, an empty one and a thin one", () => {
    expect(roleTargetSearchHintsSchemaVersion).toBe(1);
    expect(roleTargetSearchHintsSchema.safeParse(valid).success).toBe(true);
    expect(
      roleTargetSearchHintsSchema.safeParse({
        ...valid,
        feeders: [],
        studyId: null,
        studyQuality: null,
        titleVariants: [],
        usualTimeInRole: null,
      }).success,
    ).toBe(true);
    expect(
      roleTargetSearchHintsSchema.safeParse({ ...valid, studyQuality: "thin" })
        .success,
    ).toBe(true);
  });

  it("refuses an extra key at every level", () => {
    const refused = [
      { ...valid, extra: 1 },
      { ...valid, earlyJoinRule: { ...valid.earlyJoinRule, extra: 1 } },
      { ...valid, feeders: [{ ...valid.feeders[0], extra: 1 }] },
      {
        ...valid,
        feeders: [
          {
            ...valid.feeders[0],
            earlyJoin: { ...valid.feeders[0]!.earlyJoin, extra: 1 },
          },
        ],
      },
      {
        ...valid,
        feeders: [
          {
            ...valid.feeders[1],
            earlyJoin: { status: "unknown", before: "2023-01-01" },
          },
        ],
      },
      { ...valid, titleVariants: [{ ...valid.titleVariants[0], extra: 1 }] },
      { ...valid, usualTimeInRole: { ...valid.usualTimeInRole, extra: 1 } },
    ];
    for (const value of refused) {
      expect(roleTargetSearchHintsSchema.safeParse(value).success).toBe(false);
    }
  });

  it("holds its bounds", () => {
    const parse = (value: unknown) =>
      roleTargetSearchHintsSchema.safeParse(value).success;
    expect(parse({ ...valid, schemaVersion: 2 })).toBe(false);
    expect(
      parse({
        ...valid,
        titleVariants: Array.from({ length: 21 }, (_, index) => ({
          normalizedTitle: null,
          peopleCount: 1,
          title: `T${index}`,
        })),
      }),
    ).toBe(false);
    expect(
      parse({
        ...valid,
        feeders: Array.from({ length: 26 }, () => valid.feeders[0]),
      }),
    ).toBe(false);
    expect(
      parse({ ...valid, feeders: [{ ...valid.feeders[0], peopleCount: 0 }] }),
    ).toBe(false);
    expect(
      parse({ ...valid, feeders: [{ ...valid.feeders[0], shareBp: 10_001 }] }),
    ).toBe(false);
    expect(
      parse({
        ...valid,
        feeders: [{ ...valid.feeders[0], providerCompanyId: "0123" }],
      }),
    ).toBe(false);
    expect(
      parse({
        ...valid,
        feeders: [
          {
            ...valid.feeders[0],
            earlyJoin: { basis: "round", before: "March", status: "known" },
          },
        ],
      }),
    ).toBe(false);
    expect(
      parse({
        ...valid,
        earlyJoinRule: { beforeStage: "ipo", headcountUnder: 50 },
      }),
    ).toBe(false);
    expect(
      parse({
        ...valid,
        titleVariants: [{ normalizedTitle: null, peopleCount: 1, title: " " }],
      }),
    ).toBe(false);
    expect(
      parse({ ...valid, usualTimeInRole: { medianMonths: 30, sampleSize: 0 } }),
    ).toBe(false);
    expect(parse({ ...valid, studyQuality: "none" })).toBe(false);
  });
});
