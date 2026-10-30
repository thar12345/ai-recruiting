import {
  composeSubmissionCard,
  type SlackBlock,
} from "@provena/integrations/slack/compose";

import type { SubmitCardPreview } from "./triage-action-state";

/**
 * The pending card exactly as delivery composes it. The buttons need an
 * action reference and the metadata a nonce; neither exists before Submit,
 * and the preview draws neither, so placeholders stand in.
 */
const previewReference = Object.freeze({
  actionReference: "preview",
  nonce: "preview",
});

export type SubmitCardPreviewModel = Readonly<{
  blocks: readonly SlackBlock[];
  /** The block indexes, [start, end), that carry the note. */
  noteBlocks: readonly [number, number];
}>;

/**
 * The note is trimmed and NFC-normalized as Submit stores it. A removed logo
 * leaves the employer name, as the frozen presentation does.
 */
export function composeSubmitCardPreview(
  card: SubmitCardPreview,
  note: string,
  employerLogoRemoved: boolean,
): SubmitCardPreviewModel {
  const presentation = employerLogoRemoved
    ? { ...card.presentation, employerLogoUrl: null }
    : card.presentation;
  const { blocks } = composeSubmissionCard(
    {
      candidateName: card.candidateName,
      cplFirstName: card.cplFirstName,
      headline: card.headline,
      linkedinUrl: card.linkedinUrl,
      note: note.trim().normalize("NFC"),
      presentation,
      roleTitle: card.roleTitle,
    },
    previewReference,
  );
  // The composer's order: context, name, the employer line when there is an
  // employer, the note, the LinkedIn line, then the decision buttons.
  const start = presentation.employerName ? 3 : 2;
  return Object.freeze({
    blocks,
    noteBlocks: [start, blocks.length - 2] as const,
  });
}

export type MrkdwnToken =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "code"; text: string }>
  | Readonly<{
      children: readonly MrkdwnToken[];
      kind: "bold" | "italic" | "strike";
    }>
  | Readonly<{ kind: "link"; label: string; url: string | null }>;

const styles = { "*": "bold", _: "italic", "~": "strike" } as const;

function decodeEntities(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** Only an https address becomes a link; anything else stays label text. */
function linkUrl(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

// Slack opens a span only after a boundary and before a non-space, and
// closes it before a boundary; spans never cross a line.
const spanPattern =
  /(^|[\s([{"'])([*_~`])(?![\s*_~`])([^\n]*?[^\s])\2(?=$|[\s.,!?;:)\]}"'*_~])/u;

// A link is atomic inside a span, so it is swapped for a private-use
// placeholder while spans are read and restored as a link token after.
const linkPattern = /<([^<>|\s]+)(?:\|([^<>]*))?>/gu;
const placeholderPattern = /\uE000(\d+)\uE001/gu;

type Link = Extract<MrkdwnToken, { kind: "link" }>;

function textTokens(text: string, links: readonly Link[]): MrkdwnToken[] {
  const tokens: MrkdwnToken[] = [];
  let last = 0;
  for (const match of text.matchAll(placeholderPattern)) {
    const before = text.slice(last, match.index);
    if (before !== "")
      tokens.push({ kind: "text", text: decodeEntities(before) });
    const link = links[Number(match[1])];
    if (link !== undefined) tokens.push(link);
    last = match.index + match[0].length;
  }
  const rest = text.slice(last);
  if (rest !== "") tokens.push({ kind: "text", text: decodeEntities(rest) });
  return tokens;
}

function readSpans(text: string, links: readonly Link[]): MrkdwnToken[] {
  const tokens: MrkdwnToken[] = [];
  let rest = text;
  while (rest !== "") {
    const match = spanPattern.exec(rest);
    if (match === null) {
      tokens.push(...textTokens(rest, links));
      break;
    }
    const [whole, before = "", marker = "", inner = ""] = match;
    tokens.push(...textTokens(rest.slice(0, match.index) + before, links));
    tokens.push(
      marker === "`"
        ? { kind: "code", text: decodeEntities(inner) }
        : {
            children: readSpans(inner, links),
            kind: styles[marker as keyof typeof styles],
          },
    );
    rest = rest.slice(match.index + whole.length);
  }
  return tokens;
}

/**
 * Reads the mrkdwn the composer wrote into tokens the preview draws as plain
 * React text. Nothing is ever interpreted as HTML: escapes are decoded to the
 * characters Slack shows, and `<url|label>` is the only link form.
 */
export function readMrkdwn(text: string): readonly MrkdwnToken[] {
  const links: Link[] = [];
  const marked = text
    .replaceAll(/[\uE000\uE001]/gu, "")
    .replaceAll(linkPattern, (_whole, address: string, label?: string) => {
      links.push({
        kind: "link",
        label: decodeEntities(label ?? address),
        url: linkUrl(decodeEntities(address)),
      });
      return `\uE000${links.length - 1}\uE001`;
    });
  return readSpans(marked, links);
}
