import {
  emptySourcingBrief,
  type ConflictRef,
  type SourcingBrief,
  type ToolResultData,
  type ToolResultKind,
} from "@provena/contracts";

import type {
  AnyChatToolCall,
  ChatDisplayComponent,
  ChatToolCall,
  ChatToolCallState,
} from "@/features/chat/chat-part-contract";

/**
 * Synthetic results for the kit's tests and for the development specimen page.
 * Every id is a fixed placeholder and every name is invented.
 */
export const chatFixtureIds = Object.freeze({
  companyA: "00000000-0000-4000-8000-000000000a01",
  companyB: "00000000-0000-4000-8000-000000000a02",
  member: "00000000-0000-4000-8000-000000000b01",
  roleA1: "00000000-0000-4000-8000-000000000c01",
  roleA2: "00000000-0000-4000-8000-000000000c02",
  roleA3: "00000000-0000-4000-8000-000000000c04",
  roleA4: "00000000-0000-4000-8000-000000000c05",
  roleB1: "00000000-0000-4000-8000-000000000c03",
  versionA1: "00000000-0000-4000-8000-000000000d01",
  packA1: "00000000-0000-4000-8000-000000000f01",
  packA2: "00000000-0000-4000-8000-000000000f02",
  threadA1: "00000000-0000-4000-8000-000000000f11",
  /** Candidate result ids are 000000000f2n and their people 000000000f3n. */
  candidate: (index: number) =>
    `00000000-0000-4000-8000-000000000f2${index.toString(16)}`,
  person: (index: number) =>
    `00000000-0000-4000-8000-000000000f3${index.toString(16)}`,
});

const northwind = {
  companyId: chatFixtureIds.companyA,
  name: "Northwind Synthetic",
  slug: "northwind-synthetic",
};

const contoso = {
  companyId: chatFixtureIds.companyB,
  name: "Contoso Synthetic",
  slug: "contoso-synthetic",
};

export const memberIdentityFixture: ToolResultData<"member_identity"> = {
  displayName: "Synthetic Owner",
  focus: { companyId: null, roleId: null },
  memberId: chatFixtureIds.member,
};

export const memberIdentityUnnamedFixture: ToolResultData<"member_identity"> = {
  ...memberIdentityFixture,
  displayName: null,
};

export const conversationFocusFixture: ToolResultData<"conversation_focus"> = {
  companyId: chatFixtureIds.companyA,
  companyName: "Northwind Synthetic",
  roleId: chatFixtureIds.roleA1,
  roleTitle: "Staff Engineer",
};

export const conversationFocusCompanyFixture: ToolResultData<"conversation_focus"> =
  { ...conversationFocusFixture, roleId: null, roleTitle: null };

export const conversationFocusClearedFixture: ToolResultData<"conversation_focus"> =
  {
    companyId: null,
    companyName: null,
    roleId: null,
    roleTitle: null,
  };

export const conversationTitleFixture: ToolResultData<"conversation_title"> = {
  applied: true,
  title: "Northwind staff engineer",
};

export const conversationTitleKeptFixture: ToolResultData<"conversation_title"> =
  { applied: false, title: "My own title" };

export const companyListFixture: ToolResultData<"company_list"> = {
  companies: [
    {
      ...northwind,
      logoVersion: null,
      primaryDomain: "northwind.example.test",
    },
    { ...contoso, logoVersion: "3", primaryDomain: null },
  ],
};

export const companyListEmptyFixture: ToolResultData<"company_list"> = {
  companies: [],
};

export const companyDetailFixture: ToolResultData<"company_detail"> = {
  ...northwind,
  logoVersion: null,
  primaryDomain: "northwind.example.test",
  roleCounts: { active: 2, archived: 1, draft: 1 },
};

export const companyDetailBareFixture: ToolResultData<"company_detail"> = {
  ...contoso,
  logoVersion: null,
  primaryDomain: null,
  roleCounts: { active: 0, archived: 0, draft: 0 },
};

export const roleListDashboardFixture: ToolResultData<"role_list"> = {
  company: null,
  counts: { active: 2, archived: 0, draft: 1 },
  roles: [
    {
      assignee: {
        displayName: "Synthetic Owner",
        memberId: chatFixtureIds.member,
      },
      company: northwind,
      health: {
        approvalSignal: "behind_target",
        approvedThisWeek: 1,
        pendingCount: 2,
        pendingSignal: "overdue",
        weeklyTarget: 5,
      },
      roleId: chatFixtureIds.roleA1,
      status: "active",
      title: "Staff Engineer",
    },
    {
      assignee: null,
      company: contoso,
      health: {
        approvalSignal: "on_target",
        approvedThisWeek: 3,
        pendingCount: 0,
        pendingSignal: "none",
        weeklyTarget: 3,
      },
      roleId: chatFixtureIds.roleB1,
      status: "paused",
      title: "Data Scientist",
    },
  ],
  status: "active",
};

export const roleListCompanyFixture: ToolResultData<"role_list"> = {
  company: northwind,
  counts: { active: 1, archived: 0, draft: 1 },
  roles: [
    {
      assignee: null,
      company: northwind,
      health: null,
      roleId: chatFixtureIds.roleA2,
      status: "draft",
      title: "Product Designer",
    },
  ],
  status: "draft",
};

export const roleListEmptyFixture: ToolResultData<"role_list"> = {
  company: northwind,
  counts: { active: 0, archived: 0, draft: 0 },
  roles: [],
  status: "archived",
};

