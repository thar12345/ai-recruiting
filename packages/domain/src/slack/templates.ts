/**
 * The two messages a CPL sends by hand once a card has a decision or has
 * waited too long: the chase to the hiring manager and the intro to the
 * candidate.
 *
 * Both are fixed templates rather than drafted copy. A chase and an intro say
 * the same thing every time, and a CPL copies them from the task into Slack
 * or an email, so every placeholder is a fact the task already carries. Dates
 * arrive formatted: the domain does not know the reader's locale.
 */

export type SlackChaseMessageInput = Readonly<{
  hmFirstName: string;
  candidateName: string;
  /** Already formatted for the reader, for example "18 September 2026". */
  date: string;
}>;

export function composeChaseMessage(input: SlackChaseMessageInput): string {
  return `Hi ${input.hmFirstName}, ${input.candidateName} has been waiting for a decision since ${input.date}. Could you take a look when you get a moment?`;
}

export type SlackIntroMessageInput = Readonly<{
  candidateFirstName: string;
  company: string;
  schedulingLink: string;
  cplFirstName: string;
}>;

export function composeIntroMessage(input: SlackIntroMessageInput): string {
  return `Hi ${input.candidateFirstName}, good news — ${input.company} would like to meet you. You can pick a time that suits you here: ${input.schedulingLink}. Looking forward to it, ${input.cplFirstName}`;
}
