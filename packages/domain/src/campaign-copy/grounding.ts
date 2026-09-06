/**
 * PRD V1-OUT-33, enforced on the drafted copy rather than trusted to the prompt.
 *
 * A2 grounds a Brain by requiring every item to cite a transcript line, which is
 * a positive obligation a schema can carry. V1-OUT-33 is mostly a set of
 * negative ones -- do not invent a link, do not state a compensation figure, do
 * not mention an anti-pattern, do not claim to know the recipient, do not name
 * an investor the sources lack -- and a citation field cannot discharge those.
 * So this is real domain logic: pure, dependency-free, and the only place the
 * prohibitions are enforced.
 *
 * Four of the five clauses fail the draft. The fifth is recorded and surfaced.
 * The line falls on danger, not difficulty (Q5, accepted 2026-09-04):
 *
 *   * a link to a domain nobody vets, a salary figure that reads as ordinary
 *     copy, and "I saw your work at Mercury" in a sequence that has never
 *     looked at a profile are dangerous precisely because they look fine. No
 *     reviewer hovers every link. A machine has to stop them;
 *   * a wrong funding round is embarrassing, and a CPL reading three short
 *     emails about a client they were just briefed on catches it. A hard check
 *     on it would also poison the four that work: flagging every proper noun
 *     the sources lack means flagging "Series B", "SoMa" and "the team", and a
 *     CPL shown four false alarms learns to dismiss the panel that also carries
 *     the real ones.
 *
 * A money figure is the one place the two meet. A currency amount is refused
 * unless the sources carry that exact figure -- so a Company Brain's funding
 * round survives quotation and an invented salary does not.
 */

import type { CampaignBodyInline, CampaignBodyModel } from "./body.ts";

/** The exact source material the claim loaded, as text this can compare. */
export type CampaignCopyDraftSources = Readonly<{
  /** `anti_pattern` item texts from the approved Role Brain. */
  antiPatterns: readonly string[];
  /** The Company's primary domain, without a scheme. */
  companyDomain: string | null;
  /** The job description's source URL, when it came from one. */
  jobDescriptionSourceUrl: string | null;
  /**
   * Everything the sources say, in any order: both Brains' item text, the job
   * description, the Role title, the Company name and the senders. Used only to
   * decide whether a span in the copy is one the sources already carried.
   */
  knownText: readonly string[];
  /** `salary_band` item texts, which must not appear however they are phrased. */
  salaryBand: readonly string[];
}>;

/** One drafted step, after the shared sanitiser has accepted it. */
export type CampaignCopyDraftedStep = Readonly<{
  /** Every link the body carries, as the sanitiser reported them. */
  links: readonly string[];
  model: CampaignBodyModel;
  /** Derived position, one-based, so a violation names the email a CPL opens. */
  stepNumber: number;
  subject: string | null;
}>;

export type CampaignCopyGroundingViolation =
  /** A link outside the job description's URL and the Company's own domain. */
  | Readonly<{ code: "link_not_in_sources"; href: string; stepNumber: number }>
  /** A money figure the sources do not carry, or the salary band itself. */
  | Readonly<{
      code: "compensation_disclosed";
      match: string;
      stepNumber: number;
    }>
  /** A trait the Role Brain records as disqualifying, named in the copy. */
  | Readonly<{
      code: "anti_pattern_mentioned";
      stepNumber: number;
      text: string;
    }>
  /** A claim to have seen the recipient, which nothing has. */
  | Readonly<{
      code: "recipient_knowledge_claimed";
      phrase: string;
      stepNumber: number;
    }>;

/** A proper noun or figure the sources do not carry: provenance, not a fault. */
export type CampaignCopyUnverifiedSpan = Readonly<{
  stepNumber: number;
  text: string;
}>;

export type CampaignCopyGroundingResult =
  | Readonly<{
      ok: true;
      unverifiedSpans: readonly CampaignCopyUnverifiedSpan[];
    }>
  | Readonly<{
      ok: false;
      violations: readonly CampaignCopyGroundingViolation[];
    }>;

/**
 * The claims a sequence may not make about the person reading it. Stored as
 * ordinary English and normalised alongside the copy, so punctuation and
 * casing cannot dodge one.
 */
const recipientKnowledgePhrases = Object.freeze([
  "came across your",
  "having seen your",
  "I came across",
  "I noticed",
  "I read your",
  "I saw",
  "I see you",
  "I've been following",
  "looking at your",
  "your experience at",
  "your profile",
  "your time at",
  "your work at",
] as const);

