import { describe, expect, it } from "vitest";

import {
  sourcingBriefAnswerModes,
  sourcingBriefItemKeys,
  sourcingBriefOpenItems,
  sourcingBriefProgress,
  sourcingBriefReadiness,
  sourcingBriefRecommendationSources,
  sourcingBriefSkipReasons,
  sourcingBriefSkipRefusal,
  sourcingBriefV1ItemKeys,
  type SourcingBriefItemKey,
  type SourcingBriefItemStatus,
  type SourcingBriefRuleInput,
  type SourcingBriefSource,
} from "../src/index.js";

type ItemSpec = Readonly<{
  source?: SourcingBriefSource | null;
  status: SourcingBriefItemStatus;
}>;

function brief(
  overrides: Partial<Record<SourcingBriefItemKey, ItemSpec>> = {},
  educationRequiredBecause: unknown = null,
): SourcingBriefRuleInput {
  const item = (key: SourcingBriefItemKey) => {
    const spec = overrides[key] ?? { status: "open" as const };
    return {
      source: spec.source ?? (spec.status === "open" ? null : "member"),
      status: spec.status,
    };
  };
  return {
    items: {
      company_type: item("company_type"),
      compensation: item("compensation"),
      education: {
        ...item("education"),
        requiredBecause: educationRequiredBecause,
      },
      excluded_companies: item("excluded_companies"),
      location: item("location"),
      must_haves: item("must_haves"),
      seniority: item("seniority"),
      target_companies: item("target_companies"),
    },
  };
}

const requiredAnswered = {
  excluded_companies: { status: "answered" },
  location: { status: "answered" },
  seniority: { status: "answered" },
  target_companies: { status: "answered" },
} as const;

describe("sourcing brief readiness", () => {
  it("is not ready while any required item is open, and names each one", () => {
    expect(sourcingBriefReadiness(brief())).toEqual({
      openRequiredItems: [
        "target_companies",
        "excluded_companies",
        "location",
        "seniority",
      ],
      ready: false,
    });
    for (const open of [
      "target_companies",
      "excluded_companies",
      "location",
      "seniority",
    ] as const) {
      const readiness = sourcingBriefReadiness(
        brief({ ...requiredAnswered, [open]: { status: "open" } }),
      );
      expect(readiness.ready).toBe(false);
      expect(readiness.openRequiredItems).toEqual([open]);
    }
  });

  it("is ready once every required item is answered, whatever the answer says", () => {
    expect(sourcingBriefReadiness(brief(requiredAnswered))).toEqual({
      openRequiredItems: [],
      ready: true,
    });
  });

  it("leaves compensation and must-haves optional", () => {
    const readiness = sourcingBriefReadiness(
      brief({
        ...requiredAnswered,
        compensation: { status: "open" },
        must_haves: { status: "skipped" },
      }),
    );
    expect(readiness.ready).toBe(true);
  });

  it("never treats a skip as the answer to a required item", () => {
    const readiness = sourcingBriefReadiness(
      brief({ ...requiredAnswered, location: { status: "skipped" } }),
    );
    expect(readiness).toEqual({
      openRequiredItems: ["location"],
      ready: false,
    });
  });

  it("requires education only when a Role Brain item or the Member says so", () => {
    const answered = { ...requiredAnswered };
    expect(sourcingBriefReadiness(brief(answered)).ready).toBe(true);
    for (const because of [
      { kind: "role_brain", ordinal: 3, roleBrainVersionId: "v" },
      { kind: "member" },
    ]) {
      expect(sourcingBriefReadiness(brief(answered, because))).toEqual({
        openRequiredItems: ["education"],
        ready: false,
      });
      expect(
        sourcingBriefReadiness(
          brief({ ...answered, education: { status: "answered" } }, because),
        ).ready,
      ).toBe(true);
    }
  });

  it("stops requiring education when the Member turns the requirement off", () => {
    expect(
      sourcingBriefReadiness(
        brief({ ...requiredAnswered, education: { status: "open" } }, null),
      ).ready,
    ).toBe(true);
  });
});

