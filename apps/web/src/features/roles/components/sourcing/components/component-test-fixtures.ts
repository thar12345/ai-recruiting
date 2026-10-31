import type {
  SourcingChatTurnView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { soleThreadView } from "@/test/sourcing-thread-view";

export const roleId = "11111111-1111-4111-8111-111111111111";
export const versionId = "22222222-2222-4222-8222-222222222222";
export const runId = "55555555-5555-4555-8555-555555555555";

export function workspaceView(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
  return Object.freeze({
    ...soleThreadView,
    activation: Object.freeze({
      roleLockVersion: "4",
      roleStatus: "active" as const,
      status: "ready" as const,
      timeZone: "America/Toronto",
    }),
    brainApproved: true,
    currentVersionId: versionId,
    hasActiveTurn: false,
    latestRun: null,
    lockVersion: "2",
    roleId,
    runActive: false,
    turns: Object.freeze([]),
    versionMeta: null,
    ...overrides,
  });
}

export function turnView(
  overrides: Partial<SourcingChatTurnView> = {},
): SourcingChatTurnView {
  return Object.freeze({
    agentReply: null,
    answers: null,
    assumptions: [],
    components: [],
    costMicroUsd: 0,
    createdAt: "2026-10-31T00:00:00.000Z",
    envelopeVersion: 6,
    estimate: null,
    errorCode: null,
    id: "33333333-3333-4333-8333-333333333333",
    intent: "answer",
    isActive: false,
    isSystem: false,
    memberMessage: "Find founding AEs",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    proposalNumber: null,
    proposalState: null,
    questions: null,
    resultVersionId: null,
    runStatus: null,
    searchStartable: false,
    status: "succeeded",
    webSources: [],
    ...overrides,
  });
}
