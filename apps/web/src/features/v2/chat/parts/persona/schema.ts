import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const personaFieldCodes = [
  "titles",
  "employment",
  "experience",
  "tenure",
  "locations",
] as const;

const personaFieldCodeSchema = z.enum(personaFieldCodes);

export type PersonaFieldCode = z.infer<typeof personaFieldCodeSchema>;

/**
 * A persona as the agent last wrote it. Field values are display strings so a
 * change is a plain string comparison; labels are codes so every word of
 * chrome comes from copy. Version 1 has nothing to compare with, so it has no
 * changes; every later version lists what moved since the one before.
 */
export const personaSchema = z
  .object({
    /** The target company the persona searches. */
    name: textSchema,
    version: z.number().int().min(1),
    fields: z
      .array(z.object({ label: personaFieldCodeSchema, value: textSchema }))
      .min(1),
    rationale: textSchema,
    origin: z.object({
      kind: z.literal("agent"),
      cycle: z.number().int().min(1),
      roleBrainVersion: z.number().int().min(1).nullable(),
    }),
    changes: z.array(
      z.object({
        field: personaFieldCodeSchema,
        before: textSchema,
        after: textSchema,
      }),
    ),
  })
  .superRefine((persona, context) => {
    const values = new Map<PersonaFieldCode, string>();

    persona.fields.forEach(({ label, value }, index) => {
      if (values.has(label)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate field ${label}`,
          path: ["fields", index, "label"],
        });
      }
      values.set(label, value);
    });

    if (persona.version === 1 && persona.changes.length > 0) {
      context.addIssue({
        code: "custom",
        message: "Version 1 has no earlier version to compare with",
        path: ["changes"],
      });
    }
    if (persona.version > 1 && persona.changes.length === 0) {
      context.addIssue({
        code: "custom",
        message: "A later version lists what changed",
        path: ["changes"],
      });
    }

    const changed = new Set<PersonaFieldCode>();

    persona.changes.forEach(({ field, before, after }, index) => {
      if (changed.has(field)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate change to ${field}`,
          path: ["changes", index, "field"],
        });
      }
      changed.add(field);

      if (!values.has(field)) {
        context.addIssue({
          code: "custom",
          message: `${field} is not a field of this persona`,
          path: ["changes", index, "field"],
        });
      } else if (values.get(field) !== after) {
        context.addIssue({
          code: "custom",
          message: "A change ends on the field's current value",
          path: ["changes", index, "after"],
        });
      }
      if (before === after) {
        context.addIssue({
          code: "custom",
          message: "A change moves the value",
          path: ["changes", index, "after"],
        });
      }
    });
  });

export type PersonaData = z.infer<typeof personaSchema>;

export const personaSkeleton: V2ChatSkeletonShape = "card";
