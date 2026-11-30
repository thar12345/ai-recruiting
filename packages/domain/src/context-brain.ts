import { textContainsContactDetails } from "./contact-details.ts";
import { normalizePublicSourceUrl } from "./public-source-url.ts";
import { isValidRoleBrainSeniorityBand } from "./role-brain-seniority-band.ts";
import type { RoleBrainSeniorityBand } from "./role-brain-seniority-band.ts";

/**
 * The connector-fed Brain: one per Company and one per Role, each a chain of
 * immutable versions of sections, items and evidence. These are the rules the
 * store keeps. The database checks the same vocabulary and limits (a change
 * here needs a migration, and `scripts/database/context-brain-catalogue.test.ts`
 * fails when they differ), and `private.store_context_brain_version` checks
 * every payload again, so a caller that skips this module still cannot write an
 * item without evidence.
 */

export const contextBrainScopes = Object.freeze(["company", "role"] as const);
export type ContextBrainScope = (typeof contextBrainScopes)[number];

/** The sections of a Company Brain, in the order a version lists them. */
export const contextBrainCompanySections = Object.freeze([
  "what_they_do",
  "customers_and_business_model",
  "competitors",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_points",
] as const);

/** The sections of a Role Brain, in the order a version lists them. */
export const contextBrainRoleSections = Object.freeze([
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
] as const);

export type ContextBrainCompanySection =
  (typeof contextBrainCompanySections)[number];
export type ContextBrainRoleSection = (typeof contextBrainRoleSections)[number];
export type ContextBrainSection =
  ContextBrainCompanySection | ContextBrainRoleSection;

export function contextBrainSectionsFor(
  scope: ContextBrainScope,
): readonly ContextBrainSection[] {
  return scope === "company"
    ? contextBrainCompanySections
    : contextBrainRoleSections;
}

export const contextBrainCoverages = Object.freeze([
  "covered",
  "not_covered",
] as const);
export type ContextBrainCoverage = (typeof contextBrainCoverages)[number];

/** How a version was made. The worker door only publishes `composed`. */
export const contextBrainVersionSources = Object.freeze([
  "composed",
  "member_edit",
  "rollback",
] as const);
export type ContextBrainVersionSource =
  (typeof contextBrainVersionSources)[number];

export const contextBrainItemOrigins = Object.freeze([
  "composed",
  "member",
] as const);
export type ContextBrainItemOrigin = (typeof contextBrainItemOrigins)[number];

export const contextBrainEvidenceKinds = Object.freeze([
  "context_segment",
  "web_source",
  "member_statement",
] as const);
export type ContextBrainEvidenceKind =
  (typeof contextBrainEvidenceKinds)[number];

/** Why the store refused a payload, in the order it looks for them. */
export const contextBrainInvalidVersionReasons = Object.freeze([
  "sections_incomplete",
  "coverage_mismatch",
  "item_invalid",
  "refused_content",
  "evidence_missing",
  "evidence_unresolved",
  "band_invalid",
  "restored_from_invalid",
] as const);
export type ContextBrainInvalidVersionReason =
  (typeof contextBrainInvalidVersionReasons)[number];

export const contextBrainItemTextMaximumCharacters = 1_500;
export const contextBrainItemsPerSectionMaximum = 25;
export const contextBrainEvidencePerItemMaximum = 10;
export const contextBrainQuoteMaximumCharacters = 2_000;
export const contextBrainWebTitleMaximumCharacters = 300;
export const contextBrainWebUrlMaximumCharacters = 2_048;
export const contextBrainWebPublisherMaximumCharacters = 253;
export const contextBrainVersionListMaximum = 50;
/** The largest version number, as the database stores it in an integer. */
export const contextBrainVersionNumberMaximum = 2_147_483_647;

/**
 * The characters a quote may differ in from its segment: every kind of white
 * space, each collapsed to one space. The database spells the same list.
 */
export const contextQuoteWhitespaceCharacters = Object.freeze([
  "\t",
  "\n",
  "\v",
  "\f",
  "\r",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  " ",
  "　",
  "﻿",
] as const);

/** Typographic single quotes read as an apostrophe. */
export const contextQuoteSingleQuoteCharacters = Object.freeze([
  "‘",
  "’",
  "‚",
  "‛",
  "′",
] as const);

/** Typographic double quotes read as a straight double quote. */
export const contextQuoteDoubleQuoteCharacters = Object.freeze([
  "“",
  "”",
  "„",
  "‟",
  "″",
] as const);

