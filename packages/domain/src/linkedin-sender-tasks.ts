/**
 * The tasks a LinkedIn sender incident raises for a CPL. They are a separate
 * family from `slackTaskKinds`: a LinkedIn task never reaches a Slack task
 * door or parser, and a Slack kind never names a LinkedIn task.
 *
 * Only a definite disconnect opens an incident, so there is one kind. A task
 * reports the incident; it never grants sending authority, clears a hold or
 * changes the sender, and dismissing it does not resolve the incident.
 */
export const linkedInSenderTaskKinds = Object.freeze([
  "linkedin_sender_disconnected",
] as const);

export type LinkedInSenderTaskKind = (typeof linkedInSenderTaskKinds)[number];

export function isLinkedInSenderTaskKind(
  value: string,
): value is LinkedInSenderTaskKind {
  return (linkedInSenderTaskKinds as readonly string[]).includes(value);
}
