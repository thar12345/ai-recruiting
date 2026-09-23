/**
 * How a candidate's email thread is cut into Slack messages.
 *
 * A card's thread carries the whole conversation so the client can read it
 * without leaving Slack, and one Slack message holds a bounded number of
 * characters. The cut is decided here, once, so the worker that posts and
 * any test that reads the result agree: a message never breaks inside a line
 * of the thread unless that single line is itself longer than a message, and
 * every message announces which part of the thread it is.
 *
 * The chunker is pure. The candidate's name and the as-of date arrive as
 * text, and each line's time arrives formatted, because the domain does not
 * know the reader's locale.
 */

export type SlackTranscriptLine = Readonly<{
  author: string;
  /** Already formatted for the reader. */
  at: string;
  body: string;
}>;

export type SlackTranscriptInput = Readonly<{
  candidate: string;
  /** Already formatted for the reader. */
  date: string;
  lines: readonly SlackTranscriptLine[];
}>;

/** Slack's `chat.postMessage` text ceiling; a longer text is refused as `msg_too_long`. */
export const slackTranscriptChunkLimit = 4_000;

const lineSeparator = "\n\n";
const cutMarker = "…";
const continuationPrefix = "(continued, ";
const continuationInfix = " of ";
const continuationSuffix = ")";

type PackedChunk = { parts: string[] };

function renderLine(line: SlackTranscriptLine): string {
  return `${line.author} · ${line.at}\n${line.body}`;
}

/** A cut never lands between the halves of a surrogate pair. */
function cutBefore(text: string, index: number): number {
  const code = text.charCodeAt(index - 1);
  return code >= 0xd800 && code <= 0xdbff ? index - 1 : index;
}

/**
 * Pack the lines against a continuation header of a fixed width. The real
 * header names the chunk count, which is only known once packing is done,
 * so the caller reserves room for it and substitutes the real one after.
 */
function pack(
  input: SlackTranscriptInput,
  limit: number,
  firstHeaderWidth: number,
  continuationWidth: number,
): PackedChunk[] {
  const chunks: PackedChunk[] = [];
  let current: PackedChunk = { parts: [] };
  let used = firstHeaderWidth;
  const open = () => {
    chunks.push(current);
    current = { parts: [] };
    used = continuationWidth;
  };

  for (const line of input.lines) {
    let text = renderLine(line);
    for (;;) {
      const room = limit - used - lineSeparator.length;
      if (text.length <= room) {
        current.parts.push(text);
        used += lineSeparator.length + text.length;
        break;
      }
      if (current.parts.length > 0) {
        open();
        continue;
      }
      const cut = cutBefore(text, room - cutMarker.length);
      current.parts.push(`${text.slice(0, cut)}${cutMarker}`);
      text = text.slice(cut);
      open();
    }
  }
  chunks.push(current);
  return chunks;
}

export function chunkTranscript(
  input: SlackTranscriptInput,
  limit: number = slackTranscriptChunkLimit,
): readonly string[] {
  const firstHeader = `Email thread with ${input.candidate}, as of ${input.date}`;

  // The continuation header's width grows with the digit count of the chunk
  // total, and a wider header can only produce more chunks, so repack until
  // the digits reserved cover the total that came out.
  let digits = 1;
  let chunks: PackedChunk[];
  for (;;) {
    const continuationWidth =
      continuationPrefix.length +
      digits +
      continuationInfix.length +
      digits +
      continuationSuffix.length;
    // Every chunk must hold its header, a separator and at least two
    // characters of a line, or a cut could make no progress.
    const minimum =
      Math.max(firstHeader.length, continuationWidth) +
      lineSeparator.length +
      cutMarker.length +
      2;
    if (limit < minimum) {
      throw new RangeError(
        `A transcript chunk limit of ${limit} leaves no room for a line.`,
      );
    }
    chunks = pack(input, limit, firstHeader.length, continuationWidth);
    const needed = String(chunks.length).length;
    if (needed <= digits) break;
    digits = needed;
  }

  const total = chunks.length;
  return Object.freeze(
    chunks.map((chunk, index) =>
      [
        index === 0
          ? firstHeader
          : `${continuationPrefix}${index + 1}${continuationInfix}${total}${continuationSuffix}`,
        ...chunk.parts,
      ].join(lineSeparator),
    ),
  );
}
