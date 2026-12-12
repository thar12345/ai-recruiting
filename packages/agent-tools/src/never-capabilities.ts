/**
 * Application exports an agent tool must never import. A tool is a Member's
 * delegate, so it cannot administer Members, hold sending authority or record a
 * client's Slack decision, nor change a decision a Member already made.
 * `eslint.config.mjs` repeats this list literally and
 * `scripts/architecture/verify-boundaries.ts` fails when the two differ.
 * Runtime gate and credential settings are not application functions: they are
 * kept out by banning `@provena/config`.
 */
export const agentToolNeverCapabilities = Object.freeze([
  "listActiveAllowlistMembers",
  "addAllowlistMember",
  "revokeAllowlistMember",
  "MemberAdministrationPort",
  "admitSendingReleaseEffect",
  "requiresSendingReleaseEffectAdmission",
  "SendingReleaseEffectAdmissionPort",
  "parseAuthorizeSlackActionInput",
  "parseAuthorizeSlackActionResult",
  "parseRecordSubmissionDecisionInput",
  "parseRecordSubmissionDecisionResult",
  "parseRecordSubmissionDecisionCorrectionInput",
  "parseRecordSubmissionDecisionCorrectionResult",
  "SlackDecisionIngressPort",
  "SlackDecisionCorrectionPort",
  "updateSubmissionDecisionCard",
  "switchReviewedCandidateToApproved",
  "switchReviewedCandidateToRejected",
  "loadCandidateDecisionSwitches",
  "CandidateDecisionSwitchPort",
] as const);