export const roleChoiceFixture: ToolResultData<"role_choice"> = {
  company: northwind,
  roles: [
    {
      roleId: chatFixtureIds.roleA1,
      status: "active",
      title: "Staff Engineer",
    },
    {
      roleId: chatFixtureIds.roleA2,
      status: "draft",
      title: "Product Designer",
    },
    { roleId: chatFixtureIds.roleA3, status: "paused", title: "Data Engineer" },
  ],
  total: 3,
};

/** More open Roles than the card holds, so it says it shows some of them. */
export const roleChoiceCutFixture: ToolResultData<"role_choice"> = {
  ...roleChoiceFixture,
  total: 60,
};

export const roleChoiceEmptyFixture: ToolResultData<"role_choice"> = {
  company: northwind,
  roles: [],
  total: 0,
};

export const roleDraftFixture: ToolResultData<"role_draft"> = {
  company: northwind,
  focus: { companyId: chatFixtureIds.companyA, roleId: chatFixtureIds.roleA4 },
  focusMoved: true,
  jobDescription: { sourceKind: "url", versionId: chatFixtureIds.versionA1 },
  roleId: chatFixtureIds.roleA4,
  status: "draft",
  title: "Payments Engineer",
};

/** The Member changed the chat's focus first, so it stays where they put it. */
export const roleDraftFocusKeptFixture: ToolResultData<"role_draft"> = {
  ...roleDraftFixture,
  focus: { companyId: chatFixtureIds.companyA, roleId: null },
  focusMoved: false,
  jobDescription: { sourceKind: "pasted_text", versionId: null },
};

/** A transcript line a specimen shows in the box. */
export const roleTranscriptSampleText =
  "Manager: The hire is remote in Canada.";

/** An active Role with no Role Brain yet: submitting extracts the first one. */
export const roleTranscriptRequestFixture: ToolResultData<"role_transcript_request"> =
  {
    company: northwind,
    mode: "extract",
    roleBrainState: "absent",
    roleId: chatFixtureIds.roleA1,
    title: "Staff Engineer",
  };

/** A Role that has a Role Brain: submitting proposes changes to it. */
export const roleTranscriptRefineRequestFixture: ToolResultData<"role_transcript_request"> =
  {
    ...roleTranscriptRequestFixture,
    mode: "refine",
    roleBrainState: "approved",
  };

const briefAnswer = <A>(
  answer: A,
  source: "agent" | "member" | "role_brain" = "member",
) => ({
  answer,
  citations: [],
  skipReason: null,
  source,
  status: "answered" as const,
});

const briefRoleBrainVersionId = "00000000-0000-4000-8000-000000000d02";

const briefWith = (
  items: Partial<SourcingBrief["items"]>,
  extra: Partial<Pick<SourcingBrief, "pendingQuestion">> = {},
  roleBrainVersionId: string | null = null,
): SourcingBrief => {
  const empty = emptySourcingBrief(roleBrainVersionId);
  return { ...empty, ...extra, items: { ...empty.items, ...items } };
};

const briefLocation = {
  any: false,
  countryCodes: ["US"],
  places: ["Austin, TX"],
  relocationOk: null,
  workMode: "hybrid" as const,
};

/** A brief with nothing set, for a Role Brain nobody has approved yet: every item is open and nothing can be searched. */
export const sourcingBriefEmptyFixture: ToolResultData<"sourcing_brief"> = {
  brief: emptySourcingBrief(null),
  briefId: null,
  progress: { aboutTotal: 6, questionNumber: 1 },
  readiness: {
    blockers: ["role_brain_not_approved"],
    openItems: [
      "target_companies",
      "company_type",
      "excluded_companies",
      "location",
      "seniority",
      "compensation",
      "must_haves",
    ],
    ready: false,
  },
  roleId: chatFixtureIds.roleA1,
  source: null,
  versionNumber: 0,
};

/**
 * Half set, with a question waiting: companies and location are in, the
 * exclusions are marked not sure, the pay is skipped as no preference, and the
 * seniority question has not been answered.
 */
export const sourcingBriefFixture: ToolResultData<"sourcing_brief"> = {
  brief: briefWith(
    {
      compensation: {
        answer: null,
        citations: [],
        skipReason: "no_preference",
        source: "member",
        status: "skipped",
      },
      excluded_companies: {
        answer: null,
        citations: [],
        skipReason: "unknown",
        source: "member",
        status: "skipped",
      },
      location: briefAnswer(briefLocation),
      target_companies: briefAnswer({
        any: false,
        companies: [
          { name: "Ramp", providerCompanyId: "ramp-com" },
          { name: "Brex", providerCompanyId: "brex-com" },
          { name: "Mercury", providerCompanyId: "mercury-com" },
          { name: "Plaid", providerCompanyId: "plaid-com" },
        ],
        description: null,
        quantifier: "current",
      }),
    },
    {
      pendingQuestion: {
        itemKey: "seniority",
        kind: "item",
        toolCallId: "00000000-0000-4000-8000-000000000e92",
        turnId: "00000000-0000-4000-8000-000000000e93",
      },
    },
  ),
  briefId: chatFixtureIds.versionA1,
  progress: { aboutTotal: 6, questionNumber: 4 },
  readiness: {
    blockers: ["question_waiting"],
    openItems: ["company_type", "seniority", "must_haves"],
    ready: false,
  },
  roleId: chatFixtureIds.roleA1,
  source: "agent",
  versionNumber: 3,
};

