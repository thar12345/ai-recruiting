import {
  normalizeCompanyMatchText,
  normalizeCompanyWebsiteDomain,
} from "@provena/domain";
import { z } from "zod";

import { textMentionsProtectedAttribute } from "./sourcing-checklist.ts";
import { isCanonicalWireLiteral } from "./sourcing-search-spec.ts";

/**
 * PRO-643. What the target company agent is allowed to return for one Role: the
 * companies whose people could fill it, the companies related to the client, and
 * the companies a Role Brain anti-pattern rules out. The model sees short ids
 * (`a1`, `a2`) for the anti-patterns and never a stored key; code maps them back.
 *
 * The answer is read entry by entry: an entry that is not usable is dropped and
 * counted, never reworded, and the entries that stand are the ones the model
 * wrote. A company that sits on two lists keeps one place, and an answer that is
 * not the three lists, or that states a protected attribute, is invalid as a whole.
 */

export const autonomousSourcingTargetCompanyLimits = Object.freeze({
  antiPatternExclusionsMaximum: 40,
  clientAffiliatesMaximum: 20,
  domainLength: 253,
  nameLength: 200,
  reasonLength: 300,
  recommendedMaximum: 40,
});

/**
 * What the request builder sends, cut after the text is masked. The job
 * description limit is generous because a posting is long, and the item limit is
 * the one the persona door applies to a Role Brain item.
 */
export const autonomousSourcingTargetCompanyInputLimits = Object.freeze({
  approvedCompaniesMaximum: 20,
  companyBrainItemsMaximum: 40,
  itemLength: 1_000,
  jobDescriptionLength: 12_000,
  roleBrainItemsPerSectionMaximum: 20,
});

const limits = autonomousSourcingTargetCompanyLimits;

export const autonomousSourcingClientAffiliateRelations = Object.freeze([
  "parent",
  "subsidiary",
  "sister",
] as const);

export type AutonomousSourcingClientAffiliateRelation =
  (typeof autonomousSourcingClientAffiliateRelations)[number];

export const autonomousSourcingTargetCompanyAntiPatternRefPattern =
  /^a[0-9]{1,2}$/u;

