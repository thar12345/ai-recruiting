import {
  slackApproveModalCallbackId,
  slackApproveNoteActionId,
  slackApproveNoteBlockId,
  slackPassModalCallbackId,
  slackPassNoteActionId,
  slackPassNoteBlockId,
  slackPassReasonsActionId,
  slackPassReasonsBlockId,
} from "@provena/contracts";
import {
  slackAlreadyKnownPassReason,
  slackAlreadyKnownPassReasonLabel,
  slackFixedPassReasonLabels,
  slackFixedPassReasons,
} from "@provena/domain";

import {
  bold,
  checkboxInput,
  escapeMarkdown,
  noteInput,
  plainText,
  section,
  type SlackCheckboxOption,
  type SlackModalView,
} from "./block-kit.ts";

/**
 * The two windows a button opens. `private_metadata` carries the signed
 * action reference from the button that opened the window, so a submission
 * names the exact submission it decides without trusting anything else in
 * the view.
 */
export const slackWindowCopy = Object.freeze({
  cancel: "Cancel",
  approveTitle: "Approve intro",
  approveSubmit: "Approve",
  approveQuestion: (
    candidateName: string,
    roleTitle: string,
    cplFirstName: string | null,
  ) =>
    `Approve an intro to ${candidateName} for ${roleTitle}? ${cplFirstName === null ? "Provena" : `${cplFirstName} at Provena`} will send it.`,
  approveNoteLabel: (cplFirstName: string | null) =>
    `Note for ${cplFirstName ?? "Provena"} (optional)`,
  passTitle: "Pass",
  passSubmit: "Pass",
  passQuestion: (candidateName: string) =>
    `Passing on ${candidateName}. Tell us why, so the next candidates are closer.`,
  passReasonsLabel: "Reasons",
  passNoteLabel: "Anything else (optional)",
  emptyPassError: "Pick a reason or tell us why below.",
  invalidInputError: "Please check this field and try again.",
});

export function composeApproveView(
  reference: string,
  input: Readonly<{
    candidateName: string;
    roleTitle: string;
    cplFirstName: string | null;
  }>,
): SlackModalView {
  return Object.freeze({
    type: "modal",
    callback_id: slackApproveModalCallbackId,
    private_metadata: reference,
    title: plainText(slackWindowCopy.approveTitle),
    submit: plainText(slackWindowCopy.approveSubmit),
    close: plainText(slackWindowCopy.cancel),
    blocks: [
      section(
        slackWindowCopy.approveQuestion(
          bold(input.candidateName),
          escapeMarkdown(input.roleTitle),
          input.cplFirstName === null
            ? null
            : escapeMarkdown(input.cplFirstName),
        ),
      ),
      noteInput(
        slackApproveNoteBlockId,
        slackApproveNoteActionId,
        slackWindowCopy.approveNoteLabel(input.cplFirstName),
      ),
    ],
  });
}

/** Standard Pass reasons, followed by the already-known option. */
export function composePassReasonOptions(): readonly SlackCheckboxOption[] {
  return [
    ...slackFixedPassReasons.map((code) => ({
      text: plainText(slackFixedPassReasonLabels[code]),
      value: code,
    })),
    {
      text: plainText(slackAlreadyKnownPassReasonLabel),
      value: slackAlreadyKnownPassReason,
    },
  ];
}

export function composePassView(
  reference: string,
  input: Readonly<{
    candidateName: string;
  }>,
): SlackModalView {
  return Object.freeze({
    type: "modal",
    callback_id: slackPassModalCallbackId,
    private_metadata: reference,
    title: plainText(slackWindowCopy.passTitle),
    submit: plainText(slackWindowCopy.passSubmit),
    close: plainText(slackWindowCopy.cancel),
    blocks: [
      section(slackWindowCopy.passQuestion(bold(input.candidateName))),
      checkboxInput(
        slackPassReasonsBlockId,
        slackPassReasonsActionId,
        slackWindowCopy.passReasonsLabel,
        composePassReasonOptions(),
      ),
      noteInput(
        slackPassNoteBlockId,
        slackPassNoteActionId,
        slackWindowCopy.passNoteLabel,
      ),
    ],
  });
}
