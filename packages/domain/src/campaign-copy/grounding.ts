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
 * Machine drafts also reject explicit fixed mailbox-name introductions and
 * terminal signatures; manual sequence saves retain their preview-based policy.
 */

import type { CampaignBodyInline, CampaignBodyModel } from "./body.ts";
import {
  containsGroundingPhrase,
  findAntiPatternMentions,
  findRecipientKnowledgePhrases,
  findUnsourcedMoneyFigures,
  findUnverifiedSpans,
  normalizeGroundingText,
} from "./detectors.ts";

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
  /** Exact current mailbox names, separated from general grounding sources. */
  senderNames: readonly string[];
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
    }>
  | Readonly<{
      code: "fixed_sender_identity" | "sender_signature_in_body";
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

/** The most spans worth showing, matching what the draft row will store. */
const maximumUnverifiedSpans = 100;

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

/** Preserve paragraph/br boundaries so a signature cannot hide in markup. */
function bodyLines(step: CampaignCopyDraftedStep): readonly string[] {
  const lines = (nodes: readonly CampaignBodyInline[]): string =>
    nodes
      .map((node): string =>
        node.kind === "break"
          ? "\n"
          : node.kind === "link"
            ? lines(node.children)
            : node.text,
      )
      .join("");
  return step.model
    .flatMap((block) =>
      block.kind === "list"
        ? block.items.map((item) => lines(item.children))
        : [lines(block.children)],
    )
    .flatMap((text) => text.split("\n"))
    .map((text) => text.trim())
    .filter((text) => text.length > 0);
}

/** Machine drafts only. Manual copy still relies on the composed preview. */
function senderViolations(
  step: CampaignCopyDraftedStep,
  senderNames: readonly string[],
): readonly CampaignCopyGroundingViolation[] {
  const names = senderNames.flatMap((name) => {
    const normalized = normalizeGroundingText(name);
    return normalized === "" ? [] : [normalized, normalized.split(" ")[0]!];
  });
  const lines = bodyLines(step);
  const normalizedBody = normalizeGroundingText(lines.join(" "));
  const introductions = normalizedBody.matchAll(/\b(?:i am|i m|my name is) /gu);
  const fixedIdentity = [...introductions].some((match) => {
    const following = normalizedBody.slice(match.index + match[0].length);
    return names.some(
      (name) => following === name || following.startsWith(`${name} `),
    );
  });
  const signature = lines.slice(-3).some((line) => {
    const normalized = normalizeGroundingText(line);
    const signOffName = normalized.replace(
      /^(?:best regards|kind regards|best|regards|sincerely|cheers|thanks|thank you) /u,
      "",
    );
    return (
      /^(?:best|best regards|kind regards|regards|sincerely|cheers|thanks|thank you)$/u.test(
        normalized,
      ) ||
      names.includes(normalized) ||
      (signOffName !== normalized && names.includes(signOffName)) ||
      /^\{sender_(?:first_name|title)\}[,.]?$/u.test(line)
    );
  });
  return [
    ...(fixedIdentity
      ? [
          {
            code: "fixed_sender_identity" as const,
            stepNumber: step.stepNumber,
          },
        ]
      : []),
    ...(signature
      ? [
          {
            code: "sender_signature_in_body" as const,
            stepNumber: step.stepNumber,
          },
        ]
      : []),
  ];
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
  const violations: CampaignCopyGroundingViolation[] = [
    ...senderViolations(step, sources.senderNames),
  ];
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
  const normalized = normalizeGroundingText(text);

  for (const band of sources.salaryBand) {
    if (containsGroundingPhrase(normalized, band)) {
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
  for (const match of findUnsourcedMoneyFigures(text, knownText)) {
    violations.push(
      Object.freeze({
        code: "compensation_disclosed" as const,
        match,
        stepNumber,
      }),
    );
  }

  for (const antiPattern of findAntiPatternMentions(
    normalized,
    sources.antiPatterns,
  )) {
    violations.push(
      Object.freeze({
        code: "anti_pattern_mentioned" as const,
        stepNumber,
        text: antiPattern,
      }),
    );
  }

  for (const phrase of findRecipientKnowledgePhrases(normalized)) {
    violations.push(
      Object.freeze({
        code: "recipient_knowledge_claimed" as const,
        phrase,
        stepNumber,
      }),
    );
  }

  return Object.freeze(violations);
}

function collectUnverifiedSpans(
  step: CampaignCopyDraftedStep,
  knownText: string,
): readonly CampaignCopyUnverifiedSpan[] {
  return Object.freeze(
    findUnverifiedSpans(passages(step), knownText).map((text) =>
      Object.freeze({ stepNumber: step.stepNumber, text }),
    ),
  );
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
  const knownText = normalizeGroundingText(sources.knownText.join(" "));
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
