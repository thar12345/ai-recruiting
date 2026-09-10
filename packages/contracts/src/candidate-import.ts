import { z } from "zod";

const nullableText = (maximum: number) =>
  z.string().trim().min(1).max(maximum).nullable();

export const candidateImportSourceSchema = z.enum([
  "candidate_csv",
  "linkedin_urls",
]);

export const candidateImportNormalizedRowSchema = z
  .object({
    company: nullableText(500),
    fullName: nullableText(500),
    linkedInUrl: z
      .string()
      .regex(/^linkedin\.com\/in\/[a-z0-9][a-z0-9._-]{0,199}$/u)
      .nullable(),
    location: nullableText(500),
    profileText: nullableText(20_000),
    title: nullableText(500),
  })
  .strict()
  .superRefine((row, context) => {
    if (
      row.linkedInUrl === null &&
      (row.fullName === null || row.company === null)
    )
      context.addIssue({ code: "custom", message: "missing_identity" });
  });

export const candidateImportCommitRowSchema = z
  .object({
    normalized: candidateImportNormalizedRowSchema,
    raw: z.record(z.string(), z.string().max(20_000)),
    rowNumber: z.number().int().min(1).max(51),
  })
  .strict();

export const candidateImportArtifactSchema = z
  .object({
    artifactId: z.uuid(),
    bucket: z.literal("candidate-imports"),
    mediaType: z.literal("text/csv"),
    objectPath: z
      .string()
      .regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/candidates\.csv$/u),
    originalFilename: z.string().trim().min(1).max(255),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    sizeBytes: z
      .number()
      .int()
      .min(1)
      .max(1024 * 1024),
  })
  .strict();

export const commitCandidateImportRequestSchema = z
  .object({
    artifact: candidateImportArtifactSchema.nullable(),
    correlationId: z.uuid(),
    idempotencyKey: z.uuid(),
    inputSha256: z.string().regex(/^[0-9a-f]{64}$/u),
    roleId: z.uuid(),
    rows: z.array(candidateImportCommitRowSchema).min(1).max(50),
    selectionSha256: z.string().regex(/^[0-9a-f]{64}$/u),
    source: candidateImportSourceSchema,
  })
  .strict()
  .superRefine((request, context) => {
    if ((request.source === "candidate_csv") !== (request.artifact !== null))
      context.addIssue({
        code: "custom",
        message: "artifact_source_mismatch",
        path: ["artifact"],
      });
    if (
      new Set(request.rows.map((row) => row.rowNumber)).size !==
      request.rows.length
    )
      context.addIssue({ code: "custom", message: "duplicate_row_number" });
  });

export const loadCandidateImportsRequestSchema = z
  .object({ roleId: z.uuid() })
  .strict();

export const repairCandidateImportRowRequestSchema = z
  .object({
    correlationId: z.uuid(),
    expectedRevision: z.number().int().positive(),
    idempotencyKey: z.uuid(),
    importId: z.uuid(),
    importRowId: z.uuid(),
    normalized: candidateImportNormalizedRowSchema,
    reason: z.string().trim().min(1).max(1000),
    selection: z
      .object({
        receiptId: z.uuid(),
        providerPersonId: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/u),
      })
      .strict()
      .optional(),
    roleId: z.uuid(),
  })
  .strict();

export const candidateImportRowResolutionSchema = z.enum([
  "ambiguous",
  "completed",
  "identity_conflict",
  "matched",
  "needs_information",
  "not_found",
  "pending",
  "provider_unavailable",
  "redacted",
]);

export const candidateImportRepairableRowResolutions = Object.freeze([
  "ambiguous",
  "identity_conflict",
  "needs_information",
  "provider_unavailable",
] as const);

export const candidateImportWorkspaceRowSchema = z
  .object({
    candidacyId: z.uuid().nullable(),
    errorCode: z.string().max(80).nullable(),
    id: z.uuid(),
    normalized: candidateImportNormalizedRowSchema,
    personId: z.uuid().nullable(),
    resolution: candidateImportRowResolutionSchema,
    revision: z.number().int().positive(),
    rowNumber: z.number().int().positive().max(51),
    selectionChoices: z
      .array(
        z
          .object({
            receiptId: z.uuid(),
            providerPersonId: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/u),
            fullName: z.string().min(1).max(500),
            company: z.string().max(500).nullable(),
            title: z.string().max(500).nullable(),
          })
          .strict(),
      )
      .max(2)
      .optional(),
  })
  .strict();

export const candidateImportWorkspaceItemSchema = z
  .object({
    completedAt: z.iso.datetime({ offset: true }).nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    failedRowCount: z.number().int().nonnegative(),
    id: z.uuid(),
    rowCount: z.number().int().min(1).max(50),
    rows: z.array(candidateImportWorkspaceRowSchema).max(50),
    runId: z.uuid(),
    source: candidateImportSourceSchema,
    status: z.enum([
      "cancelled",
      "dead_lettered",
      "failed",
      "pending",
      "processing",
      "succeeded",
    ]),
    succeededRowCount: z.number().int().nonnegative(),
  })
  .strict();

export const candidateImportWorkspaceSchema = z
  .object({
    companyId: z.uuid(),
    imports: z.array(candidateImportWorkspaceItemSchema).max(20),
    roleId: z.uuid(),
    schemaVersion: z.literal(1),
    urlLookupReleaseBlocked: z.literal(true),
  })
  .strict();

export type CandidateImportArtifact = z.output<
  typeof candidateImportArtifactSchema
>;
export type CandidateImportCommitRow = z.output<
  typeof candidateImportCommitRowSchema
>;
export type CandidateImportNormalizedRow = z.output<
  typeof candidateImportNormalizedRowSchema
>;
export type CandidateImportRowResolution = z.output<
  typeof candidateImportRowResolutionSchema
>;
export type CandidateImportSource = z.output<
  typeof candidateImportSourceSchema
>;
export type CandidateImportWorkspace = z.output<
  typeof candidateImportWorkspaceSchema
>;
export type CandidateImportWorkspaceItem = z.output<
  typeof candidateImportWorkspaceItemSchema
>;
export type CandidateImportWorkspaceRow = z.output<
  typeof candidateImportWorkspaceRowSchema
>;
export type CommitCandidateImportRequest = z.output<
  typeof commitCandidateImportRequestSchema
>;
export type LoadCandidateImportsRequest = z.output<
  typeof loadCandidateImportsRequestSchema
>;
export type RepairCandidateImportRowRequest = z.output<
  typeof repairCandidateImportRowRequestSchema
>;
