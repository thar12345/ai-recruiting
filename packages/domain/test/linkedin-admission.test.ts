import { describe, expect, it } from "vitest";
import {
  evaluateLinkedInAdmission,
  type LinkedInAdmissionInputs,
} from "../src/linkedin-admission.ts";
const eligible: LinkedInAdmissionInputs = {
  activated: true,
  roleActive: true,
  reviewed: true,
  senderReady: true,
  enrichmentComplete: true,
  linkedinOnly: true,
  hasVerifiedPersonalEmail: false,
  hasProfile: true,
  suppressed: false,
  replied: false,
  priorRoleContact: false,
  conflictingOwner: false,
  uncertainOutcome: false,
  hasEmailOutreach: false,
  senderProfileConflict: false,
  copy: {
    connectionNote: "Hi {first_name}",
    recruitingMessage: "I am {sender_first_name}",
  },
  values: { "{first_name}": "Ada", "{sender_first_name}": "Taylor" },
};
describe("LinkedIn candidate admission", () => {
  it("renders only reviewed copy with pinned candidate and manager values", () => {
    expect(evaluateLinkedInAdmission(eligible)).toEqual({
      eligible: true,
      copy: { connectionNote: "Hi Ada", recruitingMessage: "I am Taylor" },
    });
  });
  it.each([
    [{ activated: false }, "not_activated"],
    [{ roleActive: false }, "role_unavailable"],
    [{ reviewed: false }, "review_required"],
    [{ senderReady: false }, "sender_unavailable"],
    [{ enrichmentComplete: false }, "enrichment_incomplete"],
    [{ linkedinOnly: false }, "not_linkedin_only"],
    [{ hasVerifiedPersonalEmail: true }, "personal_email_available"],
    [{ hasProfile: false }, "profile_unavailable"],
    [{ suppressed: true }, "suppressed"],
    [{ replied: true }, "replied"],
    [{ hasEmailOutreach: true }, "email_outreach_exists"],
    [{ priorRoleContact: true }, "prior_role_contact"],
    [{ conflictingOwner: true }, "concurrent_outreach"],
    [{ uncertainOutcome: true }, "outcome_uncertain"],
    [{ senderProfileConflict: true }, "sender_profile_conflict"],
  ] as const)("holds admission for %j", (facts, reason) => {
    expect(evaluateLinkedInAdmission({ ...eligible, ...facts })).toEqual({
      eligible: false,
      reason,
    });
  });
  it("does not require unused first-name or title metadata", () => {
    expect(
      evaluateLinkedInAdmission({
        ...eligible,
        copy: { connectionNote: "Hello", recruitingMessage: "About this role" },
        values: {},
      }).eligible,
    ).toBe(true);
  });
  it("refuses referenced missing metadata without a fallback", () => {
    expect(evaluateLinkedInAdmission({ ...eligible, values: {} })).toEqual({
      eligible: false,
      reason: "rendering_invalid",
    });
  });
  it("refuses expanded messages beyond actual configuration bounds", () => {
    expect(
      evaluateLinkedInAdmission({
        ...eligible,
        values: {
          "{first_name}": "x".repeat(301),
          "{sender_first_name}": "Taylor",
        },
      }),
    ).toEqual({ eligible: false, reason: "rendering_invalid" });
  });
});
