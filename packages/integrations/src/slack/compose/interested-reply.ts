import type { InterestedReplyAlertContent } from "@provena/application";

import {
  bold,
  context,
  escapeMarkdown,
  literalTextBlock,
  section,
  type SlackBlock,
} from "./block-kit.ts";
import { slackMailClientEmailText } from "./email-text.ts";

export type InterestedReplyAlertMessage = Readonly<{
  text: string;
  blocks: readonly SlackBlock[];
}>;

/**
 * One literal block stays well inside Slack's message limits; the Triage link
 * carries the rest of a longer reply.
 */
export const interestedReplyAlertReplyLimit = 2400;

export const interestedReplyAlertCopy = Object.freeze({
  heading: "Interested reply",
  openInTriage: "Open in Triage",
  nameUnavailable: "Name unavailable",
  noLinkedin: "No LinkedIn on file",
  linkedin: "LinkedIn",
  companyUnavailable: "Company unavailable",
  roleUnavailable: "Role unavailable",
  step: (position: number, count: number) =>
    `Replied to Step ${position} of ${count}`,
  stepUnattributed: "Sequence step not attributed",
  replyUnavailable:
    "The reply text is unavailable. Open the thread in Triage to read it.",
  truncated: "… Reply shortened. Open the thread in Triage for the rest.",
  fallback: (name: string, role: string, company: string) =>
    `Interested reply from ${name} · ${role} at ${company}`,
});

/** `>` or `|` would end a Slack link early, so both are percent-encoded. */
function linkAddress(url: string): string {
  return url.replaceAll(">", "%3E").replaceAll("|", "%7C");
}

function link(url: string, label: string): string {
  return `<${linkAddress(url)}|${escapeMarkdown(label)}>`;
}

function truncate(text: string): string {
  const characters = [...text];
  if (characters.length <= interestedReplyAlertReplyLimit) return text;
  const head = characters.slice(0, interestedReplyAlertReplyLimit).join("");
  const boundary = head.match(/\s+\S*$/u)?.index;
  const cut =
    boundary !== undefined && boundary > head.length / 2
      ? head.slice(0, boundary)
      : head;
  return `${cut}\n\n${interestedReplyAlertCopy.truncated}`;
}

/** Keeps every field inside one section's 3,000-character limit. */
function clip(value: string): string {
  return [...value].slice(0, 300).join("");
}

function stepLine(step: InterestedReplyAlertContent["step"]): string {
  return step === null
    ? interestedReplyAlertCopy.stepUnattributed
    : interestedReplyAlertCopy.step(step.position, step.count);
}

/**
 * The internal alert for the Provena team. Every value from the database is
 * escaped before it enters mrkdwn, and the reply itself is a literal rich
 * text element, so nothing a candidate wrote can mention anyone, create a link
 * or add markup. The reply is cut to its new text with the Triage quote rule.
 */
export function composeInterestedReplyAlert(
  content: InterestedReplyAlertContent,
  triageThreadUrl: string,
): InterestedReplyAlertMessage {
  const name = clip(
    content.candidateName ?? interestedReplyAlertCopy.nameUnavailable,
  );
  const company = clip(
    content.companyName ?? interestedReplyAlertCopy.companyUnavailable,
  );
  const role = clip(
    content.roleTitle ?? interestedReplyAlertCopy.roleUnavailable,
  );
  const reply =
    content.replyBody === null
      ? null
      : truncate(slackMailClientEmailText(content.replyBody));
  const linkedin =
    content.linkedinUrl === null
      ? interestedReplyAlertCopy.noLinkedin
      : link(content.linkedinUrl, interestedReplyAlertCopy.linkedin);

  return Object.freeze({
    text: escapeMarkdown(
      interestedReplyAlertCopy.fallback(name, role, company),
    ),
    blocks: [
      section(
        `${bold(interestedReplyAlertCopy.heading)} · ${link(
          triageThreadUrl,
          interestedReplyAlertCopy.openInTriage,
        )}`,
      ),
      section(`${bold(name)}\n${linkedin}`),
      context(
        [company, role, stepLine(content.step)]
          .map((value) => escapeMarkdown(value))
          .join(" · "),
      ),
      reply === null
        ? context(escapeMarkdown(interestedReplyAlertCopy.replyUnavailable))
        : literalTextBlock(reply),
    ],
  });
}
