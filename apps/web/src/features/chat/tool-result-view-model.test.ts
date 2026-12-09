import { describe, expect, it } from "vitest";

import {
  emptySourcingBrief,
  toolRefusalCodes,
  toolResultKinds,
  type SourcingCompensationPolicy,
} from "@provena/contracts";

import englishMessages from "../../../messages/en.json";

import {
  chatFixtureIds as ids,
  companyDetailBareFixture,
  companyDetailFixture,
  companyListEmptyFixture,
  companyListFixture,
  companyLookupEmptyFixture,
  companyLookupFixture,
  candidateDecisionProposalFixture,
  companyCreateProposalFixture,
  roleTranscriptRefineRequestFixture,
  roleTranscriptRequestFixture,
  sourcingRunVerdictsEmptyFixture,
  sourcingRunVerdictsFixture,
  conflictFixture,
  conversationFocusClearedFixture,
  conversationFocusCompanyFixture,
  conversationFocusFixture,
  conversationTitleFixture,
  conversationTitleKeptFixture,
  type DatalessState,
  memberIdentityFixture,
  memberIdentityUnnamedFixture,
  okCall,
  proposedCall,
  sourcingRunProposalFixture,
  candidateProfileBareFixture,
  candidateProfileFixture,
  companyBrainFixture,
  companyBrainResearchingFixture,
  roleBriefBareFixture,
  roleBriefFixture,
  roleChoiceCutFixture,
  roleChoiceEmptyFixture,
  roleChoiceFixture,
  roleDetailCompleteFixture,
  roleDetailIncompleteFixture,
  roleDraftFixture,
  roleDraftFocusKeptFixture,
  roleListCompanyFixture,
  roleListDashboardFixture,
  roleListEmptyFixture,
  sourcingBriefChangedFixture,
  sourcingBriefEmptyFixture,
  sourcingFeedbackApprovalsOnlyFixture,
  sourcingFeedbackEmptyFixture,
  sourcingFeedbackFixture,
  roleActivationMemberZoneProposalFixture,
  roleActivationProposalFixture,
  roleArchiveProposalFixture,
  sourcingFindMoreProposalFixture,
  sourcingSearchProposalFixture,
  sourcingSearchProposalLegacyFixture,
  sourcingBriefFixture,
  sourcingBriefReadyFixture,
  sourcingQuestionCardFixture,
  sourcingQuestionCardToolCallId,
  sourcingQuestionCompaniesFixture,
  sourcingQuestionLocationFixture,
  sourcingPackEmptyFixture,
  sourcingPackFixture,
  sourcingPackListEmptyFixture,
  sourcingPackListFixture,
  sourcingPackMatchesOnlyFixture,
  stateCall,
} from "./chat-fixtures";
import {
  candidateDecisionBatchResultOf,
  candidateDecisionOutcomesOf,
  companyCreationResultOf,
  companyHref,
  conflictMessageKey,
  parseToolCallPart,
  refusalMessageKey,
  roleHref,
  roleCandidatesHref,
  toToolCallView,
  toolResultViews,
} from "./tool-result-view-model";

const chat = englishMessages.Product.Chat;

