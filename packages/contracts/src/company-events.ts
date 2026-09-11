import { z } from "zod";

export const companyEventKinds = Object.freeze([
  "layoff",
  "shutdown",
  "acquisition",
  "hiring_freeze",
  "rto",
] as const);
export type CompanyEventKind = (typeof companyEventKinds)[number];

export const companyEventSources = Object.freeze([
  "layoffs_fyi",
  "warn",
  "member_csv",
] as const);
export type CompanyEventSource = (typeof companyEventSources)[number];

/** Stored with every row; layoffs.fyi data is used only with this attribution. */
export const companyEventAttribution = Object.freeze({
  layoffs_fyi: Object.freeze({
    label: "Layoffs.fyi",
    url: "https://layoffs.fyi/",
  }),
  member_csv: Object.freeze({ label: "Member CSV import", url: null }),
  warn: Object.freeze({ label: "WARN Act notice", url: null }),
} as const satisfies Record<
  CompanyEventSource,
  Readonly<{ label: string; url: string | null }>
>);

export const companyEventImportPolicyV1 = Object.freeze({
  maximumBytes: 1024 * 1024,
  maximumRowsPerCommand: 500,
  maximumRowsPerFeed: 5000,
  readLimit: 20,
} as const);

const domainPattern =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;
function boundedText(maximum: number) {
  return z
    .string()
    .min(1)
    .max(maximum)
    .refine((value) => value === value.trim() && !/\p{Cc}/u.test(value));
}
const eventDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value &&
      value >= "2000-01-01" &&
      value <= "2100-12-31"
    );
  });

/** One normalized, company-level event row. No person appears in it. */
export const companyEventRowSchema = z
  .object({
    affectedCount: z.number().int().min(0).max(10_000_000).nullable(),
    affectedPercentBp: z.number().int().min(0).max(10_000).nullable(),
    companyDomain: z.string().regex(domainPattern).max(253).nullable(),
    companyName: boundedText(300),
    eventDate: eventDateSchema,
    kind: z.enum(companyEventKinds),
    location: boundedText(200).nullable(),
    providerCompanyId: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
    sourceUrl: z
      .string()
      .max(2000)
      .regex(/^https:\/\/[^\s\p{Cc}]+$/u)
      .nullable(),
  })
  .strict();
export type CompanyEventRow = z.infer<typeof companyEventRowSchema>;

const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const companyEventImportResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      duplicateCount: countSchema,
      insertedCount: countSchema,
      outcome: z.literal("imported"),
      receivedCount: countSchema,
      schemaVersion: z.literal(1),
    })
    .strict()
    .refine(
      (value) =>
        value.insertedCount + value.duplicateCount === value.receivedCount,
    ),
  z
    .object({
      invalidRows: z.array(z.number().int().min(1).max(500)).min(1).max(20),
      outcome: z.literal("invalid_rows"),
      schemaVersion: z.literal(1),
    })
    .strict(),
  z
    .object({
      outcome: z.enum(["forbidden", "invalid_input"]),
      schemaVersion: z.literal(1),
    })
    .strict(),
]);
export type CompanyEventImportResult = z.infer<
  typeof companyEventImportResultSchema
>;

export const companyEventViewSchema = z
  .object({
    affectedCount: z.number().int().min(0).nullable(),
    affectedPercentBp: z.number().int().min(0).max(10_000).nullable(),
    attribution: z.string().min(1).max(100),
    attributionUrl: z.string().max(2000).nullable(),
    companyDomain: z.string().max(253).nullable(),
    companyName: z.string().min(1).max(300),
    eventDate: eventDateSchema,
    id: z.uuid(),
    kind: z.enum(companyEventKinds),
    location: z.string().max(200).nullable(),
    source: z.enum(companyEventSources),
    sourceUrl: z.string().max(2000).nullable(),
  })
  .strict();
export type CompanyEventView = z.infer<typeof companyEventViewSchema>;

export const loadCompanyEventsResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      events: z.array(companyEventViewSchema).max(50),
      outcome: z.literal("ready"),
      schemaVersion: z.literal(1),
      totalCount: countSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.enum(["forbidden", "invalid_input"]),
      schemaVersion: z.literal(1),
    })
    .strict(),
]);
export type LoadCompanyEventsResult = z.infer<
  typeof loadCompanyEventsResultSchema
>;