describe("skipping an item", () => {
  it("refuses a required item and allows an optional one", () => {
    const base = brief();
    for (const key of [
      "target_companies",
      "excluded_companies",
      "location",
      "seniority",
    ] as const) {
      expect(sourcingBriefSkipRefusal(base, key)).toBe(
        "required_item_cannot_be_skipped",
      );
    }
    for (const key of ["compensation", "must_haves", "education"] as const) {
      expect(sourcingBriefSkipRefusal(base, key)).toBeNull();
    }
  });

  it("refuses education once it is required and allows it again when the Member drops it", () => {
    expect(
      sourcingBriefSkipRefusal(brief({}, { kind: "member" }), "education"),
    ).toBe("required_item_cannot_be_skipped");
    expect(sourcingBriefSkipRefusal(brief({}, null), "education")).toBeNull();
  });
});

describe("open items and progress", () => {
  it("lists open required items first, then optional ones, in the order asked", () => {
    expect(
      sourcingBriefOpenItems(
        brief({ location: { status: "answered" } }, { kind: "member" }),
      ),
    ).toEqual([
      "target_companies",
      "excluded_companies",
      "seniority",
      "education",
      "compensation",
      "must_haves",
    ]);
  });

  it("numbers the next question out of everything the brief asks about", () => {
    expect(sourcingBriefProgress(brief())).toEqual({
      aboutTotal: 6,
      questionNumber: 1,
    });
    expect(
      sourcingBriefProgress(
        brief({
          location: { status: "answered" },
          target_companies: { status: "skipped" },
        }),
      ),
    ).toEqual({ aboutTotal: 6, questionNumber: 3 });
  });

  it("grows the total when education becomes required", () => {
    expect(sourcingBriefProgress(brief({}, { kind: "member" }))).toEqual({
      aboutTotal: 7,
      questionNumber: 1,
    });
  });

  it("does not count what a Brain already answered as a question", () => {
    expect(
      sourcingBriefProgress(
        brief({
          location: { source: "role_brain", status: "answered" },
          seniority: { source: "company_brain", status: "answered" },
        }),
      ),
    ).toEqual({ aboutTotal: 4, questionNumber: 1 });
  });

  it("never reports a question number above the total", () => {
    const every = Object.fromEntries(
      sourcingBriefItemKeys.map((key) => [key, { status: "answered" }]),
    );
    const progress = sourcingBriefProgress(brief(every, { kind: "member" }));
    expect(progress).toEqual({ aboutTotal: 7, questionNumber: 7 });
  });
});

describe("sourcing brief v2 vocabulary", () => {
  it("lists company_type after target_companies and keeps the v1 keys in their old order", () => {
    expect(sourcingBriefItemKeys).toEqual([
      "target_companies",
      "company_type",
      "excluded_companies",
      "location",
      "seniority",
      "education",
      "compensation",
      "must_haves",
    ]);
    expect(sourcingBriefV1ItemKeys).toEqual(
      sourcingBriefItemKeys.filter((key) => key !== "company_type"),
    );
  });

  it("names the skip reasons, recommendation sources and answer modes", () => {
    expect(sourcingBriefSkipReasons).toEqual(["no_preference", "unknown"]);
    expect(sourcingBriefRecommendationSources).toEqual([
      "role_brain",
      "company_brain",
      "job_description",
      "agent",
    ]);
    expect(sourcingBriefAnswerModes).toEqual([
      "any",
      "skip",
      "unknown",
      "companies",
      "recommended",
      "option",
    ]);
  });
});

describe("the company_type item", () => {
  it("is never required, so readiness does not name it", () => {
    expect(sourcingBriefReadiness(brief()).openRequiredItems).not.toContain(
      "company_type",
    );
    expect(
      sourcingBriefReadiness(
        brief({ ...requiredAnswered, company_type: { status: "open" } }),
      ).ready,
    ).toBe(true);
  });

  it("is not an open item and does not move the progress", () => {
    expect(sourcingBriefOpenItems(brief())).not.toContain("company_type");
    expect(sourcingBriefProgress(brief())).toEqual(
      sourcingBriefProgress(brief({ company_type: { status: "answered" } })),
    );
    expect(sourcingBriefProgress(brief())).toEqual({
      aboutTotal: 6,
      questionNumber: 1,
    });
  });

  it("may be skipped", () => {
    expect(sourcingBriefSkipRefusal(brief(), "company_type")).toBeNull();
  });
});
