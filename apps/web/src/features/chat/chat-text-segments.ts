/**
 * Splits text the model wrote into plain text and the citations it carries, so
 * the chat can draw a citation as a link and everything else as the text it is.
 * Model output is untrusted: this reads one shape only, `[label](url)` with an
 * `http` or `https` address, and returns data, never markup.
 *
 * Search-grounded answers cite their pages as `([ramp.com](https://ramp.com/x?
 * utm_source=openai))`. The pair becomes a link whose address has the
 * provider's own tracking parameter removed, and the parentheses that wrap the
 * pair are dropped with it so none are left behind. Anything that is not a
 * citation of that shape, including a `javascript:` address, an address with
 * credentials or one that does not parse, stays in the text exactly as written.
 */
export type ChatTextSegment =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ href: string; kind: "link"; label: string }>;

/** A leading `(`, the pair, then a trailing `)`. An address may hold one level
 * of balanced parentheses, as a wikipedia path does. */
const citationPattern =
  /(\()?\[([^\][\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)(\))?/giu;

/** The tracking parameter the search provider adds to every page it cites. */
const trackingParameter = { name: "utm_source", value: "openai" } as const;

/** The address as a link should carry it, or null when it is not one to link. */
function linkableHref(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (
    url.searchParams.get(trackingParameter.name) === trackingParameter.value
  ) {
    url.searchParams.delete(trackingParameter.name);
  }
  return url.href;
}

export function splitChatText(text: string): readonly ChatTextSegment[] {
  const segments: ChatTextSegment[] = [];
  let pending = "";
  let cursor = 0;

  for (const match of text.matchAll(citationPattern)) {
    const [whole, opening, label, address, closing] = match;
    const href = linkableHref(address!);
    if (href === null) continue;

    // The pair's own parentheses are dropped only as a matched wrapper; a lone
    // one belongs to the surrounding text and stays.
    const wrapped = opening !== undefined && closing !== undefined;
    pending += text.slice(cursor, match.index);
    if (opening !== undefined && !wrapped) pending += opening;
    if (pending !== "") segments.push({ kind: "text", text: pending });
    pending = "";
    segments.push({ href, kind: "link", label: label! });
    if (closing !== undefined && !wrapped) pending += closing;
    cursor = match.index + whole.length;
  }

  pending += text.slice(cursor);
  if (pending !== "") segments.push({ kind: "text", text: pending });
  return segments;
}