const whitespaceRun = new RegExp(
  `[${contextQuoteWhitespaceCharacters.join("")}]+`,
  "gu",
);
const singleQuotes = new RegExp(
  `[${contextQuoteSingleQuoteCharacters.join("")}]`,
  "gu",
);
const doubleQuotes = new RegExp(
  `[${contextQuoteDoubleQuoteCharacters.join("")}]`,
  "gu",
);
const controlCharacter = /[\u0000-\u001f\u007f-\u009f]/u;
const stableKeyPattern = /^[a-f0-9]{32}$/u;
const publisherPattern = /^[a-z0-9.-]+$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function characterCount(text: string): number {
  return [...text].length;
}

function collapsedWhitespace(text: string): string {
  return text.replace(whitespaceRun, " ").replace(/^ | $/gu, "");
}

/**
 * A quote or a segment as it is compared: typographic quotes straightened,
 * every white-space run one space, the ends trimmed. Case and every other
 * character stay as they are. Mirrors `private.normalize_context_quote_text`.
 */
export function normalizeContextQuoteText(text: string): string {
  return collapsedWhitespace(
    text.replace(singleQuotes, "'").replace(doubleQuotes, '"'),
  );
}

/**
 * True when the quote, once normalized, is a word-for-word part of the
 * segment's normalized text. A segment whose text was removed (null) or a
 * quote with nothing in it never matches.
 */
export function contextQuoteAppearsInSegment(
  quote: string,
  segmentText: string | null,
): boolean {
  if (segmentText === null) return false;
  const wanted = normalizeContextQuoteText(quote);
  return (
    wanted !== "" && normalizeContextQuoteText(segmentText).includes(wanted)
  );
}

/** Item text as it is stored: NFC, white-space runs one space, the ends trimmed. */
export function normalizeContextBrainItemText(text: string): string {
  return collapsedWhitespace(text.normalize("NFC"));
}

/** First 32 hex characters of a SHA-256: the same fact in the same section, the same key. */
export async function deriveContextBrainStableKey(
  section: ContextBrainSection,
  text: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(
    `${section}\u0000${normalizeContextBrainItemText(text).toLowerCase()}`,
  );
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 32);
}

export function isContextBrainStableKey(value: unknown): value is string {
  return typeof value === "string" && stableKeyPattern.test(value);
}

/** What a composer proposes as evidence. Nothing here is trusted until it is grounded. */
export type ContextBrainDraftEvidence =
  | Readonly<{
      kind: "context_segment";
      contextItemId: string;
      segmentPosition: number;
      quote: string;
    }>
  | Readonly<{
      kind: "web_source";
      url: string;
      title: string;
      publisher: string;
    }>
  | Readonly<{ kind: "member_statement"; memberId: string }>;

export type ContextBrainDraftItem = Readonly<{
  sectionKey: ContextBrainSection;
  text: string;
  origin: ContextBrainItemOrigin;
  stableKey: string;
  pinned: boolean;
  evidence: readonly ContextBrainDraftEvidence[];
}>;

export type ContextBrainDraft = Readonly<{
  scope: ContextBrainScope;
  items: readonly ContextBrainDraftItem[];
  /** Anything a composer returned for a band. It is kept only when it is valid and earned. */
  seniorityBand: unknown;
}>;

/** An evidence row as the store takes and returns it: always the same nine keys. */
export type ContextBrainEvidenceRow = Readonly<{
  position: number;
  kind: ContextBrainEvidenceKind;
  contextItemId: string | null;
  segmentPosition: number | null;
  quote: string | null;
  webUrl: string | null;
  webTitle: string | null;
  webPublisher: string | null;
  memberId: string | null;
}>;

export type GroundedContextBrainItem = Readonly<{
  sectionKey: ContextBrainSection;
  position: number;
  text: string;
  origin: ContextBrainItemOrigin;
  stableKey: string;
  pinned: boolean;
  evidence: readonly ContextBrainEvidenceRow[];
}>;

export type ContextBrainDropCounts = Readonly<{
  /** Items left with no evidence that held up. */
  ungrounded: number;
  /** Items that repeated an earlier key or an earlier text of their section. */
  duplicate: number;
  /** Items with unusable text, key or section, or beyond a section's limit. */
  invalid: number;
}>;

