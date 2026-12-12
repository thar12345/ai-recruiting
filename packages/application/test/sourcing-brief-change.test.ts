import { describe, expect, it } from "vitest";

import {
  emptySourcingBrief,
  sourcingBriefChangeSchema,
  sourcingBriefV2Schema,
  type SourcingBriefSeniorityAnswer,
  type SourcingBrief,
} from "@provena/contracts";

import {
  sourcingBriefChanges,
  sourcingBriefSeniorityDirection,
} from "../src/index.js";

const versions = { fromVersion: 3, toVersion: 4 };

const seniority = (
  overrides: Partial<SourcingBriefSeniorityAnswer> = {},
): SourcingBriefSeniorityAnswer => ({
  any: false,
  leadsTeam: null,
  levels: [],
  maxYears: null,
  minYears: null,
  ...overrides,
});

function withItems(items: Partial<SourcingBrief["items"]>): SourcingBrief {
  const empty = emptySourcingBrief(null);
  return sourcingBriefV2Schema.parse({
    ...empty,
    items: { ...empty.items, ...items },
  });
}

const answeredSeniority = (answer: SourcingBriefSeniorityAnswer) => ({
  answer,
  citations: [],
  skipReason: null,
  source: "member" as const,
  status: "answered" as const,
});

describe("sourcingBriefSeniorityDirection", () => {
  it("reads lower and higher from the order of the levels", () => {
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ levels: ["senior", "lead"] }),
        seniority({ levels: ["mid", "senior"] }),
      ),
    ).toBe("lower");
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ levels: ["mid"] }),
        seniority({ levels: ["senior", "lead"] }),
      ),
    ).toBe("higher");
  });

  it("falls back to the most years, then the fewest, when the levels did not move", () => {
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ levels: ["senior"], maxYears: 15, minYears: 8 }),
        seniority({ levels: ["senior"], maxYears: 10, minYears: 8 }),
      ),
    ).toBe("lower");
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ maxYears: 10, minYears: 5 }),
        seniority({ maxYears: 10, minYears: 8 }),
      ),
    ).toBe("higher");
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ maxYears: 10, minYears: null }),
        seniority({ maxYears: null, minYears: 3 }),
      ),
    ).toBeNull();
  });

  it("says nothing for an answer that did not move or that is any", () => {
    const same = seniority({ levels: ["senior"], maxYears: 10 });
    expect(sourcingBriefSeniorityDirection(same, same)).toBeNull();
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ any: true }),
        seniority({ levels: ["junior"] }),
      ),
    ).toBeNull();
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ levels: ["junior"] }),
        seniority({ any: true }),
      ),
    ).toBeNull();
  });

  it("lets the levels outrank the years", () => {
    expect(
      sourcingBriefSeniorityDirection(
        seniority({ levels: ["senior"], maxYears: 8 }),
        seniority({ levels: ["mid"], maxYears: 15 }),
      ),
    ).toBe("lower");
  });
});

describe("sourcingBriefChanges", () => {
  it("is null for a first answer, an unchanged brief and an item nobody had answered", () => {
    const empty = emptySourcingBrief(null);
    const answered = withItems({
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    expect(sourcingBriefChanges(empty, answered, versions)).toBeNull();
    expect(sourcingBriefChanges(answered, answered, versions)).toBeNull();
    expect(
      sourcingBriefChanges(
        withItems({
          seniority: {
            answer: null,
            citations: [],
            skipReason: "no_preference",
            source: "member",
            status: "skipped",
          },
        }),
        answered,
        versions,
      ),
    ).toBeNull();
  });

  it("reports an answered seniority that moved lower with before, after and the direction", () => {
    const before = withItems({
      seniority: answeredSeniority(
        seniority({ levels: ["senior", "lead"], maxYears: 15, minYears: 8 }),
      ),
    });
    const after = withItems({
      seniority: answeredSeniority(
        seniority({ levels: ["mid", "senior"], maxYears: 10, minYears: 5 }),
      ),
    });

    const change = sourcingBriefChanges(before, after, versions);

    expect(change).toEqual({
      fromVersion: 3,
      items: [
        {
          after: after.items.seniority,
          before: before.items.seniority,
          direction: "lower",
          item: "seniority",
        },
      ],
      toVersion: 4,
    });
    expect(sourcingBriefChangeSchema.safeParse(change).success).toBe(true);
  });

  it("reports an answered item that was reset or skipped as changed", () => {
    const before = withItems({
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    const reset = sourcingBriefChanges(before, withItems({}), versions);
    expect(reset?.items.map((item) => item.item)).toEqual(["seniority"]);
    expect(reset?.items[0]?.direction).toBeNull();
  });

  it("compares answers whatever order their keys arrived in", () => {
    const before = withItems({
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    // jsonb returns an object's keys in its own order, not the writer's.
    const shuffled = {
      ...before,
      items: {
        ...before.items,
        seniority: {
          citations: [],
          skipReason: null,
          status: "answered" as const,
          source: "member" as const,
          answer: {
            minYears: null,
            maxYears: null,
            levels: ["senior" as const],
            leadsTeam: null,
            any: false,
          },
        },
      },
    };
    expect(sourcingBriefChanges(before, shuffled, versions)).toBeNull();
  });

  it("lists several changed items in the order the brief asks about them", () => {
    const before = withItems({
      location: {
        answer: {
          any: true,
          countryCodes: [],
          places: [],
          relocationOk: null,
          workMode: "any",
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      seniority: answeredSeniority(seniority({ levels: ["junior"] })),
    });
    const after = withItems({
      location: {
        answer: {
          any: false,
          countryCodes: ["US"],
          places: [],
          relocationOk: null,
          workMode: "remote",
        },
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      },
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    const change = sourcingBriefChanges(before, after, versions);
    expect(change?.items.map((item) => [item.item, item.direction])).toEqual([
      ["location", null],
      ["seniority", "higher"],
    ]);
  });

  it("reports an answered company_type that moved, between target_companies and excluded_companies", () => {
    const companyType = (industry: string) => ({
      answer: {
        any: false,
        description: null,
        fundingStages: [],
        highGrowth: null,
        industries: [industry],
        minTotalRaisedUsd: null,
      },
      citations: [],
      skipReason: null,
      source: "member" as const,
      status: "answered" as const,
    });
    const before = withItems({
      company_type: companyType("Fintech"),
      seniority: answeredSeniority(seniority({ levels: ["junior"] })),
    });
    const after = withItems({
      company_type: companyType("Insurtech"),
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    const change = sourcingBriefChanges(before, after, versions);
    expect(change?.items.map((item) => item.item)).toEqual([
      "company_type",
      "seniority",
    ]);
    expect(sourcingBriefChangeSchema.safeParse(change).success).toBe(true);
  });

  it("is null when the versions do not move forward", () => {
    const before = withItems({
      seniority: answeredSeniority(seniority({ levels: ["senior"] })),
    });
    const after = withItems({
      seniority: answeredSeniority(seniority({ levels: ["mid"] })),
    });
    expect(
      sourcingBriefChanges(before, after, { fromVersion: 0, toVersion: 1 }),
    ).toBeNull();
    expect(
      sourcingBriefChanges(before, after, { fromVersion: 4, toVersion: 4 }),
    ).toBeNull();
  });
});
