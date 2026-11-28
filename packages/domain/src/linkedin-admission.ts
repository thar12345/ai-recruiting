import {
  renderLinkedInSequenceCopy,
  type LinkedInSequenceCopy,
  type LinkedInSequenceValues,
} from "./linkedin-sequence.ts";

export type LinkedInAdmissionInputs = Readonly<{
  activated: boolean;
  roleActive: boolean;
  reviewed: boolean;
  senderReady: boolean;
  enrichmentComplete: boolean;
  linkedinOnly: boolean;
  hasVerifiedPersonalEmail: boolean;
  hasProfile: boolean;
  suppressed: boolean;
  replied: boolean;
  priorRoleContact: boolean;
  conflictingOwner: boolean;
  uncertainOutcome: boolean;
  hasEmailOutreach: boolean;
  senderProfileConflict: boolean;
  copy: LinkedInSequenceCopy;
  values: LinkedInSequenceValues;
}>;

/** Evaluate canonical admission facts without changing enrichment routing or
 * treating a reservation as evidence of contact. SQL repeats these checks under
 * the shared company/person safety locks before committing enrollment intent.
 */
export function evaluateLinkedInAdmission(inputs: LinkedInAdmissionInputs) {
  if (!inputs.activated)
    return { eligible: false, reason: "not_activated" } as const;
  if (!inputs.roleActive)
    return { eligible: false, reason: "role_unavailable" } as const;
  if (!inputs.reviewed)
    return { eligible: false, reason: "review_required" } as const;
  if (!inputs.senderReady)
    return { eligible: false, reason: "sender_unavailable" } as const;
  if (!inputs.enrichmentComplete)
    return { eligible: false, reason: "enrichment_incomplete" } as const;
  if (!inputs.linkedinOnly)
    return { eligible: false, reason: "not_linkedin_only" } as const;
  if (inputs.hasVerifiedPersonalEmail)
    return { eligible: false, reason: "personal_email_available" } as const;
  if (!inputs.hasProfile)
    return { eligible: false, reason: "profile_unavailable" } as const;
  if (inputs.suppressed)
    return { eligible: false, reason: "suppressed" } as const;
  if (inputs.replied) return { eligible: false, reason: "replied" } as const;
  if (inputs.hasEmailOutreach)
    return { eligible: false, reason: "email_outreach_exists" } as const;
  if (inputs.priorRoleContact)
    return { eligible: false, reason: "prior_role_contact" } as const;
  if (inputs.conflictingOwner)
    return { eligible: false, reason: "concurrent_outreach" } as const;
  if (inputs.uncertainOutcome)
    return { eligible: false, reason: "outcome_uncertain" } as const;
  if (inputs.senderProfileConflict)
    return { eligible: false, reason: "sender_profile_conflict" } as const;
  const rendered = renderLinkedInSequenceCopy(inputs.copy, inputs.values);
  if (!rendered.ok)
    return { eligible: false, reason: "rendering_invalid" } as const;
  return { eligible: true, copy: rendered.copy } as const;
}
