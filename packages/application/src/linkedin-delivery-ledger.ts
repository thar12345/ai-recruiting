/** Restrictive delivery history only. No return value is a dispatch permit,
 * credential, action reservation or proof that a candidate was contacted. */
export type LinkedInDeliveryOperation = "import" | "start";
export type LinkedInStageParticipation = Readonly<{
  participationId: string;
  enrollmentId: string;
  stageId: string;
  companyId: string;
  roleId: string;
  versionId: string;
  reviewId: string;
  senderContextId: string;
  senderAccountId: string;
  physicalSenderId: string;
  providerConnectionId: string;
  workspaceId: string;
  providerAccountId: string;
  profileUrl: string;
  renderingFingerprint: string;
  providerListId: string | null;
  providerCampaignId: string | null;
  campaignLeadId: string | null;
  memberId: string | null;
}>;
export type LinkedInDeliveryEffectSubject = Readonly<{
  subjectId: string;
  stageId: string;
  operation: LinkedInDeliveryOperation;
  participationIds: readonly string[];
  scopeFingerprint: string;
  requestFingerprint: string;
  revision: number;
  possibleDispatchAt: string | null;
  acknowledgedAt: string | null;
  unknownAt: string | null;
}>;
export type LinkedInDeliveryEvidence =
  | Readonly<{ kind: "dispatch_risk"; observedAt: string }>
  | Readonly<{
      kind: "acknowledgment";
      observedAt: string;
      providerCampaignId: string;
    }>
  | Readonly<{
      kind: "membership";
      observedAt: string;
      participationId: string;
      providerCampaignId: string;
      providerAccountId: string;
      profileUrl: string;
      campaignLeadId: string;
      memberId: string;
    }>
  | Readonly<{
      kind: "unknown";
      observedAt: string;
      reasonCode:
        | "mutation_unresolved"
        | "read_unavailable"
        | "scope_mismatch"
        | "membership_conflict";
    }>;
export type LinkedInDeliveryControlTarget = LinkedInStageParticipation &
  Readonly<{
    state: "not_attempted" | "possible_import" | "membership_observed";
    subjects: readonly LinkedInDeliveryEffectSubject[];
  }>;
export interface LinkedInDeliveryLedgerPort {
  ensureLinkedInStageParticipation(
    command: Readonly<{
      enrollmentId: string;
      stageId: string;
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "created" | "replayed";
        participation: LinkedInStageParticipation;
      }>
    | Readonly<{ outcome: "not_found" | "conflict" | "invalid_request" }>
  >;
  ensureLinkedInDeliveryEffectSubject(
    command: Readonly<{
      operation: LinkedInDeliveryOperation;
      stageId: string;
      participationIds: readonly string[];
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "created" | "replayed";
        subject: LinkedInDeliveryEffectSubject;
      }>
    | Readonly<{ outcome: "not_ready" | "conflict" | "invalid_request" }>
  >;
  recordLinkedInDeliveryEffectEvidence(
    command: Readonly<{
      subjectId: string;
      expectedRevision: number;
      evidence: LinkedInDeliveryEvidence;
    }>,
  ): Promise<
    Readonly<{
      outcome:
        "recorded" | "replayed" | "stale" | "conflict" | "invalid_request";
      revision: number | null;
    }>
  >;
  /** More than 1,000 matching retained participations returns incomplete, never
   * a partial control inventory disguised as complete. No target is dropped
   * because its account, workspace, Role or campaign is currently unavailable. */
  loadLinkedInDeliveryControlTargets(
    command: Readonly<{
      roleId: string;
      enrollmentId: string | null;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        targets: readonly LinkedInDeliveryControlTarget[];
      }>
    | Readonly<{ outcome: "not_found" | "invalid_request" | "incomplete" }>
  >;
}
