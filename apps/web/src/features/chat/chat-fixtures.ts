import type {
  ConflictRef,
  ToolResultData,
  ToolResultKind,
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
  roleB1: "00000000-0000-4000-8000-000000000c03",
  versionA1: "00000000-0000-4000-8000-000000000d01",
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

export const conflictFixture: ConflictRef = {
  currentLockVersion: "7",
  expectedLockVersion: "6",
  resourceId: chatFixtureIds.roleA1,
  resourceType: "role",
};

function toolCallId(kind: ToolResultKind): string {
  return `fixture-${kind}`;
}

/** A finished call carrying `data`. */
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

export function okCall<K extends ToolResultKind>(
  kind: K,
  data: ToolResultData<K>,
): ChatToolCall<K> {
  return {
    kind,
    state: { data, replayed: false, status: "ok" },
    toolCallId: toolCallId(kind),
  };
}

export function proposedCall<K extends ToolResultKind>(
  kind: K,
  data: ToolResultData<K>,
): ChatToolCall<K> {
  return {
    kind,
    state: {
      data,
      proposalId: "00000000-0000-4000-8000-000000000e01",
      status: "proposed",
    },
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