/** Every item set, education required and answered, and the Role Brain's answers among them, with the lines they cite. */
export const sourcingBriefReadyFixture: ToolResultData<"sourcing_brief"> = {
  brief: briefWith(
    {
      company_type: briefAnswer({
        any: false,
        description: null,
        fundingStages: ["series_b" as const, "series_c" as const],
        highGrowth: true,
        industries: ["fintech"],
        minTotalRaisedUsd: 50_000_000,
      }),
      compensation: briefAnswer({
        currency: "USD",
        max: 220_000,
        min: 180_000,
        note: "Plus equity",
      }),
      education: {
        ...briefAnswer({
          degreeLevels: ["master" as const],
          fields: ["finance"],
          schools: [],
        }),
        requiredBecause: { kind: "member" },
      },
      excluded_companies: briefAnswer({
        any: true,
        companies: [],
        description: null,
        quantifier: "any",
      }),
      location: briefAnswer({
        ...briefLocation,
        workMode: "any",
        relocationOk: true,
      }),
      must_haves: briefAnswer({
        mustHaves: [
          { origin: "member", text: "Led a payments team" },
          { origin: "role_brain", text: "Ledger depth" },
        ],
      }),
      seniority: {
        ...briefAnswer(
          {
            any: false,
            leadsTeam: true,
            levels: ["senior", "lead"],
            maxYears: 12,
            minYears: 6,
          },
          "role_brain",
        ),
        citations: [
          {
            ordinal: 0,
            roleBrainVersionId: briefRoleBrainVersionId,
            section: "seniority",
          },
        ],
      },
      target_companies: briefAnswer({
        any: false,
        companies: [{ name: "Ramp", providerCompanyId: "ramp-com" }],
        description: "Series B fintechs",
        quantifier: "any",
      }),
    },
    {},
    briefRoleBrainVersionId,
  ),
  briefId: chatFixtureIds.versionA1,
  progress: { aboutTotal: 6, questionNumber: 6 },
  readiness: { blockers: [], openItems: [], ready: true },
  roleId: chatFixtureIds.roleA1,
  source: "member",
  versionNumber: 7,
};

/** A save that moved an answered seniority lower, as the brief card draws it. */
export const sourcingBriefChangedFixture: ToolResultData<"sourcing_brief"> = {
  ...sourcingBriefReadyFixture,
  brief: {
    ...sourcingBriefReadyFixture.brief,
    items: {
      ...sourcingBriefReadyFixture.brief.items,
      seniority: briefAnswer({
        any: false,
        leadsTeam: null,
        levels: ["mid", "senior"],
        maxYears: 10,
        minYears: 5,
      }),
    },
  },
  change: {
    fromVersion: 7,
    items: [
      {
        after: briefAnswer({
          any: false,
          leadsTeam: null,
          levels: ["mid", "senior"],
          maxYears: 10,
          minYears: 5,
        }),
        before: briefAnswer({
          any: false,
          leadsTeam: true,
          levels: ["senior", "lead"],
          maxYears: 12,
          minYears: 6,
        }),
        direction: "lower",
        item: "seniority",
      },
    ],
    toVersion: 8,
  },
  source: "agent",
  versionNumber: 8,
};

const questionToolCallId = "00000000-0000-4000-8000-000000000e91";

/** A required question about location, as the agent asks it with two suggestions. */
export const sourcingQuestionLocationFixture: ToolResultData<"sourcing_question"> =
  {
    itemKey: "location",
    progress: { aboutTotal: 6, questionNumber: 3 },
    required: true,
    roleId: chatFixtureIds.roleA1,
    skippable: false,
    suggestions: [
      { label: "United States", providerCompanyId: null },
      { label: "Remote", providerCompanyId: null },
    ],
    toolCallId: questionToolCallId,
    versionNumber: 2,
    whyAsking: "Where the person lives decides who can be found.",
  };

/** A required question about target companies with two companies a lookup returned. */
export const sourcingQuestionCompaniesFixture: ToolResultData<"sourcing_question"> =
  {
    ...sourcingQuestionLocationFixture,
    itemKey: "target_companies",
    progress: { aboutTotal: 6, questionNumber: 1 },
    suggestions: [
      { label: "Ramp", providerCompanyId: "ramp-com" },
      { label: "Brex", providerCompanyId: "brex-com" },
    ],
    whyAsking: "Your search needs named employers to look at first.",
  };

/** An optional question, which can be skipped. */
export const sourcingQuestionOptionalFixture: ToolResultData<"sourcing_question"> =
  {
    ...sourcingQuestionLocationFixture,
    itemKey: "compensation",
    progress: { aboutTotal: 6, questionNumber: 5 },
    required: false,
    skippable: true,
    suggestions: [],
    whyAsking: "A pay range keeps the search to roles that can say yes.",
  };

export const sourcingQuestionToolCallId = questionToolCallId;

const questionCardToolCallId = "00000000-0000-4000-8000-000000000e94";

/**
 * A card of three questions as the agent asks them: target companies a lookup
 * returned, the kind of company the Role Brain suggests, and a seniority range
 * the job description suggests, each with its recommended answer.
 */
export const sourcingQuestionCardFixture: Extract<
  ToolResultData<"sourcing_question">,
  { kind: "card" }