/**
 * A currency symbol or code next to a number. Narrow on purpose: this is the
 * money scan, not a scan for every numeral, because a sequence that may not say
 * "three years" is a sequence that cannot be written.
 */
const moneyPattern =
  /(?:[$£€]\s?\d[\d,]*(?:\.\d+)?\s?[km]?)|(?:\b\d[\d,]*(?:\.\d+)?\s?[km]?\s?(?:usd|eur|gbp)\b)/giu;

/** A run of capitalised words, or a figure, as row five's candidate spans. */
const properNounPattern =
  /\p{Lu}[\p{L}\p{N}&'’.-]*(?:\s+\p{Lu}[\p{L}\p{N}&'’.-]*)*/gu;
const figurePattern = /\d[\d,]*(?:\.\d+)?%?/gu;

/**
 * Ordinary capitalised words that carry no claim. A sentence-initial word is
 * already excluded, so this catches only the ones that appear mid-sentence.
 */
const ordinaryCapitalisedWords: ReadonlySet<string> = new Set([
  "april",
  "august",
  "december",
  "february",
  "friday",
  "i",
  "january",
  "july",
  "june",
  "march",
  "may",
  "monday",
  "november",
  "october",
  "saturday",
  "september",
  "sunday",
  "thursday",
  "tuesday",
  "wednesday",
]);

/** The most spans worth showing, matching what the draft row will store. */
const maximumUnverifiedSpans = 100;

/**
 * Casing, accents and punctuation removed, whitespace collapsed. Both sides of
 * every comparison go through it, so "Series-B" and "series b" are one string
 * and a near-match is a match.
 */
function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function inlineText(nodes: readonly CampaignBodyInline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "break":
          return " ";
        case "link":
          return inlineText(node.children);
        case "text":
          return node.text;
      }
    })
    .join("");
}

/**
 * The step's text as separate passages -- the subject, then each paragraph and
 * list item. Kept apart rather than joined so a capitalised word that opens a
 * passage is recognised as sentence-initial rather than as a proper noun.
 */
function passages(step: CampaignCopyDraftedStep): readonly string[] {
  const blocks = step.model.flatMap((block) =>
    block.kind === "list"
      ? block.items.map((item) => inlineText(item.children))
      : [inlineText(block.children)],
  );
  return step.subject === null ? blocks : [step.subject, ...blocks];
}

function containsPhrase(haystack: string, needle: string): boolean {
  const normalized = normalize(needle);
  return normalized !== "" && haystack.includes(normalized);
}

/**
 * Whether a link is one of the two the sources authorise: the exact job
 * description URL, or any address on the Company's own domain. Everything else
 * -- another host, a `mailto:` the sources never mention, an address no parser
 * accepts -- is invented.
 */
function linkIsGrounded(
  href: string,
  sources: CampaignCopyDraftSources,
): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;

  const host = url.hostname.toLocaleLowerCase().replace(/^www\./u, "");
  if (sources.companyDomain !== null) {
    const domain = sources.companyDomain
      .trim()
      .toLocaleLowerCase()
      .replace(/^www\./u, "");
    if (domain !== "" && (host === domain || host.endsWith(`.${domain}`))) {
      return true;
    }
  }

  if (sources.jobDescriptionSourceUrl !== null) {
    try {
      const jobDescription = new URL(sources.jobDescriptionSourceUrl);
      const trim = (value: URL) => value.href.replace(/\/$/u, "");
      if (trim(jobDescription) === trim(url)) return true;
    } catch {
      // A stored URL no parser accepts grounds nothing, which is the safe
      // reading: it cannot be the address the model was shown.
    }
  }

  return false;
}

/** Every numeral run inside the salary band, so a figure lifted out is caught. */
function salaryNumerals(sources: CampaignCopyDraftSources): readonly string[] {
  return sources.salaryBand.flatMap((text) =>
    [...text.matchAll(/\d[\d,]*(?:\.\d+)?/gu)].map((match) => match[0]),
  );
}

