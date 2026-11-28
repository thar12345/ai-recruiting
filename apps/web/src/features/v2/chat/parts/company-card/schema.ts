import { z } from "zod";

import {
  companyIdSchema,
  countSchema,
  epochMsSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const companyCardFactFields = [
  "industry",
  "stage",
  "headcount",
  "location",
] as const;

export const companyCardTopics = [
  "pitch",
  "benefits",
  "process",
  "compensation",
  "culture",
] as const;

/** The most Company Brain items the card shows: the top ones, never a cut list. */
export const companyCardMaxBrainItems = 3;

const factSchema = z.object({
  field: z.enum(companyCardFactFields),
  value: textSchema,
});

const brainItemSchema = z.object({
  topic: z.enum(companyCardTopics),
  text: textSchema,
  /** The document the item came from. Every item has one. */
  source: textSchema,
  /** Epoch milliseconds, or null when the source is undated. */
  addedAt: epochMsSchema.nullable(),
});

const factsSchema = z
  .array(factSchema)
  .max(companyCardFactFields.length)
  .refine(
    (facts) => new Set(facts.map(({ field }) => field)).size === facts.length,
    { message: "A fact field appears once." },
  );

const identity = {
  companyId: companyIdSchema,
  name: textSchema,
  domain: textSchema.nullable(),
  roleCount: countSchema,
  facts: factsSchema,
};

export const companyCardSchema = z.discriminatedUnion("state", [
  z.object({
    ...identity,
    state: z.literal("ready"),
    brainItems: z.array(brainItemSchema).min(1).max(companyCardMaxBrainItems),
  }),
  z.object({ ...identity, state: z.literal("settingUp") }),
]);

export type CompanyCardData = z.infer<typeof companyCardSchema>;

export const companyCardSkeleton: V2ChatSkeletonShape = "card";