> = {
  kind: "card",
  questions: [
    {
      itemKey: "target_companies",
      kind: "companies",
      options: [
        {
          label: "Stripe",
          providerCompanyId: "stripe-com",
          recommended: true,
        },
        {
          label: "Plaid",
          providerCompanyId: "plaid-com",
          recommended: true,
        },
        { label: "Ramp", providerCompanyId: "ramp-com", recommended: true },
        { label: "Brex", providerCompanyId: "brex-com", recommended: false },
        {
          label: "Adyen",
          providerCompanyId: "adyen-com",
          recommended: false,
        },
      ],
      quantifier: "any",
      recommendedFrom: { section: "competitor", source: "company_brain" },
      required: false,
      text: "Which companies should I look at?",
    },
    {
      itemKey: "company_type",
      kind: "choice",
      options: [
        {
          answer: {
            any: false,
            description: null,
            fundingStages: ["series_b", "series_c"],
            highGrowth: null,
            industries: ["Fintech"],
            minTotalRaisedUsd: null,
          },
          label: "Fintech, Series B+",
          recommended: true,
        },
        {
          answer: {
            any: false,
            description: null,
            fundingStages: [],
            highGrowth: true,
            industries: [],
            minTotalRaisedUsd: 100_000_000,
          },
          label: "High-growth startups that raised $100M+",
          recommended: false,
        },
        {
          answer: {
            any: false,
            description: "Large public technology companies",
            fundingStages: ["ipo"],
            highGrowth: null,
            industries: [],
            minTotalRaisedUsd: null,
          },
          label: "Large public tech companies",
          recommended: false,
        },
        {
          answer: {
            any: true,
            description: null,
            fundingStages: [],
            highGrowth: null,
            industries: [],
            minTotalRaisedUsd: null,
          },
          label: "Any",
          recommended: false,
        },
      ],
      recommendedFrom: {
        citation: {
          ordinal: 2,
          roleBrainVersionId: chatFixtureIds.versionA1,
          section: "target_background",
        },
        section: "target_background",
        source: "role_brain",
      },
      required: false,
      text: "What kind of companies?",
    },
    {
      itemKey: "seniority",
      kind: "choice",
      options: [
        {
          answer: {
            any: false,
            leadsTeam: null,
            levels: [],
            maxYears: 5,
            minYears: 3,
          },
          label: "3-5 years",
          recommended: false,
        },
        {
          answer: {
            any: false,
            leadsTeam: null,
            levels: [],
            maxYears: 8,
            minYears: 5,
          },
          label: "5-8 years",
          recommended: true,
        },
        {
          answer: {
            any: false,
            leadsTeam: null,
            levels: [],
            maxYears: null,
            minYears: 8,
          },
          label: "8+ years",
          recommended: false,
        },
      ],
      recommendedFrom: { source: "job_description" },
      required: false,
      text: "How many years of experience?",
    },
  ],
  roleId: chatFixtureIds.roleA1,
  toolCallId: questionCardToolCallId,
  versionNumber: 2,
};

export const sourcingQuestionCardToolCallId = questionCardToolCallId;

export const companyLookupFixture: ToolResultData<"company_lookup_results"> = {
  companies: [
    {
      description: "Builds payments tools for finance teams.",
      domain: "ramp-synthetic.test",
      foundedYear: 2018,
      fundingTotalUsd: 4_700_000_000,
      headcount: 1_200,
      headquarters: { city: "Austin", country: "United States" },
      latestRound: {
        amountUsd: 300_000_000,
        date: "2025-03",
        name: "Series D",
      },
      name: "Ramp",
      providerCompanyId: "ramp-com",
    },
    {
      description: null,
      foundedYear: null,
      fundingTotalUsd: null,
      headcount: null,
      headquarters: null,
      latestRound: null,
      name: "Brex",
      providerCompanyId: "brex-com",
    },
  ],
  droppedCount: 1,
  query: "corporate card and spend management companies",
};

export const companyLookupEmptyFixture: ToolResultData<"company_lookup_results"> =
  { companies: [], droppedCount: 0, query: "no such kind of company" };

export const sourcingRunVerdictsFixture: ToolResultData<"sourcing_run_verdicts"> =
  {
    countedPeople: 12,
    countsAreSample: false,
    hiddenCount: 12,
    packId: chatFixtureIds.packA1,
    protectedRequirementCount: 1,
    requirements: [
      {
        id: "payments-infra",
        label: "Worked on payments infrastructure",
        met: 1,
        notEnoughEvidence: 2,
        notMet: 8,
        partly: 1,
      },
      {
        id: "led-team",
        label: "Has led a team of five or more",
        met: 0,
        notEnoughEvidence: 4,
        notMet: 3,
        partly: 5,
      },
    ],
    roleId: chatFixtureIds.roleA1,
    runNumber: 3,
  };

export const sourcingRunVerdictsSampleFixture: ToolResultData<"sourcing_run_verdicts"> =
  {
    ...sourcingRunVerdictsFixture,
    countedPeople: 2_000,
    countsAreSample: true,
    hiddenCount: 2_400,
    protectedRequirementCount: 0,
  };

export const sourcingRunVerdictsEmptyFixture: ToolResultData<"sourcing_run_verdicts"> =
  {
    ...sourcingRunVerdictsFixture,
    countedPeople: 0,
    hiddenCount: 0,
    requirements: [],
  };

export const roleDetailCompleteFixture: ToolResultData<"role_detail"> = {
  company: northwind,
  roleId: chatFixtureIds.roleA1,
  setup: {
    hiringManagerConfigured: true,
    jobDescription: { sourceKind: "url", versionId: chatFixtureIds.versionA1 },
    schedulingConfigured: true,
    slackChannelConfigured: true,
    weeklyApprovalTarget: 5,
  },
  status: "active",
  title: "Staff Engineer",
};

export const roleDetailIncompleteFixture: ToolResultData<"role_detail"> = {
  company: northwind,
  roleId: chatFixtureIds.roleA2,
  setup: {
    hiringManagerConfigured: false,
    jobDescription: null,
    schedulingConfigured: false,
    slackChannelConfigured: true,
    weeklyApprovalTarget: 3,
  },
  status: "draft",
  title: "Product Designer",
};

