import { describe, expect, it } from "vitest";

import {
  roleBrainSections,
  sourcingBriefAnswerModes,
  sourcingBriefInPlayItems,
  sourcingBriefItemKeys,
  sourcingBriefMaximumAskedQuestions,
  sourcingBriefOpenItems,
  sourcingBriefProgress,
  sourcingBriefQuestionsLeft,
  sourcingBriefReadiness,
  sourcingBriefReadinessBlockers,
  sourcingBriefRecommendationSources,
  sourcingBriefRoleBrainSectionsByItem,
  sourcingBriefSkipReasons,
  sourcingBriefV1ItemKeys,
  type RoleBrainApprovalState,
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
  extra: Partial<
    Pick<SourcingBriefRuleInput, "askedQuestionCount" | "pendingQuestion">
  > = {},
): SourcingBriefRuleInput {
  const item = (key: SourcingBriefItemKey) => {
    const spec = overrides[key] ?? { status: "open" as const };
    return {
      source: spec.source ?? (spec.status === "open" ? null : "member"),
      status: spec.status,
    };
  };
  return {
    askedQuestionCount: extra.askedQuestionCount ?? 0,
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
    pendingQuestion: extra.pendingQuestion ?? null,
  };
}

const everyItem = (status: SourcingBriefItemStatus) =>
  Object.fromEntries(sourcingBriefItemKeys.map((key) => [key, { status }]));

const waitingItem = { itemKey: "location", kind: "item" };
const waitingCard = { kind: "card", questions: [{ itemKey: "location" }] };

describe("sourcing brief readiness", () => {
  it("is ready when every item is open, the Role Brain is approved and no card waits", () => {
    expect(sourcingBriefReadiness(brief(), "approved")).toEqual({
      blockers: [],
      openItems: [
        "target_companies",
        "company_type",
        "excluded_companies",
        "location",
        "seniority",
        "compensation",
        "must_haves",
      ],
      ready: true,
    });
  });

  it("is ready when every item is skipped or answered", () => {
    expect(
      sourcingBriefReadiness(brief(everyItem("skipped")), "approved"),
    ).toEqual({ blockers: [], openItems: [], ready: true });
    expect(
      sourcingBriefReadiness(brief(everyItem("answered")), "approved").ready,
    ).toBe(true);
  });

  it("names each Role Brain state that is not approved as a blocker", () => {
    const blocked = {
      absent: "role_brain_not_extracted",
      changed_since_approval: "role_brain_changed_since_approval",
      not_approved: "role_brain_not_approved",
    } as const satisfies Record<
      Exclude<RoleBrainApprovalState, "approved">,
      string
    >;
    for (const [state, blocker] of Object.entries(blocked)) {
      const readiness = sourcingBriefReadiness(
        brief(everyItem("answered")),
        state as RoleBrainApprovalState,
      );
      expect(readiness.blockers).toEqual([blocker]);
      expect(readiness.ready).toBe(false);
    }
  });

  it("is not ready while a card or an item question waits, in either stored form", () => {
    for (const pendingQuestion of [waitingItem, waitingCard]) {
      expect(
        sourcingBriefReadiness(
          brief({}, null, { pendingQuestion }),
          "approved",
        ),
      ).toMatchObject({ blockers: ["question_waiting"], ready: false });
    }
  });

  it("waits only while an item the question asks about is still open", () => {
    const waits = (
      overrides: Parameters<typeof brief>[0],
      pendingQuestion: unknown,
    ) =>
      sourcingBriefReadiness(
        brief(overrides, null, { pendingQuestion }),
        "approved",
      );
    for (const pendingQuestion of [waitingItem, waitingCard]) {
      for (const status of ["skipped", "answered"] as const) {
        expect(waits({ location: { status } }, pendingQuestion)).toMatchObject({
          blockers: [],
          ready: true,
        });
      }
      expect(
        waits({ location: { status: "open" } }, pendingQuestion),
      ).toMatchObject({
        blockers: ["question_waiting"],
        ready: false,
      });
    }
    const twoItems = {
      kind: "card",
      questions: [{ itemKey: "location" }, { itemKey: "seniority" }],
    };
    expect(
      waits({ location: { status: "skipped" } }, twoItems).blockers,
    ).toEqual(["question_waiting"]);
    expect(
      waits(
        { location: { status: "skipped" }, seniority: { status: "answered" } },
        twoItems,
      ).blockers,
    ).toEqual([]);
  });

  it("reports the Role Brain blocker before the waiting question", () => {
    expect(
      sourcingBriefReadiness(
        brief({}, null, { pendingQuestion: waitingCard }),
        "not_approved",
      ).blockers,
    ).toEqual(["role_brain_not_approved", "question_waiting"]);
  });

  it("lists every blocker the readiness can carry", () => {
    expect(sourcingBriefReadinessBlockers).toEqual([
      "role_brain_not_extracted",
      "role_brain_not_approved",
      "role_brain_changed_since_approval",
      "question_waiting",
    ]);
  });

  it("brings education into play only when it is required or already resolved", () => {
    expect(sourcingBriefOpenItems(brief())).not.toContain("education");
    for (const because of [
      { kind: "role_brain", ordinal: 3, roleBrainVersionId: "v" },
      { kind: "member" },
    ]) {
      expect(sourcingBriefOpenItems(brief({}, because))).toContain("education");
      expect(sourcingBriefReadiness(brief({}, because), "approved").ready).toBe(
        true,
      );
    }
    expect(
      sourcingBriefOpenItems(brief({ education: { status: "skipped" } })),
    ).not.toContain("education");
  });
});