/** One trimmed, control-free line. A reason may be longer than a wire literal. */
function isSingleLine(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

// ---------------------------------------------------------------------------
// What the agent returned, read entry by entry
// ---------------------------------------------------------------------------

/**
 * Why one entry, or part of one, was not kept. The model's answer is read entry
 * by entry: one unusable company must not waste a paid call, and each drop is
 * counted under one of these closed reasons so a rejected answer can be
 * diagnosed without any of the model's text.
 *
 * - `domain_cleared`: the domain is not a bare host, so it is null and the name
 *   is kept.
 * - `entry_malformed`: the entry is not an object or a field has the wrong type.
 * - `name_unusable`, `reason_unusable`, `relation_invalid`: the entry is dropped.
 * - `repeated_company`: the same company, by normalized name or by domain,
 *   already holds a place in this answer.
 * - `over_limit`: past the first N of a list.
 * - `anti_pattern_ref_unknown`: the entry's anti-pattern is not one of the items
 *   sent. The resolver counts it, because only it knows the items sent.
 */
export const autonomousSourcingTargetCompanyDropReasons = Object.freeze([
  "anti_pattern_ref_unknown",
  "domain_cleared",
  "entry_malformed",
  "name_unusable",
  "over_limit",
  "reason_unusable",
  "relation_invalid",
  "repeated_company",
] as const);

export type AutonomousSourcingTargetCompanyDropReason =
  (typeof autonomousSourcingTargetCompanyDropReasons)[number];

export type AutonomousSourcingTargetCompanyListCounts = Readonly<{
  antiPatternExclusions: number;
  clientAffiliates: number;
  recommended: number;
}>;

/** A rule that failed and where, as a code and a path, never model text. */
export type AutonomousSourcingTargetCompanyAnswerIssue = Readonly<{
  /** A drop reason, a Zod issue code, `protected_attribute`, `output_not_json` or `refusal_unreadable`. */
  code: string;
  /** `recommended.3.domain`, `recommended.3`, or `$` for the whole answer. */
  path: string;
}>;

export const autonomousSourcingTargetCompanyAnswerIssueLimit = 20;

/**
 * What became of an answer, in counts and paths only. It is stored on the build
 * (`answer_detail_json`) and its counts are logged.
 */
export type AutonomousSourcingTargetCompanyAnswerDetail = Readonly<{
  drops: Readonly<Record<AutonomousSourcingTargetCompanyDropReason, number>>;
  issues: readonly AutonomousSourcingTargetCompanyAnswerIssue[];
  /** Entries kept per list, or null when the answer failed as a whole. */
  kept: AutonomousSourcingTargetCompanyListCounts | null;
  reason: AutonomousSourcingTargetCompanyInvalidReason | null;
  /** Entries received per list, or null when the lists could not be read. */
  received: AutonomousSourcingTargetCompanyListCounts | null;
  result: "invalid" | "kept";
  schemaVersion: 1;
}>;

export function emptyAutonomousSourcingTargetCompanyDrops(): Record<
  AutonomousSourcingTargetCompanyDropReason,
  number
> {
  return {
    anti_pattern_ref_unknown: 0,
    domain_cleared: 0,
    entry_malformed: 0,
    name_unusable: 0,
    over_limit: 0,
    reason_unusable: 0,
    relation_invalid: 0,
    repeated_company: 0,
  };
}

/** The entries that stand, each with its anti-pattern reference as the model wrote it. */
export type AutonomousSourcingTargetCompanyNormalizedAnswer = Readonly<{
  antiPatternExclusions: readonly Readonly<{
    /** Null when the model wrote no usable reference, which names no item. */
    antiPatternRef: string | null;
    domain: string | null;
    /** Its place in the list the model wrote, so a later drop names the right entry. */
    index: number;
    name: string;
  }>[];
  clientAffiliates: readonly Readonly<{
    domain: string | null;
    name: string;
    relation: AutonomousSourcingClientAffiliateRelation;
  }>[];
  recommended: readonly Readonly<{
    domain: string | null;
    name: string;
    reason: string;
  }>[];
}>;

export type NormalizeAutonomousSourcingTargetCompanyAnswerResult =
  | Readonly<{
      answer: AutonomousSourcingTargetCompanyNormalizedAnswer;
      detail: AutonomousSourcingTargetCompanyAnswerDetail;
      outcome: "normalized";
    }>
  | Readonly<{
      detail: AutonomousSourcingTargetCompanyAnswerDetail;
      outcome: "invalid";
      reason: AutonomousSourcingTargetCompanyInvalidReason;
    }>;

/** The three lists, each an array of anything: the one shape an answer must have. */
const answerShapeSchema = z
  .object({
    antiPatternExclusions: z.array(z.unknown()),
    clientAffiliates: z.array(z.unknown()),
    recommended: z.array(z.unknown()),
  })
  .strict();

function pathOf(segments: readonly PropertyKey[]): string {
  return segments.length === 0
    ? "$"
    : segments.map((segment) => String(segment)).join(".");
}

/** One trimmed single line with its whitespace collapsed and its form fixed. */
function cleanLine(value: string): string {
  return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}

type ListKey = keyof AutonomousSourcingTargetCompanyListCounts;

const identityOrder: readonly ListKey[] = [
  "clientAffiliates",
  "antiPatternExclusions",
  "recommended",
];

type Entry = Readonly<{
  antiPatternRef?: string | null;
  domain: string | null;
  name: string;
  reason?: string;
  relation?: AutonomousSourcingClientAffiliateRelation;
}>;

type ReadEntry =
  | Readonly<{ entry: Entry; clearedDomain: boolean }>
  | Readonly<{ drop: AutonomousSourcingTargetCompanyDropReason }>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEntry(list: ListKey, raw: unknown): ReadEntry {
  if (!isRecord(raw) || typeof raw.name !== "string")
    return { drop: "entry_malformed" };
  if (
    raw.domain !== undefined &&
    raw.domain !== null &&
    typeof raw.domain !== "string"
  )
    return { drop: "entry_malformed" };
  const name = cleanLine(raw.name);
  if (!isCanonicalWireLiteral(name) || normalizeCompanyMatchText(name) === "")
    return { drop: "name_unusable" };

  let domain: string | null = null;
  let clearedDomain = false;
  if (typeof raw.domain === "string") {
    domain = normalizeCompanyWebsiteDomain(raw.domain);
    clearedDomain = domain === null;
  }

  if (list === "recommended") {
    if (typeof raw.reason !== "string") return { drop: "entry_malformed" };
    const reason = cleanLine(raw.reason);
    if (!isSingleLine(reason) || reason.length > limits.reasonLength)
      return { drop: "reason_unusable" };
    return { clearedDomain, entry: { domain, name, reason } };
  }
  if (list === "clientAffiliates") {
    if (typeof raw.relation !== "string") return { drop: "entry_malformed" };
    const relation = autonomousSourcingClientAffiliateRelations.find(
      (candidate) => candidate === raw.relation,
    );
    if (relation === undefined) return { drop: "relation_invalid" };
    return { clearedDomain, entry: { domain, name, relation } };
  }
  const ref = raw.antiPatternRef;
  if (ref !== undefined && typeof ref !== "string")
    return { drop: "entry_malformed" };
  return {
    clearedDomain,
    entry: {
      antiPatternRef:
        typeof ref === "string" &&
        autonomousSourcingTargetCompanyAntiPatternRefPattern.test(ref)
          ? ref
          : null,
      domain,
      name,
    },
  };
}

const listMaximum: Readonly<Record<ListKey, number>> = {
  antiPatternExclusions: limits.antiPatternExclusionsMaximum,
  clientAffiliates: limits.clientAffiliatesMaximum,
  recommended: limits.recommendedMaximum,
};

function invalid(
  reason: AutonomousSourcingTargetCompanyInvalidReason,
  issues: readonly AutonomousSourcingTargetCompanyAnswerIssue[],
  received: AutonomousSourcingTargetCompanyListCounts | null,
): NormalizeAutonomousSourcingTargetCompanyAnswerResult {
  return Object.freeze({
    detail: Object.freeze({
      drops: Object.freeze(emptyAutonomousSourcingTargetCompanyDrops()),
      issues: Object.freeze(
        issues.slice(0, autonomousSourcingTargetCompanyAnswerIssueLimit),
      ),
      kept: null,
      reason,
      received,
      result: "invalid" as const,
      schemaVersion: 1 as const,
    }),
    outcome: "invalid" as const,
    reason,
  });
}

/**
 * The answer as the code can use it, read entry by entry. An unusable domain
 * becomes null and the company is kept; an entry whose name, reason or relation
 * is unusable is dropped; the first of a repeated company stands, with the
 * client's affiliates and the anti-pattern exclusions taking a place before the
 * recommendations, so a company that is both excluded and recommended stays
 * excluded; and a list over its limit keeps its first entries. Every drop is
 * counted by reason.
 *
 * The whole answer still fails when it is not an object with the three lists, or
 * when any recommendation's reason states or asks for an age, a generation or a
 * gender. Nothing here throws on model text, and nothing it returns carries any.
 */
export function normalizeAutonomousSourcingTargetCompanyAnswer(
  output: unknown,
): NormalizeAutonomousSourcingTargetCompanyAnswerResult {
  const shape = answerShapeSchema.safeParse(output);
  if (!shape.success) {
    return invalid(
      "output_invalid",
      shape.error.issues.map((issue) => ({
        code: /^[a-z_]{1,40}$/u.test(issue.code) ? issue.code : "invalid",
        path: pathOf(issue.path),
      })),
      null,
    );
  }
  const lists = shape.data;
  const received: AutonomousSourcingTargetCompanyListCounts = {
    antiPatternExclusions: lists.antiPatternExclusions.length,
    clientAffiliates: lists.clientAffiliates.length,
    recommended: lists.recommended.length,
  };

  const findings = autonomousSourcingTargetCompanyProtectedAttributeFindings({
    recommended: lists.recommended.map((raw) => ({
      reason:
        isRecord(raw) && typeof raw.reason === "string"
          ? cleanLine(raw.reason)
          : "",
    })),
  });
  if (findings.length > 0) {
    return invalid(
      "protected_attribute",
      findings.map((finding) => ({
        code: "protected_attribute",
        path: finding.path.replace(/\[(\d+)\]/gu, ".$1"),
      })),
      received,
    );
  }

  const drops = emptyAutonomousSourcingTargetCompanyDrops();
  const issues: AutonomousSourcingTargetCompanyAnswerIssue[] = [];
  const noteDrop = (
    reason: AutonomousSourcingTargetCompanyDropReason,
    path: string,
  ) => {
    drops[reason] += 1;
    issues.push({ code: reason, path });
  };

  const readLists = new Map<ListKey, { entry: Entry; index: number }[]>();
  for (const list of identityOrder) {
    const kept: { entry: Entry; index: number }[] = [];
    lists[list].forEach((raw, index) => {
      const read = readEntry(list, raw);
      if ("drop" in read) {
        noteDrop(read.drop, `${list}.${String(index)}`);
        return;
      }
      if (read.clearedDomain)
        noteDrop("domain_cleared", `${list}.${String(index)}.domain`);
      kept.push({ entry: read.entry, index });
    });
    readLists.set(list, kept);
  }

  const seen = new Set<string>();
  const standing = new Map<ListKey, { entry: Entry; index: number }[]>();
  for (const list of identityOrder) {
    const keptHere: { entry: Entry; index: number }[] = [];
    for (const { entry, index } of readLists.get(list) ?? []) {
      const identities = [`name:${normalizeCompanyMatchText(entry.name)}`];
      if (entry.domain !== null) identities.push(`domain:${entry.domain}`);
      if (identities.some((identity) => seen.has(identity))) {
        noteDrop("repeated_company", `${list}.${String(index)}`);
        continue;
      }
      for (const identity of identities) seen.add(identity);
      keptHere.push({ entry, index });
    }
    const maximum = listMaximum[list];
    for (let index = maximum; index < keptHere.length; index += 1)
      noteDrop("over_limit", `${list}.${String(index)}`);
    standing.set(list, keptHere.slice(0, maximum));
  }

  const recommended = (standing.get("recommended") ?? []).map(({ entry }) =>
    Object.freeze({
      domain: entry.domain,
      name: entry.name,
      reason: entry.reason ?? "",
    }),
  );
  const clientAffiliates = (standing.get("clientAffiliates") ?? []).flatMap(
    ({ entry }) =>
      entry.relation === undefined
        ? []
        : [
            Object.freeze({
              domain: entry.domain,
              name: entry.name,
              relation: entry.relation,
            }),
          ],
  );
  const antiPatternExclusions = (
    standing.get("antiPatternExclusions") ?? []
  ).map(({ entry, index }) =>
    Object.freeze({
      antiPatternRef: entry.antiPatternRef ?? null,
      domain: entry.domain,
      index,
      name: entry.name,
    }),
  );
  return Object.freeze({
    answer: Object.freeze({
      antiPatternExclusions: Object.freeze(antiPatternExclusions),
      clientAffiliates: Object.freeze(clientAffiliates),
      recommended: Object.freeze(recommended),
    }),
    detail: Object.freeze({
      drops: Object.freeze(drops),
      issues: Object.freeze(
        issues.slice(0, autonomousSourcingTargetCompanyAnswerIssueLimit),
      ),
      kept: Object.freeze({
        antiPatternExclusions: antiPatternExclusions.length,
        clientAffiliates: clientAffiliates.length,
        recommended: recommended.length,
      }),
      reason: null,
      received: Object.freeze(received),
      result: "kept" as const,
      schemaVersion: 1 as const,
    }),
    outcome: "normalized" as const,
  });
}

const domainJsonSchema = {
  maxLength: limits.domainLength,
  minLength: 1,
  type: ["string", "null"],
} as const;

const nameJsonSchema = {
  maxLength: limits.nameLength,
  minLength: 1,
  type: "string",
} as const;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI in
 * strict mode: every key is required and nothing else is allowed. The answer
 * normalizer above stays authoritative for what the provider returns, including
 * what a schema cannot say (a normalized domain, and a company on one list).
 */
export const autonomousSourcingTargetCompanyAgentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    antiPatternExclusions: {
      items: {
        additionalProperties: false,
        properties: {
          antiPatternRef: { pattern: "^a[0-9]{1,2}$", type: "string" },
          domain: domainJsonSchema,
          name: nameJsonSchema,
        },
        required: ["name", "domain", "antiPatternRef"],
        type: "object",
      },
      maxItems: limits.antiPatternExclusionsMaximum,
      type: "array",
    },
    clientAffiliates: {
      items: {
        additionalProperties: false,
        properties: {
          domain: domainJsonSchema,
          name: nameJsonSchema,
          relation: {
            enum: [...autonomousSourcingClientAffiliateRelations],
            type: "string",
          },
        },
        required: ["name", "domain", "relation"],
        type: "object",
      },
      maxItems: limits.clientAffiliatesMaximum,
      type: "array",
    },
    recommended: {
      items: {
        additionalProperties: false,
        properties: {
          domain: domainJsonSchema,
          name: nameJsonSchema,
          reason: {
            maxLength: limits.reasonLength,
            minLength: 1,
            type: "string",
          },
        },
        required: ["name", "domain", "reason"],
        type: "object",
      },
      maxItems: limits.recommendedMaximum,
      type: "array",
    },
  },
  required: ["recommended", "clientAffiliates", "antiPatternExclusions"],
  type: "object",
} as const);