export const companyBrainFixture: ToolResultData<"company_brain"> = {
  company: northwind,
  contentState: "partial",
  itemCount: 4,
  items: [
    { section: "what_they_do", text: "Builds payments tools." },
    { section: "competitor", text: "Competes with Fabrikam Synthetic." },
  ],
  research: "idle",
  section: null,
  sections: [
    { coverage: "supported", itemCount: 1, section: "what_they_do" },
    { coverage: "supported", itemCount: 2, section: "competitor" },
    { coverage: "supported", itemCount: 1, section: "selling_point" },
    { coverage: "unknown", itemCount: 0, section: "talent_source" },
  ],
  truncated: false,
  versionNumber: 2,
};

export const companyBrainResearchingFixture: ToolResultData<"company_brain"> = {
  company: contoso,
  contentState: "absent",
  itemCount: 0,
  items: [],
  research: "processing",
  section: null,
  sections: [],
  truncated: false,
  versionNumber: null,
};

export const roleBriefFixture: ToolResultData<"role_brief"> = {
  company: northwind,
  companyBrain: {
    itemCount: 2,
    items: [{ section: "what_they_do", text: "Builds payments tools." }],
    truncated: false,
    versionNumber: 1,
  },
  jobDescription: {
    characterCount: 4200,
    sourceKind: "url",
    text: "Lead the payments platform.",
    truncated: false,
  },
  part: null,
  roleBrain: {
    itemCount: 12,
    items: [{ section: "must_have", text: "Led a payments team." }],
    state: "changed_since_approval",
    truncated: false,
    versionNumber: 3,
  },
  roleId: chatFixtureIds.roleA1,
  status: "active",
  title: "Staff Engineer",
};

export const roleBriefBareFixture: ToolResultData<"role_brief"> = {
  company: contoso,
  companyBrain: {
    itemCount: 0,
    items: [],
    truncated: false,
    versionNumber: null,
  },
  jobDescription: null,
  part: null,
  roleBrain: {
    itemCount: 0,
    items: [],
    state: "absent",
    truncated: false,
    versionNumber: null,
  },
  roleId: chatFixtureIds.roleB1,
  status: "draft",
  title: "Data Scientist",
};

export const sourcingPackListFixture: ToolResultData<"sourcing_pack_list"> = {
  packs: [
    {
      createdAt: "2026-11-12T09:00:00.000Z",
      matches: 0,
      nearMisses: 0,
      packId: chatFixtureIds.packA2,
      readable: false,
      runNumber: 3,
      source: "exa_search",
      status: "running",
      threadId: chatFixtureIds.threadA1,
      threadNumber: 1,
    },
    {
      createdAt: "2026-11-10T09:00:00.000Z",
      matches: 12,
      nearMisses: 7,
      packId: chatFixtureIds.packA1,
      readable: true,
      runNumber: 2,
      source: "crust_search",
      status: "completed",
      threadId: chatFixtureIds.threadA1,
      threadNumber: 1,
    },
  ],
  roleId: chatFixtureIds.roleA1,
  total: 2,
};

export const sourcingPackListEmptyFixture: ToolResultData<"sourcing_pack_list"> =
  { packs: [], roleId: chatFixtureIds.roleA1, total: 0 };

const packRequirements = [
  {
    id: "held-the-role",
    label: "Held the role for two years",
    protected: false,
  },
  { id: "payments", label: "Built a payments product", protected: false },
  { id: "early-career", label: "Early career builder", protected: true },
  { id: "ledger", label: "Owned a ledger or billing system", protected: false },
  { id: "scale", label: "Scaled a team past ten people", protected: false },
  { id: "regulated", label: "Worked in a regulated market", protected: false },
  { id: "series-b", label: "Joined before a Series B", protected: false },
  { id: "remote", label: "Led a remote team", protected: false },
];

function packCandidate(
  index: number,
  band: "match" | "near_miss",
  initials: string,
  verdict: "met" | "not_confirmed" | "short",
) {
  return {
    band,
    candidateId: chatFixtureIds.candidate(index),
    initials,
    personId: chatFixtureIds.person(index),
    verdicts: packRequirements.map(() => verdict),
  };
}

export const sourcingPackFixture: ToolResultData<"sourcing_pack"> = {
  createdAt: "2026-11-10T09:00:00.000Z",
  matchCandidates: [
    packCandidate(1, "match", "AL", "met"),
    packCandidate(2, "match", "GH", "met"),
    packCandidate(3, "match", "LT", "not_confirmed"),
    packCandidate(4, "match", "MM", "met"),
    packCandidate(5, "match", "JW", "met"),
    packCandidate(6, "match", "SB", "met"),
    packCandidate(7, "match", "RK", "met"),
  ],
  matches: 12,
  nearMissCandidates: [
    packCandidate(8, "near_miss", "DR", "short"),
    packCandidate(9, "near_miss", "KT", "short"),
  ],
  nearMisses: 2,
  packId: chatFixtureIds.packA1,
  requirements: packRequirements,
  roleId: chatFixtureIds.roleA1,
  runNumber: 2,
  status: "completed",
  threadId: chatFixtureIds.threadA1,
  threadNumber: 1,
};

export const sourcingPackMatchesOnlyFixture: ToolResultData<"sourcing_pack"> = {
  ...sourcingPackFixture,
  matchCandidates: sourcingPackFixture.matchCandidates.slice(0, 3),
  matches: 3,
  nearMissCandidates: [],
  nearMisses: 0,
  requirements: packRequirements.slice(0, 2),
  status: "evaluating",
};