describe("items in play", () => {
  it("leaves education out until it is required or resolved, and keeps every other item", () => {
    const withoutEducation = sourcingBriefItemKeys.filter(
      (key) => key !== "education",
    );
    expect(sourcingBriefInPlayItems(brief())).toEqual(withoutEducation);
    expect(
      sourcingBriefInPlayItems(brief({ education: { status: "skipped" } })),
    ).toEqual(sourcingBriefItemKeys);
    expect(sourcingBriefInPlayItems(brief({}, { kind: "member" }))).toEqual(
      sourcingBriefItemKeys,
    );
  });
});

describe("open items and progress", () => {
  it("lists open items in the order asked", () => {
    expect(
      sourcingBriefOpenItems(
        brief({ location: { status: "answered" } }, { kind: "member" }),
      ),
    ).toEqual([
      "target_companies",
      "company_type",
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

  it("does not count what a Brain already answered as a question", () => {
    expect(
      sourcingBriefProgress(
        brief({
          location: { source: "role_brain", status: "answered" },
          seniority: { source: "company_brain", status: "answered" },
        }),
      ),
    ).toEqual({ aboutTotal: 5, questionNumber: 1 });
  });

  it("caps the total at the questions a brief may ask", () => {
    expect(sourcingBriefProgress(brief({}, { kind: "member" }))).toEqual({
      aboutTotal: 6,
      questionNumber: 1,
    });
    expect(
      sourcingBriefProgress(brief(everyItem("answered"), { kind: "member" })),
    ).toEqual({ aboutTotal: 6, questionNumber: 6 });
  });

  it("has nothing to ask when a Brain answered every item", () => {
    expect(
      sourcingBriefProgress(
        brief(
          Object.fromEntries(
            sourcingBriefItemKeys.map((key) => [
              key,
              { source: "role_brain", status: "answered" },
            ]),
          ),
        ),
      ),
    ).toEqual({ aboutTotal: 0, questionNumber: 0 });
  });
});

describe("questions left", () => {
  it("counts down from the cap and stops at zero", () => {
    expect(sourcingBriefMaximumAskedQuestions).toBe(6);
    for (const [asked, left] of [
      [0, 6],
      [4, 2],
      [6, 0],
      [9, 0],
    ] as const) {
      expect(
        sourcingBriefQuestionsLeft(
          brief({}, null, { askedQuestionCount: asked }),
        ),
      ).toBe(left);
    }
  });
});

describe("Role Brain sections by item", () => {
  it("names at least one real section for every item", () => {
    expect(
      Object.keys(sourcingBriefRoleBrainSectionsByItem).toSorted(),
    ).toEqual([...sourcingBriefItemKeys].toSorted());
    for (const key of sourcingBriefItemKeys) {
      const sections: readonly string[] =
        sourcingBriefRoleBrainSectionsByItem[key];
      expect(sections.length).toBeGreaterThan(0);
      for (const section of sections) {
        expect(roleBrainSections as readonly string[]).toContain(section);
      }
    }
  });

  it("reads each item from the sections that can support it", () => {
    expect(sourcingBriefRoleBrainSectionsByItem).toEqual({
      compensation: ["salary_band"],
      company_type: ["target_company", "target_background"],
      education: ["must_have", "nice_to_have", "target_background"],
      excluded_companies: ["anti_pattern"],
      location: ["location_rule"],
      must_haves: ["must_have", "anti_pattern"],
      seniority: ["seniority", "must_have", "target_background"],
      target_companies: ["target_company", "target_background"],
    });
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
