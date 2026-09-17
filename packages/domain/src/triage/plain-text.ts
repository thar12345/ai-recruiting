/**
 * Reading Triage drafts, which are plain text.
 *
 * Links are found as a mail client would autolink them: there is no anchor to
 * read an `href` from, so anything a client turns into something clickable
 * counts -- a scheme address wherever it starts, `mailto:`, `www.`, an email
 * address, and a bare host followed by a path. A bare host with no path does
 * not, and neither does one whose first label or top-level label is
 * capitalised, because "Node.js", "ASP.NET" and "Node.js/React" are ordinary in
 * a profile and refusing them would refuse honest notes.
 */

/** No leading word boundary: `x_https://…` must not hide its link. */
const linkPattern =
  /[a-z][a-z\d+.-]*:\/\/[^\s<>"]+|mailto:[^\s<>"]+|\bwww\.[^\s<>"]+|[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}/giu;

/** Case-sensitive on purpose; see the header. */
const bareHostWithPathPattern =
  /(?<![\p{L}\d._%+@/:-])[\p{Ll}\d][\p{Ll}\d-]*(?:\.[\p{L}\d-]+)*\.\p{Ll}{2,}\/[^\s<>"]*/gu;

/** Sentence punctuation that follows a link rather than belonging to it. */
const trailingPunctuation = /[.,;:!?)\]}'"’”]+$/u;

export type PlainTextLink = Readonly<{
  /** An email address, bare or as `mailto:`, rather than a web address. */
  isEmail: boolean;
  text: string;
}>;

type Found = Readonly<{ end: number; start: number; text: string }>;

function found(pattern: RegExp, text: string): readonly Found[] {
  return [...text.matchAll(pattern)].map((match) => {
    const start = match.index ?? 0;
    return { end: start + match[0].length, start, text: match[0] };
  });
}

export function findPlainTextLinks(text: string): readonly PlainTextLink[] {
  const primary = found(linkPattern, text);
  const bare = found(bareHostWithPathPattern, text).filter(
    (candidate) =>
      !primary.some(
        (match) => candidate.start < match.end && match.start < candidate.end,
      ),
  );
  return [...primary, ...bare]
    .sort((left, right) => left.start - right.start)
    .map((match) => match.text.replace(trailingPunctuation, ""))
    .filter((link) => link !== "")
    .map((link) =>
      Object.freeze({
        isEmail:
          /^mailto:/iu.test(link) ||
          (link.includes("@") && !link.includes("/")),
        text: link,
      }),
    );
}

/**
 * Sentences, split after terminal punctuation followed by whitespace and at
 * line breaks. Grounding judges one sentence at a time, and a capitalised word
 * that opens a sentence is grammar rather than a proper noun.
 */
export function splitPlainTextSentences(text: string): readonly string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
}

const number = String.raw`\d[\d,]*(?:\.\d+)?`;
const amount = String.raw`${number}(?:\s?[km](?!\p{L}))?`;
const range = String.raw`\s?(?:-|–|—|to)\s?`;
const symbol = "[$£€]";
const currencyCode = "(?:usd|eur|gbp)";
const notInsideToken = String.raw`(?<![\p{L}\d.,$£€])`;
const tokenEnd = String.raw`(?![\p{L}\d])`;

/**
 * A money figure as a whole token: a currency symbol or code next to an
 * amount, a thousands figure written with `k`, and a range of either. A bare
 * count, a duration or a year carries no currency and no `k`, so "1500 staff",
 * "2 years" and "March 2026" are not money.
 *
 * Triage's own rather than campaign copy's, because Triage refuses every
 * figure outright and so needs to see ranges and code-first forms that a scan
 * which only compares figures against sources can leave alone.
 */
const moneyPattern = new RegExp(
  [
    String.raw`${symbol}\s?${amount}(?:${range}${symbol}?\s?${amount})?`,
    String.raw`\b${currencyCode}\s?${amount}(?:${range}${amount})?${tokenEnd}`,
    String.raw`${notInsideToken}${amount}(?:${range}${amount})?\s?${currencyCode}${tokenEnd}`,
    String.raw`${notInsideToken}${number}(?:${range}${number})?\s?k${tokenEnd}`,
  ].join("|"),
  "giu",
);

export function findMoneyFigures(text: string): readonly string[] {
  return [...text.matchAll(moneyPattern)].map((match) => match[0].trim());
}