export type GroundedContextBrainDraft = Readonly<{
  scope: ContextBrainScope;
  sections: readonly Readonly<{
    sectionKey: ContextBrainSection;
    coverage: ContextBrainCoverage;
  }>[];
  items: readonly GroundedContextBrainItem[];
  seniorityBand: RoleBrainSeniorityBand | null;
  dropped: ContextBrainDropCounts;
}>;

/**
 * A Member item of the Brain's current version. A composed build may keep such an
 * item only unchanged, and never author one.
 */
export type ContextBrainCarriedMemberItem = Readonly<{
  sectionKey: ContextBrainSection;
  stableKey: string;
  text: string;
  pinned: boolean;
  memberId: string;
}>;

/**
 * Segment texts by `"<context item id>:<segment position>"`, null where the
 * item was removed. The caller lists only the segments the Brain may cite.
 */
export type ContextBrainSegmentTexts = ReadonlyMap<string, string | null>;

export function contextBrainSegmentKey(
  contextItemId: string,
  segmentPosition: number,
): string {
  return `${contextItemId}:${segmentPosition}`;
}

function groundedEvidence(
  scope: ContextBrainScope,
  evidence: ContextBrainDraftEvidence,
  segments: ContextBrainSegmentTexts,
): Omit<ContextBrainEvidenceRow, "position"> | null {
  const blank = {
    contextItemId: null,
    segmentPosition: null,
    quote: null,
    webUrl: null,
    webTitle: null,
    webPublisher: null,
    memberId: null,
  };
  if (typeof evidence !== "object" || evidence === null) return null;
  if (evidence.kind === "context_segment") {
    if (
      !uuidPattern.test(evidence.contextItemId) ||
      !Number.isSafeInteger(evidence.segmentPosition) ||
      evidence.segmentPosition < 1 ||
      typeof evidence.quote !== "string"
    )
      return null;
    const segmentText = segments.get(
      contextBrainSegmentKey(evidence.contextItemId, evidence.segmentPosition),
    );
    const quote = normalizeContextQuoteText(evidence.quote);
    if (
      segmentText === undefined ||
      characterCount(quote) > contextBrainQuoteMaximumCharacters ||
      !contextQuoteAppearsInSegment(quote, segmentText)
    )
      return null;
    return {
      ...blank,
      kind: "context_segment",
      contextItemId: evidence.contextItemId,
      segmentPosition: evidence.segmentPosition,
      quote,
    };
  }
  if (evidence.kind === "web_source") {
    if (
      scope !== "company" ||
      typeof evidence.url !== "string" ||
      typeof evidence.title !== "string" ||
      typeof evidence.publisher !== "string"
    )
      return null;
    const url = normalizePublicSourceUrl(evidence.url);
    const title = normalizeContextBrainItemText(evidence.title);
    if (
      url === null ||
      url !== evidence.url ||
      title === "" ||
      characterCount(title) > contextBrainWebTitleMaximumCharacters ||
      controlCharacter.test(title) ||
      textContainsContactDetails(title) ||
      evidence.publisher.length > contextBrainWebPublisherMaximumCharacters ||
      !publisherPattern.test(evidence.publisher)
    )
      return null;
    return {
      ...blank,
      kind: "web_source",
      webUrl: url,
      webTitle: title,
      webPublisher: evidence.publisher,
    };
  }
  if (
    evidence.kind === "member_statement" &&
    typeof evidence.memberId === "string" &&
    uuidPattern.test(evidence.memberId)
  )
    return { ...blank, kind: "member_statement", memberId: evidence.memberId };
  return null;
}

function itemTextIsUsable(text: string): boolean {
  return (
    text !== "" &&
    characterCount(text) <= contextBrainItemTextMaximumCharacters &&
    !controlCharacter.test(text) &&
    !textContainsContactDetails(text)
  );
}

/**
 * Keep what is grounded and drop the rest, so a version is never written with
 * an item that cites nothing real. For each proposed item, in order:
 *
 * - evidence rows that do not hold up are removed: a quote that is not word for
 *   word in its segment (after `normalizeContextQuoteText`) or whose segment is
 *   unknown or removed, a web address that is not already its own normal form,
 *   a title or publisher that is unusable, a web source on a Role Brain, a
 *   Member statement without a Member, and repeats;
 * - a composed item keeps context segments and web sources only, a Member item
 *   keeps exactly its first Member statement;
 * - an item with no evidence left is dropped as ungrounded, an item with
 *   unusable text, key or section, or past a section's limit, as invalid, and
 *   an item repeating an earlier key or an earlier text of its section as a
 *   duplicate.
 *
 * A Member item is kept only when `carriedMemberItems` holds it unchanged: the
 * same section, stable key, text, pinned flag and Member. A build cannot author
 * one, so any other is dropped as ungrounded.
 *
 * Positions are renumbered from 1 in each section. A section is covered
 * exactly when it keeps an item. A band survives only on a Role Brain whose
 * `seniority` section is covered and only when it has the stored shape.
 */
