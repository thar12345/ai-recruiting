import type { SourcingReviewFacetsProfile } from "@provena/application";
import { normalizeCompanyWebsiteDomain } from "@provena/domain";
import {
  sourcingProfileMaximumDegreeLength,
  sourcingProfileMaximumDescriptionLength,
  sourcingProfileMaximumEducationLocationLength,
  sourcingProfileMaximumEmploymentEntries,
  sourcingProfileMaximumSchoolEntries,
} from "@provena/contracts";
import { z } from "zod";

/**
 * One candidate's saved profile as the Review facets door reads it, which the
 * Candidates tab's detail answer and the chat's candidate cards both carry. The
 * server and the browser both import this file, so it carries no server-only
 * code. The browser parses every answer with it, because a profile is personal
 * data drawn into the page and its photo and links are followed.
 *
 * The bounds repeat the decoder's own (`decodeCandidateReviewProfile`): an
 * answer outside them did not come from it.
 */
const shortText = z.string().max(300);
const partialDate = z.strictObject({
  precision: z.enum(["day", "month", "year"]),
  value: z.string().min(1).max(10),
});
const httpsUrl = z
  .string()
  .max(2048)
  .refine(
    (value) => URL.canParse(value) && new URL(value).protocol === "https:",
  );
const count = z.number().int().min(0).nullable();
const collectionEvidence = z.strictObject({
  invalidWithinLimitCount: count,
  omittedByLimitCount: count,
  receivedCount: count,
});
const employerDomain = z
  .string()
  .max(253)
  .refine((value) => normalizeCompanyWebsiteDomain(value) === value);
const position = z.strictObject({
  employerDomain: employerDomain.nullable(),
  employerName: shortText.nullable(),
  endDate: partialDate.nullable(),
  startDate: partialDate.nullable(),
  title: shortText.nullable(),
});
const school = z.strictObject({
  degree: z.string().max(sourcingProfileMaximumDegreeLength).nullable(),
  degreeTruncated: z.boolean().nullable(),
  description: z
    .string()
    .max(sourcingProfileMaximumDescriptionLength)
    .nullable(),
  descriptionTruncated: z.boolean().nullable(),
  endDate: partialDate.nullable(),
  location: z
    .string()
    .max(sourcingProfileMaximumEducationLocationLength)
    .nullable(),
  locationTruncated: z.boolean().nullable(),
  name: shortText,
  startDate: partialDate.nullable(),
});

export const sourcingProfileResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    profile: z.strictObject({
      collectionEvidence: z.strictObject({
        currentEmployment: collectionEvidence,
        pastEmployment: collectionEvidence,
        schools: collectionEvidence,
      }),
      currentCompanyName: shortText.nullable(),
      currentEmployment: z
        .array(position)
        .max(sourcingProfileMaximumEmploymentEntries),
      currentTitle: shortText.nullable(),
      fullName: shortText.min(1),
      headline: z.string().max(500).nullable(),
      linkedinUrl: httpsUrl.nullable(),
      location: shortText.nullable(),
      pastEmployment: z
        .array(position)
        .max(sourcingProfileMaximumEmploymentEntries),
      photoUrl: httpsUrl.nullable(),
      richerDetailsSaved: z.boolean(),
      schools: z.array(school).max(sourcingProfileMaximumSchoolEntries),
    }),
    schemaVersion: z.number().int().min(1),
    status: z.literal("loaded"),
  }),
  z.strictObject({ status: z.literal("unsupported_profile") }),
]) satisfies z.ZodType<SourcingReviewFacetsProfile>;

export type SourcingProfileResponse = z.infer<
  typeof sourcingProfileResponseSchema
>;
