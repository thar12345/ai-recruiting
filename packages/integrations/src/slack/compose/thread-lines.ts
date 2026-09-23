import type { SlackDecisionKind } from "@provena/domain";

/**
 * The one line posted into the card's thread after a decision, so the
 * channel's history says what happened even after the card is edited.
 */
export const slackThreadLineCopy = Object.freeze({
  approved: (cplFirstName: string) =>
    `Approved. ${cplFirstName} will send the intro from here.`,
  passed: "Passed. Thank you, the reason is recorded.",
  withdrawn: "Withdrawn by Provena. No action needed.",
});

export function composeDecisionThreadLine(
  input: Readonly<{ decision: SlackDecisionKind; cplFirstName: string }>,
): string {
  return input.decision === "approve"
    ? slackThreadLineCopy.approved(input.cplFirstName)
    : slackThreadLineCopy.passed;
}

export function composeWithdrawnThreadLine(): string {
  return slackThreadLineCopy.withdrawn;
}
