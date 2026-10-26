import { chunkTranscript, type SlackTranscriptInput } from "@provena/domain";

/**
 * The candidate's email thread, posted into the card's thread as one or more
 * plain-text messages. The cut is the domain's `chunkTranscript`; the legacy
 * plain-text projection remains unchanged for already frozen deliveries.
 */
export type TranscriptMessagesInput = SlackTranscriptInput;

export function composeTranscriptMessages(
  input: TranscriptMessagesInput,
): readonly string[] {
  return chunkTranscript(input);
}

import { slackEmailText } from "./email-text.ts";

import {
  bold,
  context,
  plainText,
  section,
  type SlackBlock,
} from "./block-kit.ts";

/** Each exchange has its own author line and plain-text body; email content cannot write Slack markup. */
export function composeFormattedTranscriptMessages(
  input: TranscriptMessagesInput,
): readonly Readonly<{ text: string; blocks: readonly SlackBlock[] }>[] {
  return formatTranscript(input, false);
}

function readableLines(text: string): string[] {
  const lines: string[] = [];
  let leadingSpace = "";
  for (const line of text.match(/[^\n]*\n|[^\n]+$/gu) ?? []) {
    if (line.trim().length > 0) {
      lines.push(leadingSpace + line);
      leadingSpace = "";
    } else if (lines.length > 0) {
      lines[lines.length - 1] += line;
    } else {
      leadingSpace += line;
    }
  }
  return lines.length > 0 ? lines : ["—"];
}

function formatTranscript(input: TranscriptMessagesInput, readable: boolean) {
  const title = `Email thread with ${input.candidate.slice(0, 300)}, as of ${input.date.slice(0, 64)}`;
  const messages: { text: string; blocks: SlackBlock[] }[] = [];
  let current: { text: string; blocks: SlackBlock[] } = {
    text: title,
    blocks: [context(bold(title))],
  };
  for (const line of input.lines) {
    const author = line.author.slice(0, 300);
    const at = line.at.slice(0, 64);
    let body = line.body;
    let continuation = false;
    do {
      let cut = Math.min(body.length, 2400);
      if (readable && cut < body.length) {
        const boundary = body.slice(0, cut).match(/\s+\S*$/u)?.index;
        if (boundary !== undefined && boundary > cut / 2) cut = boundary + 1;
      }
      if (
        cut < body.length &&
        body.charCodeAt(cut - 1) >= 0xd800 &&
        body.charCodeAt(cut - 1) <= 0xdbff
      )
        cut--;
      const part = body.slice(0, cut);
      body = body.slice(cut);
      // Slack collapses line breaks inside plain-text sections. New snapshots
      // separate each line, including bullets and signatures; frozen version 2
      // deliveries retain their paragraph blocks and receipt boundaries.
      const paragraphs = readable
        ? readableLines(part)
        : (part.match(/[\s\S]+?(?:\r?\n[ \t]*\r?\n|$)/gu) ?? ["—"]);
      for (let offset = 0; offset < paragraphs.length; offset += 47) {
        const batch = paragraphs.slice(offset, offset + 47);
        const suffix = continuation ? " · continued" : "";
        const text = `${author} · ${at}${suffix}\n${batch.join("")}`;
        if (
          current.text.length + text.length + 2 > 4000 ||
          current.blocks.length + batch.length + 2 > 50
        ) {
          messages.push(current);
          current = { text: title, blocks: [context(bold(title))] };
        }
        current.text += `\n\n${text}`;
        current.blocks.push(
          { type: "divider" },
          section(`${bold(author)} · ${bold(at)}${suffix}`),
          ...batch.map((paragraph) => ({
            type: "section" as const,
            text: plainText(paragraph),
          })),
        );
        continuation = true;
      }
    } while (body.length > 0);
  }
  messages.push(current);
  return messages;
}

/** Version 3 cleans provider bodies; older frozen deliveries keep their original chunk boundaries. */
export function composeReadableTranscriptMessages(
  input: TranscriptMessagesInput,
) {
  return formatTranscript(
    {
      ...input,
      lines: input.lines.map((line) => ({
        ...line,
        body: slackEmailText(line.body),
      })),
    },
    true,
  );
}