export function groundContextBrainDraft(
  draft: ContextBrainDraft,
  segments: ContextBrainSegmentTexts,
  carriedMemberItems: readonly ContextBrainCarriedMemberItem[] = [],
): GroundedContextBrainDraft {
  const sections = contextBrainSectionsFor(draft.scope);
  const keptBySection = new Map<
    ContextBrainSection,
    GroundedContextBrainItem[]
  >(sections.map((section) => [section, []]));
  const seenKeys = new Set<string>();
  const seenTexts = new Set<string>();
  let ungrounded = 0;
  let duplicate = 0;
  let invalid = 0;

  for (const item of draft.items) {
    const kept = keptBySection.get(item.sectionKey);
    const text = normalizeContextBrainItemText(
      typeof item.text === "string" ? item.text : "",
    );
    if (
      kept === undefined ||
      !contextBrainItemOrigins.includes(item.origin) ||
      !isContextBrainStableKey(item.stableKey) ||
      typeof item.pinned !== "boolean" ||
      !Array.isArray(item.evidence) ||
      !itemTextIsUsable(text)
    ) {
      invalid += 1;
      continue;
    }

    const rows: Omit<ContextBrainEvidenceRow, "position">[] = [];
    const seenEvidence = new Set<string>();
    for (const evidence of item.evidence) {
      const row = groundedEvidence(draft.scope, evidence, segments);
      if (row === null) continue;
      if ((row.kind === "member_statement") !== (item.origin === "member"))
        continue;
      const identity = JSON.stringify(row);
      if (seenEvidence.has(identity)) continue;
      seenEvidence.add(identity);
      rows.push(row);
    }
    const evidenceRows =
      item.origin === "member"
        ? rows.slice(0, 1)
        : rows.slice(0, contextBrainEvidencePerItemMaximum);
    if (
      evidenceRows.length === 0 ||
      (item.origin === "member" &&
        !carriedMemberItems.some(
          (carried) =>
            carried.sectionKey === item.sectionKey &&
            carried.stableKey === item.stableKey &&
            carried.pinned === item.pinned &&
            carried.memberId === evidenceRows[0]!.memberId &&
            normalizeContextBrainItemText(carried.text) === text,
        ))
    ) {
      ungrounded += 1;
      continue;
    }

    const textKey = `${item.sectionKey}\u0000${text.toLowerCase()}`;
    if (seenKeys.has(item.stableKey) || seenTexts.has(textKey)) {
      duplicate += 1;
      continue;
    }
    if (kept.length >= contextBrainItemsPerSectionMaximum) {
      invalid += 1;
      continue;
    }
    seenKeys.add(item.stableKey);
    seenTexts.add(textKey);
    kept.push(
      Object.freeze({
        sectionKey: item.sectionKey,
        position: kept.length + 1,
        text,
        origin: item.origin,
        stableKey: item.stableKey,
        pinned: item.pinned,
        evidence: Object.freeze(
          evidenceRows.map((row, index) =>
            Object.freeze({ ...row, position: index + 1 }),
          ),
        ),
      }),
    );
  }

  const seniorityCovered = (keptBySection.get("seniority")?.length ?? 0) > 0;
  return Object.freeze({
    scope: draft.scope,
    sections: Object.freeze(
      sections.map((sectionKey) =>
        Object.freeze({
          sectionKey,
          coverage:
            (keptBySection.get(sectionKey)?.length ?? 0) > 0
              ? ("covered" as const)
              : ("not_covered" as const),
        }),
      ),
    ),
    items: Object.freeze(
      sections.flatMap((section) => keptBySection.get(section)!),
    ),
    seniorityBand:
      draft.scope === "role" &&
      seniorityCovered &&
      isValidRoleBrainSeniorityBand(draft.seniorityBand)
        ? draft.seniorityBand
        : null,
    dropped: Object.freeze({ ungrounded, duplicate, invalid }),
  });
}
