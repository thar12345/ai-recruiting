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
  slackBrainPassReasonPrefix,
  slackFixedPassReasonLabels,
  slackFixedPassReasons,
} from "@provena/domain";

import {
  bold,
  checkboxInput,
  escapeMarkdown,
  noteInput,
  optionLabel,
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

/**
 * Slack allows ten options on a checkbox element. The fixed five and the
 * standing pick always fit; the Role Brain's anti-patterns take the rest,
 * in the order the Brain lists them.
 */
export const maximumSlackCheckboxOptions = 10;
const reservedPassOptions = slackFixedPassReasons.length + 1;
export const maximumBrainAntiPatternOptions =
  maximumSlackCheckboxOptions - reservedPassOptions;

export type BrainAntiPatternOption = Readonly<{
  itemId: string;
  label: string;
}>;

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

/** Brain anti-patterns first, the fixed five, and the standing pick last. */
export function composePassReasonOptions(
  brainAntiPatterns: readonly BrainAntiPatternOption[],
): readonly SlackCheckboxOption[] {
  return [
    ...brainAntiPatterns
      .slice(0, maximumBrainAntiPatternOptions)
      .map((antiPattern) => ({
        text: optionLabel(antiPattern.label),
        value: `${slackBrainPassReasonPrefix}${antiPattern.itemId}`,
      })),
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
    brainAntiPatterns: readonly BrainAntiPatternOption[];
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
        composePassReasonOptions(input.brainAntiPatterns),
      ),
      noteInput(
        slackPassNoteBlockId,
        slackPassNoteActionId,
        slackWindowCopy.passNoteLabel,
      ),
    ],
  });
}
