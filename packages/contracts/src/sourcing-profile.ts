import { z } from "zod";

import {
  normalizeCompanyWebsiteDomain,
  partialDateDayBounds,
} from "@provena/domain";

/** v3 kept this at 10; v4 (S1, PRO-300) raises it to 20 so a checklist
 * requirement about an older stint has more history to check before falling
 * back to `employmentTruncated`. */
export const sourcingProfileMaximumEmploymentEntries = 20;
export const sourcingProfileMaximumSchoolEntries = 10;
export const sourcingProfileMaximumDegreeLength = 300;
/** The longest `profileText` a v5 profile stores. */
export const sourcingProfileMaximumTextLength = 4_000;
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

/** v4 entries may also carry the employer's bare website domain, already in
 * `normalizeCompanyWebsiteDomain` canonical form. The browser draws that
 * domain's favicon; no logo is stored and the field is never model input. */
const employmentEntryV4Schema = employmentEntrySchema
  .extend({
    employerDomain: z
      .string()
      .min(1)
      .max(253)
      .refine((value) => normalizeCompanyWebsiteDomain(value) === value, {
        message: "Employer domain must be a canonical bare hostname.",
      })
      .nullable()
      .optional(),
  })
  .strict();

/** v3's own historical bound -- kept as a literal rather than the exported
 * constant above, which v4 (S1, PRO-300) repoints to 20, so a legacy v3
 * snapshot's shape stays exactly what it always was. */
const sourcingProfileV3MaximumEmploymentEntries = 10;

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
      .max(sourcingProfileV3MaximumEmploymentEntries),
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
      .max(sourcingProfileV3MaximumEmploymentEntries),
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
        sourcingProfileV3MaximumEmploymentEntries,
        profile.collectionEvidence.currentEmployment,
      ],
      [
        "pastEmployment",
        profile.pastEmployment.length,
        sourcingProfileV3MaximumEmploymentEntries,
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

/**
 * v4 (S1, PRO-300): the same shape as v3, widened to
 * `sourcingProfileMaximumEmploymentEntries` (20) entries per employment array
 * and carrying `collectionEvidence.employmentTruncated` -- true when either
 * employment array actually lost entries to that limit, false when the
 * provider's full history fit, and null when collection evidence itself is
 * unknown. The checklist evaluator reads this flag to mark a requirement
 * `unverified` (rather than `fail`) when an older stint it would need is not
 * in the twenty read. Each v4 employment entry may also carry an optional
 * `employerDomain` (see `employmentEntryV4Schema`); snapshots written before it
 * existed simply omit it.
 */
export const sourcingProfileV4Schema = z
  .object({
    collectionEvidence: z
      .object({
        currentEmployment: collectionEvidenceSchema,
        employmentTruncated: z.boolean().nullable(),
        pastEmployment: collectionEvidenceSchema,
        schools: collectionEvidenceSchema,
      })
      .strict(),
    currentCompanyName: z.string().min(1).max(300).nullable(),
    currentEmployment: z
      .array(employmentEntryV4Schema)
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
      .array(employmentEntryV4Schema)
      .max(sourcingProfileMaximumEmploymentEntries),
    photoUrl: z
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === "https:")
      .nullable(),
    schemaVersion: z.literal(4),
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

    const currentTruncated =
      (profile.collectionEvidence.currentEmployment.omittedByLimitCount ?? 0) >
      0;
    const pastTruncated =
      (profile.collectionEvidence.pastEmployment.omittedByLimitCount ?? 0) > 0;
    const evidenceKnown =
      profile.collectionEvidence.currentEmployment.receivedCount !== null &&
      profile.collectionEvidence.pastEmployment.receivedCount !== null;
    const expectedTruncated = evidenceKnown
      ? currentTruncated || pastTruncated
      : null;
    if (profile.collectionEvidence.employmentTruncated !== expectedTruncated) {
      context.addIssue({
        code: "custom",
        message:
          "employmentTruncated must match whether either employment array actually lost entries to the limit.",
        path: ["collectionEvidence", "employmentTruncated"],
      });
    }
  });

export type SourcingProfileV4 = z.infer<typeof sourcingProfileV4Schema>;

/**
 * v5 (PRO-481): a profile read from Exa people search, built field by field
 * from the provider's structured entity. Employers carry the provider's own
 * text company id; schools carry the degree text and plain years; there is no
 * collection evidence, because Exa returns each
 * entity whole. `exaPersonId` is the provider's stable person id,
 * `linkedinUrl` the canonical lowercase `https://www.linkedin.com/in/<slug>`
 * form that suppression also uses, and `observedAt` the provider's last-crawl
 * date. Nothing reachable by contact enrichment has a place here.
 *
 * `profileText` is the scrubbed About and Experience text of the provider's
 * markdown profile (`sourcing-profile-text.ts` in `@provena/application`): no
 * name, link, email, gendered pronoun or graduation statement. It is read only
 * by the profile judge; every other reader of a snapshot picks the fields it
 * needs and ignores it, and redaction replaces the whole snapshot.
 */
const employmentEntryV5Schema = z
  .object({
    employerName: z.string().min(1).max(300).nullable(),
    endDate: partialCalendarDateSchema.nullable(),
    location: z.string().min(1).max(300).nullable(),
    providerCompanyId: z.string().min(1).max(200).nullable(),
    startDate: partialCalendarDateSchema.nullable(),
    title: z.string().min(1).max(300).nullable(),
  })
  .strict();

const schoolEntryV5Schema = z
  .object({
    degree: z
      .string()
      .min(1)
      .max(sourcingProfileMaximumDegreeLength)
      .nullable(),
    endYear: z.number().int().min(1900).max(2100).nullable(),
    name: z.string().min(1).max(300),
    startYear: z.number().int().min(1900).max(2100).nullable(),
  })
  .strict();

export const sourcingProfileV5Schema = z
  .object({
    currentCompanyName: z.string().min(1).max(300).nullable(),
    currentEmployment: z
      .array(employmentEntryV5Schema)
      .max(sourcingProfileMaximumEmploymentEntries),
    currentTitle: z.string().min(1).max(300).nullable(),
    exaPersonId: z.string().min(1).max(200),
    firstName: z.string().min(1).max(300).nullable(),
    fullName: z.string().min(1).max(300),
    headline: z.string().min(1).max(500).optional(),
    linkedinUrl: z
      .string()
      .regex(/^https:\/\/www\.linkedin\.com\/in\/[\p{Ll}\p{N}_-]{1,200}$/u),
    location: z.string().min(1).max(300).nullable(),
    observedAt: z.iso.datetime({ offset: true }).nullable(),
    pastEmployment: z
      .array(employmentEntryV5Schema)
      .max(sourcingProfileMaximumEmploymentEntries),
    photoUrl: z
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === "https:")
      .optional(),
    profileText: z
      .string()
      .min(1)
      .max(sourcingProfileMaximumTextLength)
      .optional(),
    schemaVersion: z.literal(5),
    schools: z
      .array(schoolEntryV5Schema)
      .max(sourcingProfileMaximumSchoolEntries),
  })
  .strict();

export type SourcingProfileV5 = z.infer<typeof sourcingProfileV5Schema>;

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
 * while v3 to v5 are closed and fully validated. A malformed object
 * declaring v3, v4 or v5 cannot fall through the legacy branch.
 */
export const sourcingProfileSnapshotSchema = z.union([
  sourcingProfileV5Schema,
  sourcingProfileV4Schema,
  sourcingProfileV3Schema,
  sourcingProfileLegacySchema,
]);

export type SourcingProfileV3 = z.infer<typeof sourcingProfileV3Schema>;
