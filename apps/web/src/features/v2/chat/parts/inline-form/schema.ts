import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

const draftRoleKeys = [
  "roleTitle",
  "company",
  "hiringManager",
  "location",
] as const;
const companyKeys = ["name", "domain"] as const;

function fieldSchema<const Keys extends readonly [string, ...string[]]>(
  keys: Keys,
) {
  return z.object({
    key: z.enum(keys),
    label: textSchema,
    required: z.boolean(),
    value: z.string().optional(),
    placeholder: textSchema.optional(),
  });
}

function formSchema<
  const Intent extends string,
  const Keys extends readonly [string, ...string[]],
>(intent: Intent, keys: Keys) {
  return z.object({
    intent: z.literal(intent),
    title: textSchema,
    fields: z.array(fieldSchema(keys)).min(1),
    submitLabel: textSchema,
    proposalId: textSchema,
  });
}

/**
 * The screen forms' own required rules, so a payload can never offer a form
 * that the New role or Add company screens would not accept.
 */
const requiredKeysByIntent = {
  draftRole: ["roleTitle", "company"],
  company: ["name"],
} as const;

export const inlineFormSchema = z
  .discriminatedUnion("intent", [
    formSchema("draftRole", draftRoleKeys),
    formSchema("company", companyKeys),
  ])
  .superRefine((form, context) => {
    const keys = form.fields.map(({ key }) => key);

    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        path: ["fields"],
        message: "Field keys must be unique.",
      });
    }

    for (const key of requiredKeysByIntent[form.intent]) {
      const field = form.fields.find((candidate) => candidate.key === key);

      if (field?.required !== true) {
        context.addIssue({
          code: "custom",
          path: ["fields"],
          message: `The ${key} field must be present and required.`,
        });
      }
    }
  });

export type InlineFormData = z.infer<typeof inlineFormSchema>;

export const inlineFormSkeleton: V2ChatSkeletonShape = "card";
