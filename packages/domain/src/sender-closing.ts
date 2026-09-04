/**
 * How every Provena message ends.
 *
 * The provider can append an account signature to what it sends, and for a
 * while a mailbox stored one. That put the closing outside the copy: the body
 * already ended on the sender's name, and the appended sentence said it again.
 * Provena composes the closing itself instead, out of facts the body cannot
 * carry — who the person is, and which Company they are at.
 *
 * The shape is a contract rather than a per-draft decision, so the preview a
 * CPL approves and the message a candidate receives cannot differ:
 *
 *     Sarah Chen
 *     Head of Talent @ Warp
 *
 * Provena supplies no closing word. No "Best," or "Thanks," is composed: the
 * drafting writes the body and knows its tone, a formal closing reads stiff on
 * a short follow-up, and the step-one copy already ends on a question followed
 * by the sender's name alone. If a closing word is ever wanted it belongs in
 * the drafting prompt, where it stays a copy decision rather than a code
 * change.
 */

const whitespaceRun = /\s+/gu;

/**
 * What sits between the title and the Company. A literal `@`: if a Company name
 * ever contains one, that is the operator's own text and is left alone.
 */
const titleCompanySeparator = "@";

export type SenderClosingInput = Readonly<{
  companyName: string;
  firstName: string;
  lastName: string;
  title: string;
}>;

function collapsed(value: string): string {
  return value.replaceAll(whitespaceRun, " ").trim();
}

/**
 * Compose the closing for one mailbox at one Company.
 *
 * Every part is required and non-blank by the time it arrives:
 * `app.sending_inboxes` checks the name and title columns, the three sending
 * commands refuse a blank one by name, and the dialog schema refuses it before
 * either. So this never branches on absence — both lines are always present —
 * and a blank part is a validation failure upstream rather than a shape the
 * closing accommodates.
 *
 * `companyName` is passed in rather than read: the Company is reachable from
 * the mailbox through its sending domain, and resolving it here would put
 * persistence in the domain layer.
 *
 * Whitespace is collapsed so a title typed with a stray double space, or
 * pasted with a line break in it, does not reach a candidate that way.
 */
export function composeSenderClosing(input: SenderClosingInput): string {
  const nameLine = `${collapsed(input.firstName)} ${collapsed(input.lastName)}`;
  const titleLine = `${collapsed(input.title)} ${titleCompanySeparator} ${collapsed(input.companyName)}`;
  return `${nameLine}\n${titleLine}`;
}
