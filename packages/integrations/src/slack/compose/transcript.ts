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

import { slackEmailText, slackMailClientEmailText } from "./email-text.ts";

import {
  bold,
  context,
  literalTextBlock,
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
      // Literal rich text retains single line breaks without adding section
      // spacing. Frozen version 2 deliveries keep their original boundaries.
      const paragraphs = readable
        ? [part || "—"]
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
          ...batch.map((paragraph) =>
            readable
              ? literalTextBlock(paragraph)
              : { type: "section" as const, text: plainText(paragraph) },
          ),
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

/** Version 4 lays provider HTML out as a mail client draws it; version 3 deliveries keep their chunks. */
export function composeMailClientTranscriptMessages(
  input: TranscriptMessagesInput,
) {
  return formatTranscript(
    {
      ...input,
      lines: input.lines.map((line) => ({
        ...line,
        body: slackMailClientEmailText(line.body),
      })),
    },
    true,
  );
}

const submissionDateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** The card thread's dates, such as "Nov 2, 2026", always in UTC. */
export function slackSubmissionDate(value: string): string {
  return submissionDateFormat.format(new Date(value));
}

/**
 * The card thread as delivery posts it: the formatter the frozen
 * presentation selects, the thread's "as of" date and each line's date in
 * UTC. Submit's preview calls it with the version the snapshot would freeze.
 */
export type SubmissionTranscriptInput = Readonly<{
  candidateName: string;
  /** Null for snapshots frozen before presentations existed. */
  formatterVersion: 2 | 3 | 4 | null;
  /** When the thread is dated: the submission's request, or now in a preview. */
  asOf: string;
  lines: readonly Readonly<{ author: string; at: string; body: string }>[];
}>;

export function composeSubmissionTranscript(
  input: SubmissionTranscriptInput,
): readonly (
  string | Readonly<{ text: string; blocks: readonly SlackBlock[] }>
)[] {
  const transcript = {
    candidate: input.candidateName,
    date: slackSubmissionDate(input.asOf),
    lines: input.lines.map((line) => ({
      author: line.author,
      body: line.body,
      at: slackSubmissionDate(line.at),
    })),
  };
  switch (input.formatterVersion) {
    case 4:
      return composeMailClientTranscriptMessages(transcript);
    case 3:
      return composeReadableTranscriptMessages(transcript);
    case 2:
      return composeFormattedTranscriptMessages(transcript);
    case null:
      return composeTranscriptMessages(transcript);
  }
}