export const sourcingPackEmptyFixture: ToolResultData<"sourcing_pack"> = {
  ...sourcingPackFixture,
  matchCandidates: [],
  matches: 0,
  nearMissCandidates: [],
  nearMisses: 0,
};

export const candidateProfileFixture: ToolResultData<"candidate_profile"> = {
  band: "near_miss",
  candidateId: chatFixtureIds.candidate(8),
  currentCompanyName: "Northwind Synthetic",
  currentTitle: "Staff Engineer",
  fullName: "Ada Synthetic",
  headline: "Builds ledgers",
  location: "London",
  monthsInCurrentRole: 19,
  packId: chatFixtureIds.packA1,
  personId: chatFixtureIds.person(8),
  requirements: [
    {
      explanation: null,
      id: "held-the-role",
      label: "Held the role for two years",
      protected: false,
      verdict: "met",
    },
    {
      explanation: "Built the ledger but not a payments product.",
      id: "payments",
      label: "Built a payments product",
      protected: false,
      verdict: "short",
    },
    {
      explanation: null,
      id: "early-career",
      label: "Early career builder",
      protected: true,
      verdict: "not_confirmed",
    },
  ],
  roleId: chatFixtureIds.roleA1,
  threadId: chatFixtureIds.threadA1,
  yearsOfExperience: 11,
};

export const candidateProfileBareFixture: ToolResultData<"candidate_profile"> =
  {
    ...candidateProfileFixture,
    currentCompanyName: null,
    currentTitle: null,
    headline: null,
    location: null,
    monthsInCurrentRole: null,
    requirements: [],
    yearsOfExperience: null,
  };

export const conflictFixture: ConflictRef = {
  currentLockVersion: "7",
  expectedLockVersion: "6",
  resourceId: chatFixtureIds.roleA1,
  resourceType: "role",
};

function toolCallId(kind: ToolResultKind): string {
  return `fixture-${kind}`;
}

export const sourcingRunProposalFixture: ToolResultData<"sourcing_run_proposal"> =
  {
    companyName: "Northwind Synthetic",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T12:30:00.000Z",
    proposalId: "00000000-0000-4000-8000-000000000e01",
    requestedMatchCount: 50,
    roleId: chatFixtureIds.roleA1,
    roleTitle: "Staff Engineer",
    thread: { number: 2, title: "Platform engineers in Toronto" },
    versionNumber: 4,
  };

export const sourcingRunProposalUntitledFixture: ToolResultData<"sourcing_run_proposal"> =
  {
    ...sourcingRunProposalFixture,
    thread: { number: 1, title: null },
  };

export const sourcingFindMoreProposalFixture: ToolResultData<"sourcing_find_more_proposal"> =
  {
    compensationPolicy: null,
    briefVersionNumber: 7,
    companyName: "Northwind Synthetic",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T12:30:00.000Z",
    pack: {
      matches: 12,
      nearMisses: 2,
      packId: chatFixtureIds.packA1,
      runNumber: 3,
      threadNumber: 2,
    },
    proposalId: "00000000-0000-4000-8000-000000000e02",
    requestedMatchCount: 50,
    roleId: chatFixtureIds.roleA1,
    roleTitle: "Staff Engineer",
  };

export const roleActivationProposalFixture: ToolResultData<"role_activation_proposal"> =
  {
    companyName: "Northwind Synthetic",
    expiresAt: "2026-11-13T12:30:00.000Z",
    proposalId: "00000000-0000-4000-8000-000000000e03",
    roleId: chatFixtureIds.roleA1,
    roleTitle: "Staff Engineer",
    timeZone: "America/Toronto",
    timeZoneSource: "role",
  };

export const roleActivationMemberZoneProposalFixture: ToolResultData<"role_activation_proposal"> =
  {
    ...roleActivationProposalFixture,
    timeZone: "Europe/London",
    timeZoneSource: "member",
  };

export const roleArchiveProposalFixture: ToolResultData<"role_archive_proposal"> =
  {
    companyName: "Northwind Synthetic",
    expiresAt: "2026-11-13T12:30:00.000Z",
    proposalId: "00000000-0000-4000-8000-000000000e04",
    roleId: chatFixtureIds.roleA1,
    roleStatus: "active",
    roleTitle: "Staff Engineer",
  };

export const companyCreateProposalFixture: ToolResultData<"company_create_proposal"> =
  {
    expiresAt: "2026-11-13T12:30:00.000Z",
    name: "Warp Synthetic",
    primaryDomain: "warp-synthetic.test",
    proposalId: "00000000-0000-4000-8000-000000000e51",
    trainingUse: "denied",
  };

export const companyCreateProposalNoDomainFixture: ToolResultData<"company_create_proposal"> =
  {
    ...companyCreateProposalFixture,
    primaryDomain: null,
    trainingUse: "allowed",
  };

/** Eight rejections, three confirmed in bulk, with every kind of reason. */
export const sourcingFeedbackFixture: ToolResultData<"sourcing_feedback"> = {
  brainReasons: [
    {
      counts: { agentBatch: 0, oneByOne: 1 },
      itemId: "00000000-0000-4000-8000-000000000e41",
      text: "No agency recruiters",
    },
  ],
  customCounts: { agentBatch: 0, oneByOne: 1 },
  decided: {
    approved: { agentBatch: 0, oneByOne: 4 },
    rejected: { agentBatch: 3, oneByOne: 5 },
  },
  packId: chatFixtureIds.packA1,
  roleId: chatFixtureIds.roleA1,
  runCount: 2,
  standardReasons: [
    {
      briefItem: "seniority",
      code: "too_senior",
      counts: { agentBatch: 3, oneByOne: 2 },
      direction: "lower",
    },
    {
      briefItem: "target_companies",
      code: "wrong_industry",
      counts: { agentBatch: 0, oneByOne: 1 },
      direction: null,
    },
  ],
};

