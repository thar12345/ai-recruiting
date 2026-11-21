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
 * Output that does not match exactly is invalid, never repaired: a cut-off or
 * reworded list would read as a different list of companies, and a company that
 * sits on two lists has no single meaning.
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

const nameSchema = z
  .string()
  .max(limits.nameLength)
  .refine(isCanonicalWireLiteral, "A name must be a trimmed single line.")
  .refine(
    (name) => normalizeCompanyMatchText(name) !== "",
    "A name must hold a letter or a digit.",
  );

/** A bare, lower-case host exactly as `normalizeCompanyWebsiteDomain` writes it, or null. */
const domainSchema = z
  .string()
  .min(1)
  .max(limits.domainLength)
  .refine(
    (domain) => normalizeCompanyWebsiteDomain(domain) === domain,
    "A domain must be a bare host with no scheme, path or www.",
  )
  .nullable();

const reasonSchema = z
  .string()
  .max(limits.reasonLength)
  .refine(isSingleLine, "A reason must be one trimmed line.");

const recommendedSchema = z
  .object({ domain: domainSchema, name: nameSchema, reason: reasonSchema })
  .strict();

const clientAffiliateSchema = z
  .object({
    domain: domainSchema,
    name: nameSchema,
    relation: z.enum(autonomousSourcingClientAffiliateRelations),
  })
  .strict();

const antiPatternExclusionSchema = z
  .object({
    antiPatternRef: z
      .string()
      .regex(autonomousSourcingTargetCompanyAntiPatternRefPattern),
    domain: domainSchema,
    name: nameSchema,
  })
  .strict();

type NamedCompany = Readonly<{ domain: string | null; name: string }>;

/**
 * A company is the same company by its normalized name or by its domain. A
 * company on two lists, or twice on one, is refused: the three lists feed three
 * different decisions and none may be read as another.
 */
function refuseRepeatedCompanies(
  lists: readonly Readonly<{
    entries: readonly NamedCompany[];
    key: string;
  }>[],
  context: z.RefinementCtx,
): void {
  const seen = new Map<string, string>();
  for (const { entries, key } of lists) {
    entries.forEach((entry, index) => {
      const identities = [`name:${normalizeCompanyMatchText(entry.name)}`];
      if (entry.domain !== null) identities.push(`domain:${entry.domain}`);
      for (const identity of identities) {
        const first = seen.get(identity);
        if (first === undefined) {
          seen.set(identity, key);
          continue;
        }
        context.addIssue({
          code: "custom",
          message:
            first === key
              ? "A company must appear once in a list."
              : "A company must appear in one list only.",
          path: [key, index],
        });
        return;
      }
    });
  }
}

export const autonomousSourcingTargetCompanyAgentOutputSchema = z
  .object({
    antiPatternExclusions: z
      .array(antiPatternExclusionSchema)
      .max(limits.antiPatternExclusionsMaximum),
    clientAffiliates: z
      .array(clientAffiliateSchema)
      .max(limits.clientAffiliatesMaximum),
    recommended: z.array(recommendedSchema).max(limits.recommendedMaximum),
  })
  .strict()
  .superRefine((answer, context) => {
    refuseRepeatedCompanies(
      [
        { entries: answer.recommended, key: "recommended" },
        { entries: answer.clientAffiliates, key: "clientAffiliates" },
        { entries: answer.antiPatternExclusions, key: "antiPatternExclusions" },
      ],
      context,
    );
  });

export type AutonomousSourcingTargetCompanyAgentOutput = z.infer<
  typeof autonomousSourcingTargetCompanyAgentOutputSchema
>;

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
 * strict mode: every key is required and nothing else is allowed. The Zod
 * boundary above stays authoritative for what the provider returns, including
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
 * Why an answer was not kept: the reasons the resolver names. None of them is
 * repaired, and none carries model text. An anti-pattern reference the model was
 * never shown is not one of them: that one entry is dropped and recorded, because
 * one bad reference must not waste a paid call.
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
