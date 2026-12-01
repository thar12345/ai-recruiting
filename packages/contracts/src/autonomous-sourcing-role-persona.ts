import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaSchemaVersion,
  checkAutonomousSourcingRolePersona,
  checkAutonomousSourcingRolePersonaSet,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaCheck,
  type AutonomousSourcingRolePersonaRefusal,
  type AutonomousSourcingRolePersonaRules,
  type AutonomousSourcingRolePersonaSetCheck,
  type AutonomousSourcingRolePersonaSetRules,
} from "@provena/domain";
import { z } from "zod";

import { autonomousSourcingPersonaTextMentionsProtectedAttribute } from "./autonomous-sourcing-persona.ts";

/**
 * PRO-782. The Role persona as a strict value: the eight objective fields of
 * the closed list, schema version 2, and a label and a rationale beside them.
 * An unknown key anywhere is refused, so no free-text criteria, keywords or
 * skills field can be smuggled in; a requirement that is not one of the fields
 * belongs to the judge.
 *
 * The schema checks structure only. Every limit and rule lives in
 * `@provena/domain`, the one rule set the SQL executor mirrors. The parsers
 * below add the age and gender screen, which needs this package's word lists,
 * and run it before the domain rules, as the per-company persona does, so a
 * screened title that the band clamp would drop still refuses the persona.
 * Output that does not pass is refused, never repaired.
 */

const specSchema = z
  .object({
    currentEmployers: z.array(z.uuid()),
    educationLevel: z.enum(autonomousSourcingRolePersonaEducationLevels),
    employment: z.enum(autonomousSourcingPersonaEmployments),
    experienceYears: z
      .object({ max: z.number().int().nullable(), min: z.number().int() })
      .strict(),
    locations: z.array(z.string()),
    minTenureMonths: z.number().int(),
    pastEmployers: z.array(z.uuid()),
    schemaVersion: z.literal(autonomousSourcingRolePersonaSchemaVersion),
    titles: z.array(z.string()),
  })
  .strict();

export const autonomousSourcingRolePersonaSpecSchema = specSchema;

export const autonomousSourcingRolePersonaSchema = z
  .object({
    label: z.string(),
    rationale: z.string(),
    spec: specSchema,
  })
  .strict();

export type AutonomousSourcingRolePersonaJson = z.infer<
  typeof autonomousSourcingRolePersonaSchema
>;

function refuse(
  reason: "unknown_field" | "shape_invalid" | "protected_attribute",
  path: string,
): AutonomousSourcingRolePersonaRefusal {
  return Object.freeze({ outcome: "refused", path, reason });
}

/** The root of a single persona is named `persona`, the root of a set item is `personas[i]`. */
function joinPath(prefix: string, path: readonly PropertyKey[]): string {
  if (prefix === "" && path.length === 0) return "persona";
  let text = prefix;
  for (const segment of path) {
    text +=
      typeof segment === "number"
        ? `[${String(segment)}]`
        : `${text === "" ? "" : "."}${String(segment)}`;
  }
  return text;
}

function shapeRefusal(
  error: z.ZodError,
  prefix: string,
): AutonomousSourcingRolePersonaRefusal {
  const unknown = error.issues.find(
    (issue) => issue.code === "unrecognized_keys",
  );
  if (unknown?.code === "unrecognized_keys") {
    return refuse(
      "unknown_field",
      joinPath(prefix, [...unknown.path, unknown.keys[0] ?? ""]),
    );
  }
  const first = error.issues[0];
  return refuse(
    "shape_invalid",
    first === undefined ? prefix : joinPath(prefix, first.path),
  );
}

function firstProtectedAttributePath(
  persona: AutonomousSourcingRolePersonaJson,
): string | null {
  const mentions = autonomousSourcingPersonaTextMentionsProtectedAttribute;
  const title = persona.spec.titles.findIndex(mentions);
  if (title >= 0) return `spec.titles[${String(title)}]`;
  const location = persona.spec.locations.findIndex(mentions);
  if (location >= 0) return `spec.locations[${String(location)}]`;
  if (mentions(persona.label)) return "label";
  if (mentions(persona.rationale)) return "rationale";
  return null;
}

function parseAt(
  value: unknown,
  rules: AutonomousSourcingRolePersonaRules,
  prefix: string,
): AutonomousSourcingRolePersonaCheck {
  const parsed = autonomousSourcingRolePersonaSchema.safeParse(value);
  if (!parsed.success) {
    return shapeRefusal(parsed.error, prefix);
  }
  const protectedPath = firstProtectedAttributePath(parsed.data);
  if (protectedPath !== null) {
    return refuse(
      "protected_attribute",
      prefix === "" ? protectedPath : `${prefix}.${protectedPath}`,
    );
  }
  const checked = checkAutonomousSourcingRolePersona(parsed.data, rules);
  if (checked.outcome === "accepted" || prefix === "") return checked;
  return Object.freeze({ ...checked, path: `${prefix}.${checked.path}` });
}

/**
 * One persona from untrusted input: the strict shape, then the age and gender
 * screen over every title, place, the label and the rationale, then the domain
 * rules and the band clamp. The first failure refuses the whole persona.
 */
export function parseAutonomousSourcingRolePersona(
  value: unknown,
  rules: AutonomousSourcingRolePersonaRules,
): AutonomousSourcingRolePersonaCheck {
  return parseAt(value, rules, "");
}

/**
 * A set of personas from untrusted input: every item is parsed as above, with
 * its index in the refusal path (`personas[1].spec.titles[0]`), and the set
 * rules run on the accepted personas.
 */
export function parseAutonomousSourcingRolePersonaSet(
  value: unknown,
  rules: AutonomousSourcingRolePersonaRules &
    AutonomousSourcingRolePersonaSetRules,
): AutonomousSourcingRolePersonaSetCheck {
  if (!Array.isArray(value)) return refuse("shape_invalid", "personas");
  const accepted: AutonomousSourcingRolePersona[] = [];
  const items: readonly unknown[] = value;
  for (const [index, item] of items.entries()) {
    const checked = parseAt(item, rules, `personas[${String(index)}]`);
    if (checked.outcome === "refused") return checked;
    accepted.push(checked.persona);
  }
  return checkAutonomousSourcingRolePersonaSet(accepted, rules);
}