function keyExists(key: string): boolean {
  let node: unknown = chat;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !(part in node)) {
      return false;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

describe("tool result view registry", () => {
  it("covers every result kind, with a loading shape for each", () => {
    expect(Object.keys(toolResultViews).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
    for (const kind of toolResultKinds) {
      expect(["card", "line", "list"]).toContain(toolResultViews[kind].shape);
    }
  });
});

describe("member identity", () => {
  it("keeps the display name and drops the ids", () => {
    const view = toToolCallView(
      okCall("member_identity", memberIdentityFixture),
    );

    expect(view).toEqual({
      kind: "member_identity",
      view: { model: { displayName: "Synthetic Owner" }, state: "ready" },
    });
    expect(JSON.stringify(view)).not.toContain(ids.member);
  });

  it("keeps a missing name as null", () => {
    expect(
      toToolCallView(okCall("member_identity", memberIdentityUnnamedFixture)),
    ).toMatchObject({ view: { model: { displayName: null } } });
  });
});

describe("conversation results", () => {
  it("keeps the focus names and drops the ids", () => {
    const view = toToolCallView(
      okCall("conversation_focus", conversationFocusFixture),
    );

    expect(view).toEqual({
      kind: "conversation_focus",
      view: {
        model: { company: "Northwind Synthetic", role: "Staff Engineer" },
        state: "ready",
      },
    });
    expect(JSON.stringify(view)).not.toContain(ids.companyA);
    expect(JSON.stringify(view)).not.toContain(ids.roleA1);
  });

  it("keeps a Company-only focus and a cleared focus as nulls", () => {
    expect(
      toToolCallView(
        okCall("conversation_focus", conversationFocusCompanyFixture),
      ),
    ).toMatchObject({
      view: { model: { company: "Northwind Synthetic", role: null } },
    });
    expect(
      toToolCallView(
        okCall("conversation_focus", conversationFocusClearedFixture),
      ),
    ).toMatchObject({ view: { model: { company: null, role: null } } });
  });

  it("keeps whether a rename applied and drops the title", () => {
    for (const [fixture, applied] of [
      [conversationTitleFixture, true],
      [conversationTitleKeptFixture, false],
    ] as const) {
      const view = toToolCallView(okCall("conversation_title", fixture));
      expect(view).toEqual({
        kind: "conversation_title",
        view: { model: { applied }, state: "ready" },
      });
      expect(JSON.stringify(view)).not.toContain(fixture.title);
    }
  });

  it("parses streamed focus and title results and refuses a stale shape", () => {
    const ok = (data: unknown) => ({ data, replayed: false, status: "ok" });
    expect(
      parseToolCallPart({
        kind: "conversation_focus",
        state: ok(conversationFocusFixture),
        toolCallId: "call",
      }),
    ).toMatchObject({ call: { kind: "conversation_focus" }, type: "tool" });
    expect(
      parseToolCallPart({
        kind: "conversation_title",
        state: ok(conversationTitleFixture),
        toolCallId: "call",
      }),
    ).toMatchObject({ call: { kind: "conversation_title" }, type: "tool" });
    expect(
      parseToolCallPart({
        kind: "conversation_title",
        state: ok({ title: "No flag" }),
        toolCallId: "call",
      }),
    ).toEqual({ type: "unsupported" });
  });
});

describe("company results", () => {
  it("maps a list to links and avatar props", () => {
    const view = toToolCallView(okCall("company_list", companyListFixture));

    expect(view).toMatchObject({
      kind: "company_list",
      view: {
        model: {
          companies: [
            {
              avatar: {
                companyId: ids.companyA,
                logoVersion: null,
                name: "Northwind Synthetic",
                primaryDomain: "northwind.example.test",
              },
              domain: "northwind.example.test",
              href: "/companies/northwind-synthetic",
              name: "Northwind Synthetic",
            },
            { avatar: { logoVersion: "3" }, domain: null },
          ],
        },
        state: "ready",
      },
    });
  });

  it("is empty when no Company matched", () => {
    expect(
      toToolCallView(okCall("company_list", companyListEmptyFixture)),
    ).toEqual({
      kind: "company_list",
      view: { messageKey: "toolResult.empty.companyList", state: "empty" },
    });
  });

  it("maps a detail with its Role counts and no domain", () => {
    expect(
      toToolCallView(okCall("company_detail", companyDetailFixture)),
    ).toMatchObject({
      view: {
        model: {
          href: "/companies/northwind-synthetic",
          roleCounts: { active: 2, archived: 1, draft: 1 },
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("company_detail", companyDetailBareFixture)),
    ).toMatchObject({
      view: {
        model: { domain: null, roleCounts: { active: 0 } },
        state: "ready",
      },
    });
  });

  it("encodes a slug as one path segment", () => {
    expect(companyHref("a b/c?d#e")).toBe("/companies/a%20b%2Fc%3Fd%23e");
    expect(roleHref("../x")).toBe("/roles/..%2Fx");
  });
});

describe("role results", () => {
  it("maps dashboard rows with health as booleans and numbers", () => {
    const view = toToolCallView(okCall("role_list", roleListDashboardFixture));

    expect(view).toMatchObject({
      kind: "role_list",
      view: {
        model: {
          company: null,
          counts: { active: 2, archived: 0, draft: 1 },
          filter: "active",
          rows: [
            {
              assignee: { name: "Synthetic Owner" },
              companyHref: "/companies/northwind-synthetic",
              companyName: "Northwind Synthetic",
              health: {
                approvedThisWeek: 1,
                behindTarget: true,
                pendingCount: 2,
                pendingSignal: "overdue",
                weeklyTarget: 5,
              },
              href: `/roles/${ids.roleA1}`,
              status: "active",
              title: "Staff Engineer",
            },
            {
              assignee: null,
              health: { behindTarget: false, pendingSignal: "none" },
              status: "paused",
            },
          ],
        },
        state: "ready",
      },
    });
  });

  it("maps Company rows without health or an assignee", () => {
    expect(
      toToolCallView(okCall("role_list", roleListCompanyFixture)),
    ).toMatchObject({
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          filter: "draft",
          rows: [{ assignee: null, health: null, status: "draft" }],
        },
        state: "ready",
      },
    });
  });

  it("keeps an assignee with no name as an assignee", () => {
    const withUnnamed = {
      ...roleListDashboardFixture,
      roles: [
        {
          ...roleListDashboardFixture.roles[0]!,
          assignee: { displayName: null, memberId: ids.member },
        },
      ],
    };

    expect(toToolCallView(okCall("role_list", withUnnamed))).toMatchObject({
      view: { model: { rows: [{ assignee: { name: null } }] } },
    });
  });

  it("is empty when the view has no Roles", () => {
    expect(toToolCallView(okCall("role_list", roleListEmptyFixture))).toEqual({
      kind: "role_list",
      view: { messageKey: "toolResult.empty.roleList", state: "empty" },
    });
  });

  it("maps the open Roles to pick from, with status and no links to other Companies", () => {
    const view = toToolCallView(okCall("role_choice", roleChoiceFixture));

    expect(view).toEqual({
      kind: "role_choice",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          openCount: 3,
          rows: [
            { roleId: ids.roleA1, status: "active", title: "Staff Engineer" },
            {
              roleId: ids.roleA2,
              status: "draft",
              title: "Product Designer",
            },
            { roleId: ids.roleA3, status: "paused", title: "Data Engineer" },
          ],
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("role_choice", roleChoiceCutFixture)),
    ).toMatchObject({ view: { model: { openCount: 60 } } });
  });

  it("is empty when the Company has no open Role", () => {
    expect(
      toToolCallView(okCall("role_choice", roleChoiceEmptyFixture)),
    ).toEqual({
      kind: "role_choice",
      view: { messageKey: "toolResult.empty.roleChoice", state: "empty" },
    });
    expect(keyExists("toolResult.empty.roleChoice.title")).toBe(true);
    expect(keyExists("toolResult.empty.roleChoice.description")).toBe(true);
  });

  it("maps a created draft to its link, its Company and where the focus went", () => {
    expect(toToolCallView(okCall("role_draft", roleDraftFixture))).toEqual({
      kind: "role_draft",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          focusMoved: true,
          href: `/roles/${ids.roleA4}`,
          jobDescriptionSource: "url",
          title: "Payments Engineer",
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("role_draft", roleDraftFocusKeptFixture)),
    ).toMatchObject({
      view: {
        model: { focusMoved: false, jobDescriptionSource: "pasted_text" },
      },
    });
  });

  it("maps a company lookup to rows with a place, and an empty one to the empty notice", () => {
    expect(
      toToolCallView(okCall("company_lookup_results", companyLookupFixture)),
    ).toEqual({
      kind: "company_lookup_results",
      view: {
        model: {
          droppedCount: 1,
          query: "corporate card and spend management companies",
          rows: [
            {
              description: "Builds payments tools for finance teams.",
              domain: "ramp-synthetic.test",
              foundedYear: 2018,
              headcount: 1_200,
              name: "Ramp",
              place: "Austin, United States",
              providerCompanyId: "ramp-com",
              roundName: "Series D",
            },
            {
              description: null,
              domain: null,
              foundedYear: null,
              headcount: null,
              name: "Brex",
              place: null,
              providerCompanyId: "brex-com",
              roundName: null,
            },
          ],
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(
        okCall("company_lookup_results", companyLookupEmptyFixture),
      ),
    ).toMatchObject({
      view: { messageKey: "toolResult.empty.companyLookup", state: "empty" },
    });
    expect(keyExists("toolResult.empty.companyLookup.title")).toBe(true);
    expect(keyExists("toolResult.empty.companyLookup.description")).toBe(true);
  });

  it("maps hidden verdict counts to rows, and a run with none to the empty notice", () => {
    expect(
      toToolCallView(
        okCall("sourcing_run_verdicts", sourcingRunVerdictsFixture),
      ),
    ).toMatchObject({
      kind: "sourcing_run_verdicts",
      view: {
        model: {
          countedPeople: 12,
          countsAreSample: false,
          hiddenCount: 12,
          protectedRequirementCount: 1,
          rows: [
            {
              id: "payments-infra",
              label: "Worked on payments infrastructure",
              met: 1,
              notEnoughEvidence: 2,
              notMet: 8,
              partly: 1,
            },
            { id: "led-team", notMet: 3, partly: 5 },
          ],
          runNumber: 3,
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(
        okCall("sourcing_run_verdicts", sourcingRunVerdictsEmptyFixture),
      ),
    ).toMatchObject({
      view: {
        messageKey: "toolResult.empty.sourcingRunVerdicts",
        state: "empty",
      },
    });
    expect(keyExists("toolResult.empty.sourcingRunVerdicts.title")).toBe(true);
    expect(keyExists("toolResult.empty.sourcingRunVerdicts.description")).toBe(
      true,
    );
  });

  it("maps a question to what its card asks and whether it can be skipped", () => {
    expect(
      toToolCallView(
        okCall("sourcing_question", sourcingQuestionLocationFixture),
      ),
    ).toEqual({
      kind: "sourcing_question",
      view: {
        model: {
          form: "item",
          itemKey: "location",
          progress: { aboutTotal: 6, questionNumber: 3 },
          required: true,
          roleId: ids.roleA1,
          skippable: false,
          suggestions: [
            { label: "United States", providerCompanyId: null },
            { label: "Remote", providerCompanyId: null },
          ],
          toolCallId: "00000000-0000-4000-8000-000000000e91",
          versionNumber: 2,
          whyAsking: "Where the person lives decides who can be found.",
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(
        okCall("sourcing_question", sourcingQuestionCompaniesFixture),
      ),
    ).toMatchObject({
      view: {
        model: {
          suggestions: [
            { label: "Ramp", providerCompanyId: "ramp-com" },
            { label: "Brex", providerCompanyId: "brex-com" },
          ],
        },
      },
    });
  });

  it("maps a card to its questions with their options, recommendations and where they came from", () => {
    const { view } = toToolCallView(
      okCall("sourcing_question", sourcingQuestionCardFixture),
    );
    if (
      view.state !== "ready" ||
      !("form" in view.model) ||
      view.model.form !== "card"
    ) {
      throw new Error("expected a ready card");
    }
    expect(view.model).toMatchObject({
      form: "card",
      roleId: ids.roleA1,
      toolCallId: sourcingQuestionCardToolCallId,
      versionNumber: 2,
    });
    const [companies, companyType, seniority] = view.model.questions;
    expect(companies).toEqual({
      itemKey: "target_companies",
      kind: "companies",
      options: [
        {
          answer: null,
          label: "Stripe",
          providerCompanyId: "stripe-com",
          recommended: true,
        },
        {
          answer: null,
          label: "Plaid",
          providerCompanyId: "plaid-com",
          recommended: true,
        },
        {
          answer: null,
          label: "Ramp",
          providerCompanyId: "ramp-com",
          recommended: true,
        },
        {
          answer: null,
          label: "Brex",
          providerCompanyId: "brex-com",
          recommended: false,
        },
        {
          answer: null,
          label: "Adyen",
          providerCompanyId: "adyen-com",
          recommended: false,
        },
      ],
      quantifier: "any",
      recommendedFrom: { section: "competitor", source: "company_brain" },
      required: false,
      text: "Which companies should I look at?",
    });
    expect(companyType).toMatchObject({
      itemKey: "company_type",
      kind: "choice",
      quantifier: null,
      recommendedFrom: { section: "target_background", source: "role_brain" },
    });
    expect(companyType?.options[0]).toMatchObject({
      answer: {
        fundingStages: ["series_b", "series_c"],
        industries: ["Fintech"],
      },
      label: "Fintech, Series B+",
      providerCompanyId: null,
      recommended: true,
    });
    expect(seniority?.recommendedFrom).toEqual({
      section: null,
      source: "job_description",
    });
  });

  it("maps a search brief to every item it asks about, in order, with what stops a search and how many gaps are left", () => {
    const modelOf = (data: Parameters<typeof okCall<"sourcing_brief">>[1]) => {
      const { view } = toToolCallView(okCall("sourcing_brief", data));
      if (view.state !== "ready" || !("brief" in view.model)) {
        throw new Error("expected a ready brief");
      }
      return view.model;
    };

    const empty = modelOf(sourcingBriefEmptyFixture);
    expect(empty.items).toEqual([
      { key: "target_companies" },
      { key: "company_type" },
      { key: "excluded_companies" },
      { key: "location" },
      { key: "seniority" },
      { key: "compensation" },
      { key: "must_haves" },
    ]);
    expect(empty).toMatchObject({
      blockers: ["role_brain_not_approved"],
      gaps: 7,
      ready: false,
      roleId: ids.roleA1,
      versionNumber: 0,
    });

    const ready = modelOf(sourcingBriefReadyFixture);
    expect(ready.items.map((item) => item.key)).toEqual([
      "target_companies",
      "company_type",
      "excluded_companies",
      "location",
      "seniority",
      "education",
      "compensation",
      "must_haves",
    ]);
    expect(ready).toMatchObject({ blockers: [], gaps: 0, ready: true });

    expect(modelOf(sourcingBriefFixture)).toMatchObject({
      blockers: ["question_waiting"],
      gaps: 3,
      progress: { aboutTotal: 6, questionNumber: 4 },
      ready: false,
      versionNumber: 3,
    });
  });

  it("reads a result stored before blockers existed as one with none, and still counts its gaps", () => {
    const { view } = toToolCallView(
      okCall("sourcing_brief", {
        ...sourcingBriefFixture,
        readiness: { openRequiredItems: ["seniority"], ready: false },
      }),
    );
    if (view.state !== "ready" || !("brief" in view.model)) {
      throw new Error("expected a ready brief");
    }
    expect(view.model).toMatchObject({ blockers: [], gaps: 3, ready: false });
  });

  it("shows education once it is answered even when it is not required, and leaves it out while it does not matter", () => {
    const withEducation = (education: object) => {
      const { view } = toToolCallView(
        okCall("sourcing_brief", {
          ...sourcingBriefReadyFixture,
          brief: {
            ...sourcingBriefReadyFixture.brief,
            items: { ...sourcingBriefReadyFixture.brief.items, education },
          },
        } as typeof sourcingBriefReadyFixture),
      );
      if (view.state !== "ready" || !("brief" in view.model)) {
        throw new Error("expected a ready brief");
      }
      return view.model.items.map((item) => item.key);
    };
    const { education } = sourcingBriefReadyFixture.brief.items;
    expect(withEducation({ ...education, requiredBecause: null })).toContain(
      "education",
    );
    expect(
      withEducation({
        answer: null,
        citations: [],
        requiredBecause: null,
        skipReason: null,
        source: null,
        status: "open",
      }),
    ).not.toContain("education");
  });

  it("maps a company type change to a row of the card", () => {
    const { brief } = sourcingBriefReadyFixture;
    const before = emptySourcingBrief(brief.roleBrainVersionId).items
      .company_type;
    const { view } = toToolCallView(
      okCall("sourcing_brief", {
        ...sourcingBriefReadyFixture,
        change: {
          fromVersion: 7,
          items: [
            {
              after: brief.items.company_type,
              before,
              direction: null,
              item: "company_type",
            },
          ],
          toVersion: 8,
        },
      }),
    );
    if (view.state !== "ready" || !("brief" in view.model)) {
      throw new Error("expected a ready brief");
    }
    expect(view.model.change?.items).toMatchObject([{ key: "company_type" }]);
  });

  it("maps setup to done and not done, and drops the contact details it never had", () => {
    expect(
      toToolCallView(okCall("role_detail", roleDetailCompleteFixture)),
    ).toEqual({
      kind: "role_detail",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          href: `/roles/${ids.roleA1}`,
          roleId: ids.roleA1,
          setup: [
            { done: true, item: "jobDescription" },
            { done: true, item: "slackChannel" },
            { done: true, item: "scheduling" },
            { done: true, item: "hiringManager" },
          ],
          status: "active",
          title: "Staff Engineer",
          weeklyTarget: 5,
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("role_detail", roleDetailIncompleteFixture)),
    ).toMatchObject({
      view: {
        model: {
          setup: [
            { done: false, item: "jobDescription" },
            { done: true, item: "slackChannel" },
            { done: false, item: "scheduling" },
            { done: false, item: "hiringManager" },
          ],
          weeklyTarget: 3,
        },
      },
    });
  });
});

describe("company brain", () => {
  it("keeps the states and counts, links the Company and drops the text the model reads", () => {
    const view = toToolCallView(okCall("company_brain", companyBrainFixture));

    expect(view).toEqual({
      kind: "company_brain",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          contentState: "partial",
          itemCount: 4,
          research: "idle",
          sectionCount: 3,
        },
        state: "ready",
      },
    });
    expect(JSON.stringify(view)).not.toContain("Builds payments tools.");
  });

  it("counts no section for a Company with no Brain", () => {
    expect(
      toToolCallView(okCall("company_brain", companyBrainResearchingFixture)),
    ).toMatchObject({
      view: {
        model: {
          contentState: "absent",
          itemCount: 0,
          research: "processing",
          sectionCount: 0,
        },
      },
    });
  });
});

describe("role brief", () => {
  it("keeps the states and counts and drops the text the model reads", () => {
    const view = toToolCallView(okCall("role_brief", roleBriefFixture));

    expect(view).toEqual({
      kind: "role_brief",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          companyBrain: { itemCount: 2 },
          href: `/roles/${ids.roleA1}`,
          jobDescription: { characterCount: 4200, sourceKind: "url" },
          roleBrain: { itemCount: 12, state: "changed_since_approval" },
          roleId: ids.roleA1,
          status: "active",
          title: "Staff Engineer",
        },
        state: "ready",
      },
    });
    expect(JSON.stringify(view)).not.toContain("Led a payments team.");
  });

  it("keeps a missing job description as null", () => {
    expect(
      toToolCallView(okCall("role_brief", roleBriefBareFixture)),
    ).toMatchObject({
      view: {
        model: {
          jobDescription: null,
          roleBrain: { itemCount: 0, state: "absent" },
        },
      },
    });
  });
});

describe("sourcing packs", () => {
  const thread = `/roles/${ids.roleA1}/candidates`;

  it("encodes the Candidates link's Role", () => {
    expect(roleCandidatesHref("a b")).toBe("/roles/a%20b/candidates");
  });

  it("maps a pack to chips, every requirement label and the open link", () => {
    const view = toToolCallView(okCall("sourcing_pack", sourcingPackFixture));

    expect(view).toMatchObject({
      kind: "sourcing_pack",
      view: {
        model: {
          href: thread,
          matches: 12,
          nearMisses: 2,
          runNumber: 2,
          status: "completed",
          checkedPersonIds: undefined,
          suppressedPersonIds: undefined,
          threadNumber: 1,
        },
        state: "ready",
      },
    });
    const model =
      view.kind === "sourcing_pack" && "model" in view.view
        ? view.view.model
        : null;
    expect(model?.matchCandidates).toHaveLength(7);
    expect(model?.matchCandidates[0]).toEqual({
      candidateId: ids.candidate(1),
      initials: "AL",
      personId: ids.person(1),
    });
    expect(model?.requirementLabels).toContain("Early career builder");
    expect(model?.requirementLabels).toHaveLength(8);
    expect(JSON.stringify(model)).not.toContain("verdicts");
  });

  it("carries the checked and suppressed lists the call came with, and only those", () => {
    const withList = toToolCallView(
      okCall("sourcing_pack", sourcingPackFixture, {
        checkedPersonIds: [ids.person(1), ids.person(2)],
        suppressedPersonIds: [ids.person(2)],
      }),
    );
    const withEmptyList = toToolCallView(
      okCall("sourcing_pack", sourcingPackFixture, {
        checkedPersonIds: [],
        suppressedPersonIds: [],
      }),
    );

    expect(withList).toMatchObject({
      view: {
        model: {
          checkedPersonIds: [ids.person(1), ids.person(2)],
          suppressedPersonIds: [ids.person(2)],
        },
      },
    });
    expect(withEmptyList).toMatchObject({
      view: { model: { checkedPersonIds: [], suppressedPersonIds: [] } },
    });
  });

  it("is empty only when the pack holds no candidate at all", () => {
    expect(
      toToolCallView(okCall("sourcing_pack", sourcingPackEmptyFixture)),
    ).toEqual({
      kind: "sourcing_pack",
      view: { messageKey: "toolResult.empty.sourcingPack", state: "empty" },
    });
    expect(
      toToolCallView(okCall("sourcing_pack", sourcingPackMatchesOnlyFixture)),
    ).toMatchObject({ view: { state: "ready" } });
  });

  it("maps the list to rows with a Candidates link and the start as an instant", () => {
    expect(
      toToolCallView(okCall("sourcing_pack_list", sourcingPackListFixture)),
    ).toMatchObject({
      kind: "sourcing_pack_list",
      view: {
        model: {
          rows: [
            {
              href: thread,
              matches: 0,
              readable: false,
              runNumber: 3,
              startedAt: "2026-11-12T09:00:00.000Z",
              status: "running",
              threadNumber: 1,
            },
            { matches: 12, nearMisses: 7, runNumber: 2, status: "completed" },
          ],
          total: 2,
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(
        okCall("sourcing_pack_list", sourcingPackListEmptyFixture),
      ),
    ).toEqual({
      kind: "sourcing_pack_list",
      view: {
        messageKey: "toolResult.empty.sourcingPackList",
        state: "empty",
      },
    });
  });

  it("has copy for both new empty states", () => {
    for (const key of [
      "toolResult.empty.sourcingPack.title",
      "toolResult.empty.sourcingPack.description",
      "toolResult.empty.sourcingPackList.title",
      "toolResult.empty.sourcingPackList.description",
    ]) {
      expect(keyExists(key)).toBe(true);
    }
  });
});

describe("candidate profile", () => {
  it("maps the face, the figures and each requirement's verdict and reason", () => {
    expect(
      toToolCallView(okCall("candidate_profile", candidateProfileFixture)),
    ).toMatchObject({
      kind: "candidate_profile",
      view: {
        model: {
          band: "near_miss",
          fullName: "Ada Synthetic",
          href: `/roles/${ids.roleA1}/candidates`,
          monthsInCurrentRole: 19,
          personId: ids.person(8),
          requirements: [
            {
              explanation: null,
              label: "Held the role for two years",
              verdict: "met",
            },
            {
              explanation: "Built the ledger but not a payments product.",
              label: "Built a payments product",
              verdict: "short",
            },
            { label: "Early career builder", verdict: "not_confirmed" },
          ],
          checkedPersonIds: undefined,
          suppressedPersonIds: undefined,
          yearsOfExperience: 11,
        },
        state: "ready",
      },
    });
  });

  it("keeps the suppression list and missing facts as they are", () => {
    expect(
      toToolCallView(
        okCall("candidate_profile", candidateProfileBareFixture, {
          checkedPersonIds: [ids.person(8)],
          suppressedPersonIds: [ids.person(8)],
        }),
      ),
    ).toMatchObject({
      view: {
        model: {
          currentTitle: null,
          monthsInCurrentRole: null,
          requirements: [],
          checkedPersonIds: [ids.person(8)],
          suppressedPersonIds: [ids.person(8)],
          yearsOfExperience: null,
        },
      },
    });
  });
});

describe.each(toolResultKinds)("%s lifecycle", (kind) => {
  const call = (state: DatalessState) => stateCall(kind, state);

  it.each([
    [{ status: "running" }, "loading"],
    [{ status: "cancelled" }, "cancelled"],
    [{ status: "redacted" }, "redacted"],
  ] as const)("maps %j to %s", (state, expected) => {
    expect(toToolCallView(call(state)).view).toEqual({ state: expected });
  });

  it("maps a refusal to its code's message and never carries the reason", () => {
    const view = toToolCallView(
      call({
        code: "not_found",
        reason: "company_not_found_raw",
        status: "refused",
      }),
    );

    expect(view.view).toEqual({
      messageKey: "notices.refused.notFound",
      state: "refused",
    });
    expect(JSON.stringify(view)).not.toContain("company_not_found_raw");
  });

  it("maps a conflict to its resource type's message and never carries the id", () => {
    const view = toToolCallView(
      call({
        reason: "stale_version",
        resource: conflictFixture,
        status: "conflict",
      }),
    );

    expect(view.view).toEqual({
      messageKey: "notices.conflict.role",
      state: "conflict",
    });
    expect(JSON.stringify(view)).not.toContain(ids.roleA1);
  });

  it.each([true, false])("maps unavailable with retryable %s", (retryable) => {
    expect(
      toToolCallView(
        call({ reason: "provider_down", retryable, status: "unavailable" }),
      ).view,
    ).toEqual({ retryable, state: "unavailable" });
  });
});

describe("proposed results", () => {
  it("map their data like a ready result, as a proposal", () => {
    expect(
      toToolCallView(proposedCall("role_detail", roleDetailIncompleteFixture)),
    ).toMatchObject({
      kind: "role_detail",
      view: { model: { title: "Product Designer" }, state: "proposed" },
    });
  });

  it("carry the proposal the card reads its live state by", () => {
    expect(
      toToolCallView(
        proposedCall("sourcing_run_proposal", sourcingRunProposalFixture),
      ),
    ).toMatchObject({
      kind: "sourcing_run_proposal",
      view: {
        model: { costCapUsd: 2.5, roleTitle: "Staff Engineer" },
        proposalId: "00000000-0000-4000-8000-000000000e01",
        state: "proposed",
      },
    });
  });
});

describe("refusal and conflict copy", () => {
  it("has a catalogue message for every refusal code and no other", () => {
    expect(Object.keys(refusalMessageKey).toSorted()).toEqual(
      [...toolRefusalCodes].toSorted(),
    );
    for (const key of Object.values(refusalMessageKey)) {
      expect(keyExists(key)).toBe(true);
    }
  });

  it.each([
    "invalid_url",
    "blocked_destination",
    "redirect_limit",
    "http_status",
    "too_large",
    "unsupported_mime",
    "login_required",
    "empty",
    "extraction_failed",
    "invalid_role_job_description_url",
  ])("says an unreadable link for a draft refused with %s", (reason) => {
    const view = toToolCallView(
      stateCall("role_draft", {
        code: "invalid_input",
        reason,
        status: "refused",
      }),
    );

    expect(view).toEqual({
      kind: "role_draft",
      view: {
        messageKey: "notices.refused.jobDescriptionUnreadable",
        state: "refused",
      },
    });
    expect(keyExists("notices.refused.jobDescriptionUnreadable")).toBe(true);
    expect(JSON.stringify(view)).not.toContain(reason);
  });

  it("keeps the generic words for every other refusal of a draft and for other kinds", () => {
    const refused = (kind: "role_draft" | "role_list", reason: string) =>
      toToolCallView(
        stateCall(kind, { code: "invalid_input", reason, status: "refused" }),
      );

    expect(refused("role_draft", "invalid_role_title")).toMatchObject({
      view: { messageKey: "notices.refused.invalidInput" },
    });
    expect(refused("role_draft", "job_description_too_long")).toMatchObject({
      view: { messageKey: "notices.refused.invalidInput" },
    });
    expect(refused("role_list", "login_required")).toMatchObject({
      view: { messageKey: "notices.refused.invalidInput" },
    });
    expect(
      toToolCallView(
        stateCall("role_draft", {
          code: "state_conflict",
          reason: "login_required",
          status: "refused",
        }),
      ),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
  });

  it("names a Company, a Role, or says it generically", () => {
    expect(conflictMessageKey("company")).toBe("notices.conflict.company");
    expect(conflictMessageKey("role")).toBe("notices.conflict.role");
    for (const unknown of ["candidate", "", "Role", "__proto__"]) {
      expect(conflictMessageKey(unknown)).toBe("notices.conflict.generic");
    }
    for (const key of [
      "notices.conflict.company",
      "notices.conflict.role",
      "notices.conflict.generic",
    ]) {
      expect(keyExists(key)).toBe(true);
    }
  });
});

describe("parseToolCallPart", () => {
  const call = (kind: string, state: unknown) => ({
    kind,
    state,
    toolCallId: "call-1",
  });
  const unsupported = { type: "unsupported" };

  it("returns a typed call for a finished result of a known kind", () => {
    const state = {
      data: roleDetailCompleteFixture,
      replayed: false,
      status: "ok",
    };

    expect(parseToolCallPart(call("role_detail", state))).toEqual({
      call: { kind: "role_detail", state, toolCallId: "call-1" },
      type: "tool",
    });
  });

  it("draws a stored version 1 brief result, change included, as the version 2 one with the same rows", () => {
    const v1Item = (item: object) =>
      Object.fromEntries(
        Object.entries(item).filter(
          ([field]) => field !== "citations" && field !== "skipReason",
        ),
      );
    const { brief } = sourcingBriefChangedFixture;
    const v1Brief = {
      items: Object.fromEntries(
        Object.entries(brief.items)
          .filter(([key]) => key !== "company_type")
          .map(([key, item]) => [key, v1Item(item)]),
      ),
      pendingQuestion: null,
      roleBrainVersionId: brief.roleBrainVersionId,
      schemaVersion: 1,
    };
    const [changed] = sourcingBriefChangedFixture.change?.items ?? [];
    const v1State = {
      data: {
        ...sourcingBriefChangedFixture,
        brief: v1Brief,
        readiness: { openRequiredItems: [], ready: true },
        change: {
          ...sourcingBriefChangedFixture.change,
          items: [
            {
              ...changed,
              after: v1Item(changed?.after ?? {}),
              before: v1Item(changed?.before ?? {}),
            },
          ],
        },
      },
      replayed: false,
      status: "ok",
    };
    const part = parseToolCallPart(call("sourcing_brief", v1State));
    expect(part.type).toBe("tool");
    // Version 1 never held a company type, a citation or a skip reason.
    const noCitation = <Item extends { citations: unknown }>(item: Item) => ({
      ...item,
      citations: [],
    });
    const twinItems = Object.fromEntries(
      Object.entries(brief.items).map(([key, item]) => [
        key,
        key === "company_type"
          ? emptySourcingBrief(null).items.company_type
          : noCitation(item),
      ]),
    );
    const viewOfV1 = toToolCallView(
      okCall("sourcing_brief", {
        ...sourcingBriefChangedFixture,
        brief: { ...brief, items: twinItems },
      } as typeof sourcingBriefChangedFixture),
    );
    if (part.type !== "tool") return;
    expect(toToolCallView(part.call)).toEqual(viewOfV1);
  });

  it("draws a card, and leaves a single question about an item that form never asked unsupported", () => {
    const ok = (data: unknown) => ({ data, replayed: false, status: "ok" });
    expect(
      parseToolCallPart(
        call("sourcing_question", ok(sourcingQuestionCardFixture)),
      ),
    ).toMatchObject({ call: { kind: "sourcing_question" }, type: "tool" });
    expect(
      parseToolCallPart(
        call(
          "sourcing_question",
          ok({ ...sourcingQuestionLocationFixture, itemKey: "company_type" }),
        ),
      ),
    ).toEqual(unsupported);
    expect(
      parseToolCallPart(
        call("sourcing_question", ok(sourcingQuestionLocationFixture)),
      ),
    ).toMatchObject({ call: { kind: "sourcing_question" }, type: "tool" });
  });

  it("leaves a malformed card unsupported", () => {
    const ok = (data: unknown) => ({ data, replayed: false, status: "ok" });
    const first = sourcingQuestionCardFixture.questions[0];
    if (first === undefined) throw new Error("the fixture has questions");
    const noRecommended = {
      ...sourcingQuestionCardFixture,
      questions: [
        {
          ...first,
          options: first.options.map((option) => ({
            ...option,
            recommended: false,
          })),
        },
      ],
    };
    const tooMany = {
      ...sourcingQuestionCardFixture,
      questions: [...sourcingQuestionCardFixture.questions, first],
    };
    const empty = { ...sourcingQuestionCardFixture, questions: [] };
    for (const data of [noRecommended, tooMany, empty]) {
      expect(parseToolCallPart(call("sourcing_question", ok(data)))).toEqual(
        unsupported,
      );
    }
  });

  it("returns a typed call for a pack and refuses one whose verdicts do not match its requirements", () => {
    const state = {
      data: sourcingPackFixture,
      replayed: false,
      status: "ok",
    };
    const [first, ...rest] = sourcingPackFixture.matchCandidates;
    const mismatched = {
      ...state,
      data: {
        ...sourcingPackFixture,
        matchCandidates: [{ ...first, verdicts: ["met"] }, ...rest],
      },
    };

    expect(parseToolCallPart(call("sourcing_pack", state))).toEqual({
      call: { kind: "sourcing_pack", state, toolCallId: "call-1" },
      type: "tool",
    });
    expect(parseToolCallPart(call("sourcing_pack", mismatched))).toEqual(
      unsupported,
    );
  });

  it.each([
    { status: "running" },
    { status: "cancelled" },
    { status: "redacted" },
    { code: "not_found", reason: "company_not_found", status: "refused" },
    { reason: "database_down", retryable: false, status: "unavailable" },
    {
      reason: "stale_version",
      resource: { ...conflictFixture, resourceType: "something_new" },
      status: "conflict",
    },
  ])("accepts the %j state of any kind", (state) => {
    expect(parseToolCallPart(call("company_list", state))).toEqual({
      call: { kind: "company_list", state, toolCallId: "call-1" },
      type: "tool",
    });
  });

  it("words a conflict on a resource type it does not know generically", () => {
    const part = parseToolCallPart(
      call("role_detail", {
        reason: "stale_version",
        resource: { ...conflictFixture, resourceType: "something_new" },
        status: "conflict",
      }),
    );

    expect(part.type).toBe("tool");
    if (part.type !== "tool") return;
    expect(toToolCallView(part.call).view).toEqual({
      messageKey: "notices.conflict.generic",
      state: "conflict",
    });
  });

  it("is unsupported for an unknown kind", () => {
    expect(
      parseToolCallPart(call("candidate_pack", { status: "running" })),
    ).toEqual(unsupported);
    expect(parseToolCallPart(call("toString", { status: "running" }))).toEqual(
      unsupported,
    );
  });

  it("is unsupported for an unknown status", () => {
    for (const status of ["queued", "OK", "", "__proto__"]) {
      expect(parseToolCallPart(call("role_list", { status }))).toEqual(
        unsupported,
      );
    }
    expect(
      parseToolCallPart(
        call("role_list", {
          data: roleListEmptyFixture,
          replayed: false,
          status: "queued",
        }),
      ),
    ).toEqual(unsupported);
  });

  it("is unsupported for a refusal code it does not know", () => {
    expect(
      parseToolCallPart(
        call("role_list", { code: "teapot", reason: "x", status: "refused" }),
      ),
    ).toEqual(unsupported);
  });

  it("is unsupported for data its schema refuses", () => {
    for (const data of [
      { companies: "none" },
      { ...companyListFixture, extra: 1 },
      null,
    ]) {
      expect(
        parseToolCallPart(
          call("company_list", { data, replayed: false, status: "ok" }),
        ),
      ).toEqual(unsupported);
    }
  });

  it("is unsupported for a state that is not an object", () => {
    for (const state of [null, undefined, "ok", 7, []]) {
      expect(parseToolCallPart(call("company_list", state))).toEqual(
        unsupported,
      );
    }
  });
});

describe("pack openers", () => {
  it("name the run, its Role and the tool call of the card, on a pack and on each row of a pack list", () => {
    const packCall = okCall("sourcing_pack", sourcingPackFixture);
    const listCall = okCall("sourcing_pack_list", sourcingPackListFixture);
    const pack = toToolCallView(packCall);
    const list = toToolCallView(listCall);
    if (
      pack.kind !== "sourcing_pack" ||
      pack.view.state !== "ready" ||
      list.kind !== "sourcing_pack_list" ||
      list.view.state !== "ready"
    )
      throw new Error("expected ready results");
    expect(pack.view.model.opener).toEqual({
      packId: sourcingPackFixture.packId,
      roleId: sourcingPackFixture.roleId,
      toolCallId: packCall.toolCallId,
    });
    expect(list.view.model.rows.map((row) => row.opener)).toEqual(
      sourcingPackListFixture.packs.map((entry) => ({
        packId: entry.packId,
        roleId: sourcingPackListFixture.roleId,
        toolCallId: listCall.toolCallId,
      })),
    );
  });
});

describe("the Company proposal view", () => {
  it("models a Company proposal for its card without the proposal id", () => {
    const view = toToolCallView(
      proposedCall("company_create_proposal", companyCreateProposalFixture),
    );
    if (
      view.kind !== "company_create_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed Company");
    expect(view.view.model).toEqual({
      name: "Warp Synthetic",
      primaryDomain: "warp-synthetic.test",
      trainingUse: "denied",
    });
    expect(JSON.stringify(view.view.model)).not.toContain(
      companyCreateProposalFixture.proposalId,
    );
  });

  it("reads where a confirmed proposal put the Company only from the exact result the executor writes", () => {
    const written = {
      companyId: ids.companyA,
      companySlug: "warp-synthetic",
      replayed: true,
    };
    expect(companyCreationResultOf(written)).toEqual({
      companyHref: companyHref("warp-synthetic"),
    });
    for (const bad of [
      null,
      {},
      { ...written, extra: 1 },
      { ...written, companySlug: "Warp Synthetic" },
      { ...written, companySlug: "a/b" },
      { ...written, companyId: "nope" },
      { ...written, replayed: "no" },
    ]) {
      expect(companyCreationResultOf(bad)).toBeNull();
    }
  });

  it("says a Company of that name exists from the closed reason only", () => {
    expect(
      toToolCallView(
        stateCall("company_create_proposal", {
          code: "state_conflict",
          reason: "company_already_exists",
          status: "refused",
        }),
      ),
    ).toMatchObject({
      view: { messageKey: "notices.refused.companyAlreadyExists" },
    });
    expect(keyExists("notices.refused.companyAlreadyExists")).toBe(true);
    expect(
      toToolCallView(
        stateCall("company_create_proposal", {
          code: "state_conflict",
          reason: "something_internal",
          status: "refused",
        }),
      ),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
  });
});

describe("the transcript request view", () => {
  it("models the Role and its Company for the card, with links and what submitting does", () => {
    expect(
      toToolCallView(
        okCall("role_transcript_request", roleTranscriptRequestFixture),
      ),
    ).toEqual({
      kind: "role_transcript_request",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          mode: "extract",
          roleHref: `/roles/${ids.roleA1}`,
          roleId: ids.roleA1,
          title: "Staff Engineer",
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(
        okCall("role_transcript_request", roleTranscriptRefineRequestFixture),
      ),
    ).toMatchObject({ view: { model: { mode: "refine" } } });
  });

  it("is never an empty result", () => {
    expect(
      toToolCallView(
        okCall("role_transcript_request", roleTranscriptRequestFixture),
      ),
    ).not.toMatchObject({ view: { state: "empty" } });
  });

  it("says the Role is archived from the closed reason only", () => {
    expect(
      toToolCallView(
        stateCall("role_transcript_request", {
          code: "state_conflict",
          reason: "role_archived",
          status: "refused",
        }),
      ),
    ).toMatchObject({ view: { messageKey: "notices.refused.roleArchived" } });
    expect(keyExists("notices.refused.roleArchived")).toBe(true);
    expect(
      toToolCallView(
        stateCall("role_transcript_request", {
          code: "state_conflict",
          reason: "something_internal",
          status: "refused",
        }),
      ),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
    expect(
      toToolCallView(
        stateCall("role_transcript_request", {
          code: "scope_mismatch",
          reason: "role_outside_focus",
          status: "refused",
        }),
      ),
    ).toMatchObject({ view: { messageKey: "notices.refused.scopeMismatch" } });
  });
});

describe("the search proposal view", () => {
  it("models the prompt with its marked ranges, the Role and the cap in dollars", () => {
    const view = toToolCallView(
      proposedCall("sourcing_search_proposal", sourcingSearchProposalFixture),
    );
    if (
      view.kind !== "sourcing_search_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed search");
    expect(view.view.model).toEqual({
      compensationPolicy: null,
      companyName: "Northwind Synthetic",
      costCapUsd: 2.5,
      prompt: {
        additions: sourcingSearchProposalFixture.prompt.additions,
        text: sourcingSearchProposalFixture.prompt.promptText,
      },
      requestedMatchCount: 50,
      roleHref: roleHref(ids.roleA1),
      roleTitle: "Staff Engineer",
    });
  });

  it("models a proposal stored before prompts with no prompt, and carries none of its search lines", () => {
    const view = toToolCallView(
      proposedCall(
        "sourcing_search_proposal",
        sourcingSearchProposalLegacyFixture,
      ),
    );
    if (
      view.kind !== "sourcing_search_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed search");
    expect(view.view.model.prompt).toBeNull();
    expect(view.view.model.compensationPolicy).toBeNull();
    expect(JSON.stringify(view.view.model)).not.toContain("remotely");
    expect(view.view.model).not.toHaveProperty("searches");
  });
});

describe("the Find more and revision views", () => {
  it("models a Find more proposal for its card, with the cap in dollars and the run it continues", () => {
    const view = toToolCallView(
      proposedCall(
        "sourcing_find_more_proposal",
        sourcingFindMoreProposalFixture,
      ),
    );
    if (
      view.kind !== "sourcing_find_more_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed Find more");
    expect(view.view.model).toEqual({
      compensationPolicy: null,
      briefVersionNumber: 7,
      companyName: "Northwind Synthetic",
      costCapUsd: 2.5,
      matches: 12,
      nearMisses: 2,
      packNumber: 3,
      requestedMatchCount: 50,
      roleHref: roleHref(ids.roleA1),
      roleTitle: "Staff Engineer",
      threadNumber: 2,
    });
    expect(JSON.stringify(view.view.model)).not.toContain(
      sourcingFindMoreProposalFixture.pack.packId,
    );
  });

  it("models feedback counts with bulk decisions apart and a total beside them", () => {
    const view = toToolCallView(
      okCall("sourcing_feedback", sourcingFeedbackFixture),
    );
    if (view.kind !== "sourcing_feedback" || view.view.state !== "ready")
      throw new Error("expected ready feedback");
    expect(view.view.model.rejected).toEqual({
      agentBatch: 3,
      oneByOne: 5,
      total: 8,
    });
    expect(view.view.model.approved.total).toBe(4);
    expect(view.view.model.standardReasons[0]).toEqual({
      briefItem: "seniority",
      code: "too_senior",
      counts: { agentBatch: 3, oneByOne: 2, total: 5 },
      direction: "lower",
    });
    expect(view.view.model.custom.total).toBe(1);
    expect(view.view.model.runCount).toBe(2);
  });

  it("draws feedback with approvals only, and none at all as an empty result", () => {
    expect(
      toToolCallView(
        okCall("sourcing_feedback", sourcingFeedbackApprovalsOnlyFixture),
      ).view.state,
    ).toBe("ready");
    expect(
      toToolCallView(okCall("sourcing_feedback", sourcingFeedbackEmptyFixture))
        .view,
    ).toEqual({
      messageKey: "toolResult.empty.sourcingFeedback",
      state: "empty",
    });
    expect(keyExists("toolResult.empty.sourcingFeedback.title")).toBe(true);
  });

  it("models a brief change as the brief with each changed item as it stood and as it stands", () => {
    const view = toToolCallView(
      okCall("sourcing_brief", sourcingBriefChangedFixture),
    );
    if (view.kind !== "sourcing_brief" || view.view.state !== "ready")
      throw new Error("expected a ready brief");
    const { change } = view.view.model;
    expect(change).not.toBeNull();
    expect(change?.fromVersion).toBe(7);
    expect(change?.toVersion).toBe(8);
    const [item] = change?.items ?? [];
    expect(item?.key).toBe("seniority");
    expect(item?.direction).toBe("lower");
    expect(item?.before.items.seniority.answer?.levels).toEqual([
      "senior",
      "lead",
    ]);
    expect(item?.after.items.seniority.answer?.levels).toEqual([
      "mid",
      "senior",
    ]);
    // The other items are the brief's own, so the card words them the same way.
    expect(item?.before.items.location).toEqual(
      sourcingBriefChangedFixture.brief.items.location,
    );
  });

  it("models a brief with no change as no change", () => {
    const view = toToolCallView(
      okCall("sourcing_brief", sourcingBriefReadyFixture),
    );
    if (view.kind !== "sourcing_brief" || view.view.state !== "ready")
      throw new Error("expected a ready brief");
    expect(view.view.model.change).toBeNull();
  });

  it.each([
    ["brief_changed_since_search", "briefChangedSinceSearch"],
    ["no_search", "noSearch"],
    ["not_newest_pack", "notNewestPack"],
    ["pack_not_finished", "packNotFinished"],
    ["pack_version_changed", "packVersionChanged"],
    ["plan_exhausted", "planExhausted"],
    ["search_not_approved", "searchNotApproved"],
  ])(
    "says why Find more was refused for %s without drawing the reason",
    (reason, key) => {
      const view = toToolCallView(
        stateCall("sourcing_find_more_proposal", {
          code: "state_conflict",
          reason,
          status: "refused",
        }),
      );
      expect(view).toEqual({
        kind: "sourcing_find_more_proposal",
        view: {
          messageKey: `notices.refused.findMore.${key}`,
          state: "refused",
        },
      });
      expect(keyExists(`notices.refused.findMore.${key}`)).toBe(true);
      expect(JSON.stringify(view)).not.toContain(reason);
    },
  );

  it("keeps the generic words for any other Find more refusal and for other kinds", () => {
    const refused = (
      kind: "sourcing_find_more_proposal" | "sourcing_search_proposal",
      code: "invalid_input" | "state_conflict",
      reason: string,
    ) => toToolCallView(stateCall(kind, { code, reason, status: "refused" }));

    expect(
      refused("sourcing_find_more_proposal", "state_conflict", "run_active"),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
    expect(
      refused("sourcing_find_more_proposal", "invalid_input", "plan_exhausted"),
    ).toMatchObject({ view: { messageKey: "notices.refused.invalidInput" } });
    expect(
      refused("sourcing_search_proposal", "state_conflict", "plan_exhausted"),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
  });
});

describe("compensation on search proposal views", () => {
  it.each(["sourcing_search_proposal", "sourcing_find_more_proposal"] as const)(
    "preserves the confirmed pay policy independently of the execution cost in %s",
    (kind) => {
      const compensationPolicy: SourcingCompensationPolicy = {
        source: "search_override",
        roleBrainVersionId: "00000000-0000-4000-8000-000000000001",
        budgets: [
          {
            basis: "base",
            currency: "CAD",
            period: "annual",
            min: null,
            max: 190_000,
          },
        ],
      };
      const view = toToolCallView(
        kind === "sourcing_search_proposal"
          ? proposedCall(kind, {
              ...sourcingSearchProposalFixture,
              compensationPolicy,
            })
          : proposedCall(kind, {
              ...sourcingFindMoreProposalFixture,
              compensationPolicy,
            }),
      );
      if (
        (view.kind !== "sourcing_search_proposal" &&
          view.kind !== "sourcing_find_more_proposal") ||
        view.view.state !== "proposed"
      )
        throw new Error("expected a sourcing proposal");
      expect(view.view.model.compensationPolicy).toEqual(compensationPolicy);
      expect(view.view.model.costCapUsd).toBe(2.5);
    },
  );
});

describe("the Role status proposals", () => {
  it("models an activation for its card with the zone and whose it is, and no ids", () => {
    const view = toToolCallView(
      proposedCall("role_activation_proposal", roleActivationProposalFixture),
    );
    if (
      view.kind !== "role_activation_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed activation");
    expect(view.view.model).toEqual({
      companyName: "Northwind Synthetic",
      roleHref: roleHref(ids.roleA1),
      roleTitle: "Staff Engineer",
      timeZone: "America/Toronto",
      timeZoneSource: "role",
    });
    expect(view.view.proposalId).toEqual(expect.any(String));
    expect(JSON.stringify(view.view.model)).not.toContain(
      roleActivationProposalFixture.proposalId,
    );
  });

  it("models a zone the Member named as theirs", () => {
    const view = toToolCallView(
      proposedCall(
        "role_activation_proposal",
        roleActivationMemberZoneProposalFixture,
      ),
    );
    if (
      view.kind !== "role_activation_proposal" ||
      view.view.state !== "proposed"
    )
      throw new Error("expected a proposed activation");
    expect(view.view.model).toMatchObject({
      timeZone: "Europe/London",
      timeZoneSource: "member",
    });
  });

  it("models an archive for its card with the Role's status", () => {
    const view = toToolCallView(
      proposedCall("role_archive_proposal", roleArchiveProposalFixture),
    );
    if (view.kind !== "role_archive_proposal" || view.view.state !== "proposed")
      throw new Error("expected a proposed archive");
    expect(view.view.model).toEqual({
      companyName: "Northwind Synthetic",
      roleHref: roleHref(ids.roleA1),
      roleStatus: "active",
      roleTitle: "Staff Engineer",
    });
  });

  it.each([
    ["role_activation_proposal", "company_inactive", "companyInactive"],
    [
      "role_activation_proposal",
      "role_brain_not_approved",
      "roleBrainNotApproved",
    ],
    ["role_activation_proposal", "role_not_draft", "notDraft"],
    ["role_activation_proposal", "time_zone_missing", "timeZoneMissing"],
    ["role_archive_proposal", "company_inactive", "companyInactive"],
    ["role_archive_proposal", "role_already_archived", "alreadyArchived"],
  ] as const)(
    "says why %s was refused for %s without drawing the reason",
    (kind, reason, key) => {
      const view = toToolCallView(
        stateCall(kind, { code: "state_conflict", reason, status: "refused" }),
      );

      expect(view).toEqual({
        kind,
        view: {
          messageKey: `notices.refused.roleStatus.${key}`,
          state: "refused",
        },
      });
      expect(keyExists(`notices.refused.roleStatus.${key}`)).toBe(true);
      expect(JSON.stringify(view)).not.toContain(reason);
    },
  );

  it("keeps the generic words for any other refusal and for other kinds", () => {
    const refused = (
      kind: "role_activation_proposal" | "sourcing_search_proposal",
      code: "invalid_input" | "state_conflict",
      reason: string,
    ) => toToolCallView(stateCall(kind, { code, reason, status: "refused" }));

    expect(
      refused("role_activation_proposal", "state_conflict", "something_new"),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
    expect(
      refused("role_activation_proposal", "invalid_input", "time_zone_invalid"),
    ).toMatchObject({ view: { messageKey: "notices.refused.invalidInput" } });
    expect(
      refused("sourcing_search_proposal", "state_conflict", "role_not_draft"),
    ).toMatchObject({ view: { messageKey: "notices.refused.stateConflict" } });
  });
});

describe("the candidate decision proposal", () => {
  it("draws a proposed batch with its people, reason and left-out counts, and no ids of people", () => {
    const view = toToolCallView(
      proposedCall(
        "candidate_decision_proposal",
        candidateDecisionProposalFixture,
      ),
    );

    expect(view).toMatchObject({
      kind: "candidate_decision_proposal",
      view: { proposalId: expect.any(String), state: "proposed" },
    });
    if (view.view.state !== "proposed") throw new Error("not proposed");
    const model = view.view.model as ReturnType<
      typeof toolResultViews.candidate_decision_proposal.toModel
    >;
    expect(model).toMatchObject({
      decision: "reject",
      itemCount: 12,
      leftOut: { alreadyDecided: 2, notReviewable: 0, suppressed: 1 },
      reasonCodes: ["wrong_industry"],
      roleHref: `/roles/${ids.roleA1}`,
      runNumber: 2,
    });
    expect(JSON.stringify(model)).not.toContain("personId");
    expect(JSON.stringify(model)).not.toContain("resultId");
  });

  it("is never empty and draws as a card", () => {
    expect(toolResultViews.candidate_decision_proposal.empty()).toBeNull();
    expect(toolResultViews.candidate_decision_proposal.shape).toBe("card");
  });

  it("reads what a settled batch wrote, strictly", () => {
    const written = {
      counts: {
        blocked: 0,
        changed: 1,
        decided: 1,
        failed: 0,
        suppressed: 0,
        superseded: 0,
      },
      decision: "reject",
      items: [
        { key: "a1", outcome: "decided" },
        { key: "a2", outcome: "changed" },
      ],
    };
    expect(candidateDecisionBatchResultOf(written)?.counts.decided).toBe(1);
    expect(candidateDecisionOutcomesOf(written)).toEqual({
      a1: "decided",
      a2: "changed",
    });
    for (const unreadable of [
      null,
      {},
      { ...written, runId: "r" },
      { ...written, items: [{ key: "a1", outcome: "approved" }] },
    ]) {
      expect(candidateDecisionBatchResultOf(unreadable)).toBeNull();
      expect(candidateDecisionOutcomesOf(unreadable)).toEqual({});
    }
  });
});
