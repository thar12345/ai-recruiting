import { z } from "zod";

import { partialDateDayBounds } from "@provena/domain";

export const sourcingProfileMaximumEmploymentEntries = 10;
export const sourcingProfileMaximumSchoolEntries = 10;
export const sourcingProfileMaximumDegreeLength = 300;
export const sourcingProfileMaximumEducationLocationLength = 300;
export const sourcingProfileMaximumDescriptionLength = 4_000;

const partialCalendarDateSchema = z
  .object({
    precision: z.enum(["day", "month", "year"]),
    value: z.string(),
  })
  .strict()
  .refine((value) => partialDateDayBounds(value) !== null, {
    message: "Invalid partial calendar date.",
  });

const collectionEvidenceSchema = z
  .object({
    invalidWithinLimitCount: z.number().int().nonnegative().nullable(),
    omittedByLimitCount: z.number().int().nonnegative().nullable(),
    receivedCount: z.number().int().nonnegative().nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    const values = [
      value.invalidWithinLimitCount,
      value.omittedByLimitCount,
      value.receivedCount,
    ];
    const known = values.every((entry) => entry !== null);
    const unknown = values.every((entry) => entry === null);
    if (!known && !unknown) {
      context.addIssue({
        code: "custom",
        message: "Collection evidence must be entirely known or unknown.",
      });
    }
  });

const employmentEntrySchema = z
  .object({
    companyId: z.number().int().positive().nullable(),
    employerName: z.string().min(1).max(300).nullable(),
    endDate: partialCalendarDateSchema.nullable(),
    startDate: partialCalendarDateSchema.nullable(),
    title: z.string().min(1).max(300).nullable(),
  })
  .strict();

const schoolEntrySchema = z
  .object({
    degree: z
      .string()
      .min(1)
      .max(sourcingProfileMaximumDegreeLength)
      .nullable(),
    degreeTruncated: z.boolean(),
    description: z
      .string()
      .min(1)
      .max(sourcingProfileMaximumDescriptionLength)
      .nullable(),
    descriptionTruncated: z.boolean(),
    endDate: partialCalendarDateSchema.nullable(),
    location: z
      .string()
      .min(1)
      .max(sourcingProfileMaximumEducationLocationLength)
      .nullable(),
    locationTruncated: z.boolean(),
    name: z.string().min(1).max(300),
    startDate: partialCalendarDateSchema.nullable(),
  })
  .strict();

/**
 * The immutable, Search-scoped candidate profile written prospectively by
 * Sourcing. It includes only provider response paths whose returned shape is
 * established; contact and arbitrary provider fields have no place in this
 * contract.
 */
export const sourcingProfileV3Schema = z
  .object({
    collectionEvidence: z
      .object({
        currentEmployment: collectionEvidenceSchema,
        pastEmployment: collectionEvidenceSchema,
        schools: collectionEvidenceSchema,
      })
      .strict(),
    currentCompanyName: z.string().min(1).max(300).nullable(),
    currentEmployment: z
      .array(employmentEntrySchema)
      .max(sourcingProfileMaximumEmploymentEntries),
    currentTitle: z.string().min(1).max(300).nullable(),
    fullName: z.string().min(1).max(300),
    headline: z.string().min(1).max(500).nullable(),
    linkedinUrl: z
      .string()
      .regex(/^https:\/\/www\.linkedin\.com\/in\/[\p{L}\p{N}_-]{1,200}$/u)
      .nullable(),
    location: z.string().min(1).max(300).nullable(),
    pastEmployment: z
      .array(employmentEntrySchema)
      .max(sourcingProfileMaximumEmploymentEntries),
    photoUrl: z
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === "https:")
      .nullable(),
    schemaVersion: z.literal(3),
    schools: z
      .array(schoolEntrySchema)
      .max(sourcingProfileMaximumSchoolEntries),
  })
  .strict()
  .superRefine((profile, context) => {
    const collections = [
      [
        "currentEmployment",
        profile.currentEmployment.length,
        sourcingProfileMaximumEmploymentEntries,
        profile.collectionEvidence.currentEmployment,
      ],
      [
        "pastEmployment",
        profile.pastEmployment.length,
        sourcingProfileMaximumEmploymentEntries,
        profile.collectionEvidence.pastEmployment,
      ],
      [
        "schools",
        profile.schools.length,
        sourcingProfileMaximumSchoolEntries,
        profile.collectionEvidence.schools,
      ],
    ] as const;

    for (const [name, savedCount, limit, evidence] of collections) {
      if (evidence.receivedCount === null) {
        if (savedCount !== 0) {
          context.addIssue({
            code: "custom",
            message: "Unknown collection evidence cannot accompany entries.",
            path: [name],
          });
        }
        continue;
      }
      const invalid = evidence.invalidWithinLimitCount ?? 0;
      const omitted = evidence.omittedByLimitCount ?? 0;
      const expectedOmitted = Math.max(0, evidence.receivedCount - limit);
      const retainedWindow = Math.min(evidence.receivedCount, limit);
      if (
        omitted !== expectedOmitted ||
        invalid > retainedWindow ||
        retainedWindow - invalid !== savedCount
      ) {
        context.addIssue({
          code: "custom",
          message: "Collection evidence contradicts the saved entries.",
          path: ["collectionEvidence", name],
        });
      }
    }
  });

const sourcingProfileLegacySchema = z
  .record(z.string(), z.unknown())
  .refine(
    (profile) =>
      profile.schemaVersion === undefined ||
      profile.schemaVersion === 1 ||
      profile.schemaVersion === 2,
    { message: "Legacy profiles may only declare schema version 1 or 2." },
  );

/**
 * Persistence accepts intentionally broad v1/v2 records for compatibility,
 * while v3 is closed and fully validated. A malformed object declaring v3
 * cannot fall through the legacy branch.
 */
export const sourcingProfileSnapshotSchema = z.union([
  sourcingProfileV3Schema,
  sourcingProfileLegacySchema,
]);

export type SourcingProfileV3 = z.infer<typeof sourcingProfileV3Schema>;