/**
 * Why a whole answer was not kept: the reasons the resolver names. None carries
 * model text. A single unusable entry is not one of them: it is dropped and
 * counted under a drop reason, because one bad company must not waste a paid call.
 */
export const autonomousSourcingTargetCompanyInvalidReasons = Object.freeze([
  "output_invalid",
  "protected_attribute",
] as const);

export type AutonomousSourcingTargetCompanyInvalidReason =
  (typeof autonomousSourcingTargetCompanyInvalidReasons)[number];

export type AutonomousSourcingTargetCompanyProtectedAttributeFinding =
  Readonly<{
    /** `recommended[2].reason`. */
    path: string;
  }>;

/**
 * The one place the engine decides that a recommendation's reason states or
 * asks for an age, a generation or a gender. A later widening of the screen
 * changes this function and nothing else. Today it is the chat sourcing screen:
 * age and gender only, leaning to refusing, and "10 years" is not an age. A
 * company's name is not screened, because the screen would refuse a company
 * whose name holds one of the words.
 */
export function autonomousSourcingTargetCompanyProtectedAttributeFindings(
  answer: Readonly<{ recommended: readonly Readonly<{ reason: string }>[] }>,
): readonly AutonomousSourcingTargetCompanyProtectedAttributeFinding[] {
  const findings: AutonomousSourcingTargetCompanyProtectedAttributeFinding[] =
    [];
  answer.recommended.forEach((company, index) => {
    if (textMentionsProtectedAttribute(company.reason)) {
      findings.push({ path: `recommended[${index}].reason` });
    }
  });
  return Object.freeze(findings);
}