function collectViolations(
  step: CampaignCopyDraftedStep,
  sources: CampaignCopyDraftSources,
  knownText: string,
  bannedNumerals: readonly string[],
): readonly CampaignCopyGroundingViolation[] {
  const violations: CampaignCopyGroundingViolation[] = [];
  const { stepNumber } = step;

  for (const href of step.links) {
    if (!linkIsGrounded(href, sources)) {
      violations.push(
        Object.freeze({
          code: "link_not_in_sources" as const,
          href,
          stepNumber,
        }),
      );
    }
  }

  const text = passages(step).join("\n");
  const normalized = normalize(text);

  for (const band of sources.salaryBand) {
    if (containsPhrase(normalized, band)) {
      violations.push(
        Object.freeze({
          code: "compensation_disclosed" as const,
          match: band,
          stepNumber,
        }),
      );
    }
  }

  for (const numeral of bannedNumerals) {
    if (text.includes(numeral)) {
      violations.push(
        Object.freeze({
          code: "compensation_disclosed" as const,
          match: numeral,
          stepNumber,
        }),
      );
    }
  }

  // A money figure the sources already carry survives -- a funding round the
  // Company Brain records is quotable. One they do not carry is invented, and
  // an invented money figure in recruiting copy reads as compensation.
  for (const match of text.matchAll(moneyPattern)) {
    if (!knownText.includes(normalize(match[0]))) {
      violations.push(
        Object.freeze({
          code: "compensation_disclosed" as const,
          match: match[0],
          stepNumber,
        }),
      );
    }
  }

  for (const antiPattern of sources.antiPatterns) {
    // A one- or two-character item would match almost any sentence, so it is
    // left to the reviewer rather than used to refuse every draft.
    if (
      normalize(antiPattern).length > 2 &&
      containsPhrase(normalized, antiPattern)
    ) {
      violations.push(
        Object.freeze({
          code: "anti_pattern_mentioned" as const,
          stepNumber,
          text: antiPattern,
        }),
      );
    }
  }

  for (const phrase of recipientKnowledgePhrases) {
    if (containsPhrase(normalized, phrase)) {
      violations.push(
        Object.freeze({
          code: "recipient_knowledge_claimed" as const,
          phrase,
          stepNumber,
        }),
      );
    }
  }

  return Object.freeze(violations);
}

/** Whether a match opens its passage, and so is capitalised by grammar alone. */
function opensSentence(passage: string, index: number): boolean {
  const preceding = passage.slice(0, index).trimEnd();
  return preceding === "" || /[.!?:]$/u.test(preceding);
}

function collectUnverifiedSpans(
  step: CampaignCopyDraftedStep,
  knownText: string,
): readonly CampaignCopyUnverifiedSpan[] {
  const spans: CampaignCopyUnverifiedSpan[] = [];
  const seen = new Set<string>();

  for (const passage of passages(step)) {
    const candidates = [
      ...passage.matchAll(properNounPattern),
      ...passage.matchAll(figurePattern),
    ];
    for (const candidate of candidates) {
      const raw = candidate[0].replace(/[.\s]+$/u, "");
      const index = candidate.index ?? 0;
      const normalized = normalize(raw);
      if (normalized === "" || knownText.includes(normalized)) continue;
      const isFigure = /^\d/u.test(raw);
      if (!isFigure && opensSentence(passage, index)) continue;
      if (!isFigure && !raw.includes(" ")) {
        if (ordinaryCapitalisedWords.has(normalized)) continue;
      }
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      spans.push(Object.freeze({ stepNumber: step.stepNumber, text: raw }));
    }
  }

  return Object.freeze(spans);
}

/**
 * Judge one drafted sequence against the exact sources the claim loaded.
 *
 * Every step is judged, so a CPL is shown every problem at once rather than
 * being sent back for the next one. When anything hard-fails, no spans are
 * reported: no version is persisted, so there is nothing to attach them to.
 */
export function groundCampaignCopyDraft(
  steps: readonly CampaignCopyDraftedStep[],
  sources: CampaignCopyDraftSources,
): CampaignCopyGroundingResult {
  const knownText = normalize(sources.knownText.join(" "));
  const bannedNumerals = salaryNumerals(sources);

  const violations = steps.flatMap((step) =>
    collectViolations(step, sources, knownText, bannedNumerals),
  );
  if (violations.length > 0) {
    return Object.freeze({ ok: false, violations: Object.freeze(violations) });
  }

  const spans = steps.flatMap((step) =>
    collectUnverifiedSpans(step, knownText),
  );
  return Object.freeze({
    ok: true,
    unverifiedSpans: Object.freeze(spans.slice(0, maximumUnverifiedSpans)),
  });
}