/** Approved people and no rejections: nothing to refine from. */
export const sourcingFeedbackApprovalsOnlyFixture: ToolResultData<"sourcing_feedback"> =
  {
    ...sourcingFeedbackFixture,
    brainReasons: [],
    customCounts: { agentBatch: 0, oneByOne: 0 },
    decided: {
      approved: { agentBatch: 0, oneByOne: 4 },
      rejected: { agentBatch: 0, oneByOne: 0 },
    },
    standardReasons: [],
  };

/** No decisions at all: the card is the empty state. */
export const sourcingFeedbackEmptyFixture: ToolResultData<"sourcing_feedback"> =
  {
    ...sourcingFeedbackApprovalsOnlyFixture,
    decided: {
      approved: { agentBatch: 0, oneByOne: 0 },
      rejected: { agentBatch: 0, oneByOne: 0 },
    },
    runCount: 1,
  };

/** A search proposal that carries its prompt; the legacy one carries its brief and search lines. */
type SearchProposalWithPrompt = Extract<
  ToolResultData<"sourcing_search_proposal">,
  { prompt: unknown }
>;

type SearchPromptPart = readonly [
  source: "inferred" | "member" | "role_brain",
  text: string,
];

/** A prompt from its parts, with the ranges of the ones the Member did not write. */
function searchPrompt(parts: readonly SearchPromptPart[]) {
  let promptText = "";
  const additions: {
    end: number;
    source: "inferred" | "role_brain";
    start: number;
  }[] = [];
  for (const [source, text] of parts) {
    if (source !== "member") {
      additions.push({
        end: promptText.length + text.length,
        source,
        start: promptText.length,
      });
    }
    promptText += text;
  }
  return { additions, promptText };
}

/** A proposal whose prompt carries both marks: what the agent inferred and what the Role Brain said. */
export const sourcingSearchProposalFixture: SearchProposalWithPrompt = {
  companyName: "Northwind Synthetic",
  costCapMicroUsd: 2_500_000,
  expiresAt: "2026-11-13T12:30:00.000Z",
  proposalId: "00000000-0000-4000-8000-000000000e01",
  prompt: searchPrompt([
    ["member", "Senior platform engineers "],
    ["role_brain", "based in the US and open to remote work"],
    ["member", ", "],
    ["role_brain", "who have led a platform migration"],
    [
      "member",
      ", currently at companies like Globex Synthetic or Acme Synthetic ",
    ],
    ["inferred", "at high-growth startups that have raised $100M or more"],
    ["member", ", "],
    ["inferred", "with at least one role owning a production service"],
    ["member", "."],
  ]),
  requestedMatchCount: 50,
  roleId: chatFixtureIds.roleA1,
  roleTitle: "Staff Engineer",
};

/** The same Role's next proposal, after the Member asked to add a company and soften a requirement. */
export const sourcingSearchProposalRevisedFixture: SearchProposalWithPrompt = {
  ...sourcingSearchProposalFixture,
  expiresAt: "2026-11-13T12:35:00.000Z",
  proposalId: "00000000-0000-4000-8000-000000000e02",
  prompt: searchPrompt([
    ["member", "Senior platform engineers "],
    ["role_brain", "based in the US and open to remote work"],
    ["member", ", ideally "],
    ["role_brain", "who have led a platform migration"],
    [
      "member",
      ", currently at companies like Globex Synthetic, Acme Synthetic or Initech Synthetic ",
    ],
    ["inferred", "at high-growth startups that have raised $100M or more"],
    ["member", ", "],
    ["inferred", "with at least one role owning a production service"],
    ["member", "."],
  ]),
};

/** A proposal stored before it carried a prompt: its brief and search lines are not drawn. */
export const sourcingSearchProposalLegacyFixture: ToolResultData<"sourcing_search_proposal"> =
  {
    brief: {
      education: null,
      educationRequired: false,
      excludedCompanies: {
        any: true,
        description: null,
        names: [],
        quantifier: "any",
        total: 0,
      },
      location: {
        any: false,
        countryCodes: ["US"],
        places: [],
        relocationOk: null,
        workMode: "remote",
      },
      mustHaves: [],
      seniority: {
        any: false,
        leadsTeam: null,
        levels: ["senior"],
        maxYears: null,
        minYears: null,
      },
      targetCompanies: {
        any: true,
        description: null,
        names: [],
        quantifier: "any",
        total: 0,
      },
      versionNumber: 2,
    },
    companyName: "Northwind Synthetic",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T12:30:00.000Z",
    proposalId: "00000000-0000-4000-8000-000000000e03",
    requestedMatchCount: 50,
    roleId: chatFixtureIds.roleA1,
    roleTitle: "Staff Engineer",
    searches: [
      { numResults: 50, query: "senior platform engineers who work remotely" },
    ],
  };

