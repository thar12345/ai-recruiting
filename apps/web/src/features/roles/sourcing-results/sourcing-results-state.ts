export type SourcingResultExclusionReason =
  | "company_suppressed"
  | "existing_candidacy"
  | "identity_conflict"
  | "recent_contact_other_role";

export type SourcingResultReviewability =
  "not_reviewable" | "reviewable" | "suppressed";

export type SourcingRecentContactView = Readonly<{
  channel: "email" | "linkedin";
  checkedAt: string;
  contactSafetyCheckId: string;
  messageId: string;
  otherRoleId: string;
  sentAt: string;
  windowDays: 90;
}>;

export type SourcingOverrideBindingView = Readonly<{
  contactSafetyCheckId: string;
  expectedStateToken: string;
  recentMessageId: string;
}>;

export type SourcingIdentityConflictView = Readonly<{
  displayName: string | null;
  id: string;
  providerOrdinal: number;
}>;

export type SourcingSurfaceResultView = Readonly<{
  candidacyId: string | null;
  companyId: string;
  currentCompany: string | null;
  currentReviewability: SourcingResultReviewability;
  currentSuppressed: boolean;
  currentTitle: string | null;
  displayName: string;
  exclusionReason: SourcingResultExclusionReason | null;
  headline: string | null;
  immutableEligibility:
    "duplicate" | "eligible" | "error" | "recent_contact" | "suppressed";
  location: string | null;
  override: SourcingOverrideBindingView | null;
  personId: string;
  recentContact: SourcingRecentContactView | null;
  resultId: string;
  roleId: string;
  runId: string;
}>;

export type SourcingResultsPanelState = Readonly<{
  counts: Readonly<{
    excluded: number;
    reviewable: number;
    total: number;
  }>;
  identityConflicts: readonly SourcingIdentityConflictView[];
  results: readonly SourcingSurfaceResultView[];
  roleId: string;
  run: Readonly<{
    id: string;
    isLatest: boolean;
    number: number;
    status: string;
  }> | null;
}>;

export type SourcingResultsSlotState =
  | Readonly<{ panel: SourcingResultsPanelState; status: "loaded" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>
  | Readonly<{ status: "not_found" }>;

export type SourcingOverrideActionErrorCode =
  | "active_run"
  | "budget_unavailable"
  | "conflict"
  | "forbidden"
  | "inactive"
  | "invalid"
  | "not_latest"
  | "not_found"
  | "suppressed"
  | "unavailable";

export type SourcingOverrideActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: SourcingOverrideActionErrorCode;
      correlationId: string;
      status: "error";
    }>
  | Readonly<{
      outcome: "confirmed" | "replayed";
      resultId: string;
      status: "success";
    }>;

export const idleSourcingOverrideActionState = Object.freeze({
  status: "idle" as const,
});
