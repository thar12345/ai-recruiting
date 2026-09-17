/**
 * Grounding for a drafted reply to a candidate (`architecture.md` §3.5,
 * requirements V1-TRI-8).
 *
 * The four danger checks, over plain text. No link outside the Company's
 * domain or the Role's scheduling page; an email address counts as a link and
 * is allowed only on the Company's domain or a subdomain of it. No
 * compensation figure at all, even one the sources carry: a reply is where a
 * candidate asks about pay, and the answer is a conversation, not a number the
 * model chose. No anti-pattern named, and no claim to know the recipient --
 * those two are campaign copy's detectors.
 * A reply is a conversation rather than a claim sheet, so there is no
 * per-sentence source requirement; proper nouns the sources lack are recorded
 * for the Member rather than refused, as campaign copy records them.
 */

import {
  findAntiPatternMentions,
  findRecipientKnowledgePhrases,
  findUnverifiedSpans,
  normalizeGroundingText,
} from "../campaign-copy/detectors.ts";
import {
  findMoneyFigures,
  findPlainTextLinks,
  splitPlainTextSentences,
  type PlainTextLink,
} from "./plain-text.ts";

export type TriageCandidateReplySources = Readonly<{
  /** The Company's primary domain, without a scheme. */
  companyDomain: string | null;
  /** The Role's scheduling link. */
  schedulingUrl: string | null;
  /** `anti_pattern` item texts from the approved Role Brain. */
  antiPatterns: readonly string[];
  /**
   * Everything the draft run was given: the thread, the Role Brain's selling
   * points, the Company Brain summary and the mailbox person.
   */
  groundingText: readonly string[];
}>;

export type TriageCandidateReplyViolation =
  | Readonly<{ code: "link_not_allowed"; href: string }>
  | Readonly<{ code: "compensation_figure"; match: string }>
  | Readonly<{ code: "anti_pattern"; text: string }>
  | Readonly<{ code: "recipient_knowledge"; phrase: string }>;

export type TriageCandidateReplyGroundingResult =
  | Readonly<{ ok: true; unverifiedProperNouns: readonly string[] }>
  | Readonly<{
      ok: false;
      violations: readonly TriageCandidateReplyViolation[];
    }>;

function bareHost(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/^www\./u, "");
}

function originAndPath(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/$/u, "")}`;
}

/**
 * An `https:` address on the Company's domain or one of its subdomains, an
 * email address on that domain, or the scheduling page itself. A link without
 * a scheme is read as `https:`. The scheduling page is matched on origin and path
 * only, so a tracking query a scheduler appends does not refuse it.
 */
function isCompanyHost(
  host: string,
  sources: TriageCandidateReplySources,
): boolean {
  if (sources.companyDomain === null) return false;
  const domain = bareHost(sources.companyDomain);
  const candidate = bareHost(host);
  return (
    domain !== "" && (candidate === domain || candidate.endsWith(`.${domain}`))
  );
}

function linkIsAllowed(
  link: PlainTextLink,
  sources: TriageCandidateReplySources,
): boolean {
  if (link.isEmail) {
    const address = link.text.replace(/^mailto:/iu, "");
    const at = address.lastIndexOf("@");
    return (
      at > 0 &&
      !/[?,;]/u.test(address) &&
      isCompanyHost(address.slice(at + 1), sources)
    );
  }

  const href = /^[a-z][a-z\d+.-]*:\/\//iu.test(link.text)
    ? link.text
    : `https://${link.text}`;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;

  if (isCompanyHost(url.hostname, sources)) return true;

  if (sources.schedulingUrl !== null) {
    try {
      if (originAndPath(new URL(sources.schedulingUrl)) === originAndPath(url))
        return true;
    } catch {
      // A stored scheduling link no parser accepts authorises nothing.
    }
  }

  return false;
}

export function groundTriageCandidateReply(
  body: string,
  sources: TriageCandidateReplySources,
): TriageCandidateReplyGroundingResult {
  const knownText = normalizeGroundingText(sources.groundingText.join(" "));
  const normalized = normalizeGroundingText(body);
  const violations: TriageCandidateReplyViolation[] = [];

  for (const link of findPlainTextLinks(body)) {
    if (!linkIsAllowed(link, sources)) {
      violations.push(
        Object.freeze({ code: "link_not_allowed", href: link.text }),
      );
    }
  }
  for (const match of findMoneyFigures(body)) {
    violations.push(Object.freeze({ code: "compensation_figure", match }));
  }
  for (const text of findAntiPatternMentions(
    normalized,
    sources.antiPatterns,
  )) {
    violations.push(Object.freeze({ code: "anti_pattern", text }));
  }
  for (const phrase of findRecipientKnowledgePhrases(normalized)) {
    violations.push(Object.freeze({ code: "recipient_knowledge", phrase }));
  }

  if (violations.length > 0) {
    return Object.freeze({ ok: false, violations: Object.freeze(violations) });
  }
  return Object.freeze({
    ok: true,
    unverifiedProperNouns: Object.freeze([
      ...findUnverifiedSpans(splitPlainTextSentences(body), knownText),
    ]),
  });
}
