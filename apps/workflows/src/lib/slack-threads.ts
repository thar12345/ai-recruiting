import type {
  SlackDecisionCardComposer,
  SlackDecisionCardPorts,
  SlackSubmissionPorts,
  SlackThreadStore,
} from "@provena/application";
import {
  composeDecidedCard,
  composeDecisionThreadLine,
} from "@provena/integrations/slack/compose";
const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export const slackDecisionCardComposer: SlackDecisionCardComposer = {
  card: (state, decision, deciderUserId) =>
    composeDecidedCard(
      {
        candidateName: state.candidateName,
        presentation: state.presentation ?? null,
        cplFirstName: state.cplFirstName,
        headline: state.headline,
        linkedinUrl: state.linkedinUrl,
        note: state.noteText,
        roleTitle: state.roleTitle,
      },
      {
        kind: decision.decision,
        byUserId: deciderUserId,
        decidedOn: date.format(new Date(decision.occurredAt)),
        reasonLabels: decision.reasonLabels,
      },
    ),
  notice: (state, decision) =>
    composeDecisionThreadLine({
      decision: decision.decision,
      cplFirstName: state.cplFirstName,
    }),
};
export function createSlackThreadRuntime(
  submission: SlackSubmissionPorts,
  store: SlackSubmissionPorts["store"] & SlackThreadStore,
): SlackDecisionCardPorts {
  return { ...submission, store, decisionComposer: slackDecisionCardComposer };
}