const decisionPeople = [
  ["Priya Synthetic", "Vice President, Payments", "Northbridge Bank"],
  ["Marcus Example", "Director of Engineering", "Northbridge Bank"],
  ["Elena Sample", "Engineering Manager", "Meridian Capital"],
  ["Tomas Fixture", "Principal Engineer", "Meridian Capital"],
  ["Aisha Test", "Head of Platform", "First Harbor Bank"],
  ["Jonas Demo", "Senior Staff Engineer", "First Harbor Bank"],
  ["Mei Placeholder", "Associate Director", "Crown Trust"],
  ["Oscar Mock", "Technical Lead", "Crown Trust"],
  ["Lena Stub", "Software Architect", "Union Savings"],
  ["Ravi Sandbox", "Engineering Director", "Union Savings"],
  ["Nora Dummy", "VP Engineering", "Capital Reserve"],
  ["Ines Specimen", "Lead Engineer", "Capital Reserve"],
] as const;

/** A batch the agent proposes: rejecting twelve near misses from banks. */
export const candidateDecisionProposalFixture: ToolResultData<"candidate_decision_proposal"> =
  {
    companyName: "Northwind Synthetic",
    decision: "reject",
    expiresAt: "2026-11-13T12:30:00.000Z",
    items: decisionPeople.map(
      ([fullName, currentTitle, currentCompanyName], index) => ({
        band: "near_miss" as const,
        currentCompanyName,
        currentTitle,
        fullName,
        key: `00000000-0000-4000-8000-0000000d${String(index).padStart(2, "0")}`,
        personId: `00000000-0000-4000-8000-0000000f${String(index).padStart(2, "0")}`,
        resultId: `00000000-0000-4000-8000-0000000a${String(index).padStart(2, "0")}`,
        shortOn: index % 3 === 0 ? ["Payments depth"] : [],
      }),
    ),
    leftOut: { alreadyDecided: 2, notReviewable: 0, suppressed: 1 },
    packId: "00000000-0000-4000-8000-000000000d01",
    proposalId: "00000000-0000-4000-8000-000000000e10",
    reasonCodes: ["wrong_industry"],
    roleId: chatFixtureIds.roleA1,
    roleTitle: "Staff Engineer",
    runNumber: 2,
    truncated: false,
  };

/** Approving a few matches, with two catalogue reasons and nobody left out. */
export const candidateDecisionApprovalProposalFixture: ToolResultData<"candidate_decision_proposal"> =
  {
    ...candidateDecisionProposalFixture,
    decision: "approve",
    items: candidateDecisionProposalFixture.items
      .slice(0, 3)
      .map((item) => ({ ...item, band: "match" as const, shortOn: [] })),
    leftOut: { alreadyDecided: 0, notReviewable: 0, suppressed: 0 },
    proposalId: "00000000-0000-4000-8000-000000000e11",
    reasonCodes: ["strong_trajectory", "target_company_match"],
  };

/**
 * A finished call carrying `data`. `people` is what the conversation read
 * reported for the call's people; leave it out for a call streamed live, which
 * nobody has checked.
 */
export function okCall<K extends ToolResultKind>(
  kind: K,
  data: ToolResultData<K>,
  people?: Readonly<{
    checkedPersonIds: readonly string[];
    suppressedPersonIds: readonly string[];
  }>,
): ChatToolCall<K> {
  return {
    kind,
    state: { data, replayed: false, status: "ok" },
    ...people,
    toolCallId: toolCallId(kind),
  };
}

export function proposedCall<K extends ToolResultKind>(
  kind: K,
  data: ToolResultData<K>,
  proposalId = "00000000-0000-4000-8000-000000000e01",
): ChatToolCall<K> {
  return {
    kind,
    state: { data, proposalId, status: "proposed" },
    toolCallId: toolCallId(kind),
  };
}

/** The states that carry no data of a kind, so they fit any kind. */
export type DatalessState = Extract<
  ChatToolCallState<ToolResultKind>,
  {
    status:
      | "cancelled"
      | "conflict"
      | "redacted"
      | "refused"
      | "running"
      | "unavailable";
  }
>;

/** A call in a state that carries no data. */
export function stateCall(
  kind: ToolResultKind,
  state: DatalessState,
): AnyChatToolCall {
  // The state holds no `O`, so the same value is a valid state of every kind;
  // TypeScript cannot see that through the distributed union.
  return { kind, state, toolCallId: toolCallId(kind) } as AnyChatToolCall;
}

type DisplayOf<K extends ChatDisplayComponent["kind"]> = Extract<
  ChatDisplayComponent,
  { kind: K }
>;

export const displayTextFixture: DisplayOf<"text"> = {
  kind: "text",
  paragraphs: [
    "The Staff Engineer search is on track.",
    "Two candidates are waiting for your review. ([northwind.example.test](https://northwind.example.test/careers))",
  ],
};

export const displayFactListFixture: DisplayOf<"fact_list"> = {
  facts: [
    { label: "Stage", value: "Series B" },
    { label: "Headcount", value: "120 people" },
  ],
  kind: "fact_list",
  title: null,
};

export const displayCompanyListFixture: DisplayOf<"company_list"> = {
  companies: [
    {
      headcount: 120,
      name: "Provider Synthetic",
      note: "Spend management for finance teams.",
      providerCompanyId: "provider-synthetic-1",
    },
    {
      headcount: null,
      name: "Another Synthetic",
      note: null,
      providerCompanyId: "provider-synthetic-2",
    },
  ],
  kind: "company_list",
  title: null,
};

export const displaySuggestedActionsFixture: DisplayOf<"suggested_actions"> = {
  actions: [
    {
      id: "narrow",
      label: "Narrow to Series B",
      message: "Narrow to Series B",
    },
    {
      id: "more",
      label: "Show more companies",
      message: "Show more companies",
    },
  ],
  kind: "suggested_actions",
};
