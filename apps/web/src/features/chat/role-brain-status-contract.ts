import { z } from "zod";

/**
 * What `GET /api/roles/{roleId}/role-brain/status` answers: the facts a chat
 * transcript card needs to follow an extraction it started, and nothing a
 * person wrote. Every field is a token, a count or an id, so the answer carries
 * no transcript line, Role Brain text, speaker or provider message. The server
 * and the browser both import this file, so it holds no server-only code.
 */
const uuid = z.uuid();
const count = z.number().int().min(0);
const token = z.string().regex(/^[a-z0-9_]{1,64}$/u);

export const roleBrainStatusResponseSchema = z.strictObject({
  /** Where the current Role Brain stands with approval, which happens on the Role's page. */
  approval: z.enum([
    "none",
    "not_approved",
    "approved",
    "changed_since_approval",
  ]),
  currentVersionNumber: count.nullable(),
  /** The newest weekly or refinement comparison, which a Role with a Role Brain gets. */
  diff: z
    .strictObject({
      changeSetId: uuid,
      errorCode: token.nullable(),
      proposalCount: count,
      status: z.enum([
        "applied",
        "dead_lettered",
        "failed",
        "pending",
        "processing",
        "reviewable",
        "stale",
      ]),
      transcriptId: uuid,
    })
    .nullable(),
  /** The newest first-extraction job. */
  generation: z
    .strictObject({
      errorCode: token.nullable(),
      jobId: uuid,
      status: z.enum([
        "cancelled",
        "dead_lettered",
        "failed",
        "pending",
        "processing",
        "succeeded",
      ]),
      transcriptId: uuid,
    })
    .nullable(),
  itemCount: count,
});

export type RoleBrainStatusResponse = z.infer<
  typeof roleBrainStatusResponseSchema
>;

export type RoleBrainExtractionKind = "generation" | "refinement";

export type RoleBrainExtractionProgress =
  | Readonly<{ phase: "extracting" }>
  | Readonly<{ itemCount: number; phase: "done" }>
  | Readonly<{ changeCount: number; phase: "done_refinement" }>
  | Readonly<{ errorCode: string | null; phase: "failed" }>
  /** A newer transcript or Role Brain change took this extraction's place. */
  | Readonly<{ phase: "superseded" }>;

const extracting: RoleBrainExtractionProgress = Object.freeze({
  phase: "extracting",
});
const superseded: RoleBrainExtractionProgress = Object.freeze({
  phase: "superseded",
});

/**
 * What the status says about the extraction of one transcript. The card started
 * that extraction, so the newest job or comparison for another transcript means
 * a later transcript took its place, and no job yet means it is still being
 * queued.
 */
export function roleBrainExtractionProgress(
  status: RoleBrainStatusResponse,
  started: Readonly<{ kind: RoleBrainExtractionKind; transcriptId: string }>,
): RoleBrainExtractionProgress {
  if (started.kind === "generation") {
    const job = status.generation;
    if (job === null) return extracting;
    if (job.transcriptId !== started.transcriptId) return superseded;
    switch (job.status) {
      case "pending":
      case "processing":
        return extracting;
      case "succeeded":
        return Object.freeze({
          itemCount: status.itemCount,
          phase: "done" as const,
        });
      case "cancelled":
      case "dead_lettered":
      case "failed":
        return Object.freeze({
          errorCode: job.errorCode,
          phase: "failed" as const,
        });
    }
  }
  const changeSet = status.diff;
  if (changeSet === null) return extracting;
  if (changeSet.transcriptId !== started.transcriptId) return superseded;
  switch (changeSet.status) {
    case "pending":
    case "processing":
      return extracting;
    case "reviewable":
    case "applied":
      return Object.freeze({
        changeCount: changeSet.proposalCount,
        phase: "done_refinement" as const,
      });
    case "stale":
      return superseded;
    case "dead_lettered":
    case "failed":
      return Object.freeze({
        errorCode: changeSet.errorCode,
        phase: "failed" as const,
      });
  }
}

const generationFailureKeys = {
  claim_lease_expired: "generation.errors.expired",
  configuration_unavailable: "generation.errors.configuration",
  provider_authentication_failed: "generation.errors.authentication",
  provider_credits_exhausted: "generation.errors.credits",
  provider_incomplete: "generation.errors.incomplete",
  provider_permission_denied: "generation.errors.permission",
  provider_rate_limited: "generation.errors.rateLimited",
  provider_refused: "generation.errors.refused",
  provider_timeout: "generation.errors.timeout",
  provider_unavailable: "generation.errors.unavailable",
  provider_unknown_failure: "generation.errors.unknown",
  role_brain_evidence_invalid: "generation.errors.invalidOutput",
  role_brain_output_invalid: "generation.errors.invalidOutput",
  stale_superseded: "generation.errors.superseded",
} as const satisfies Readonly<Record<string, string>>;

const diffFailureKeys = {
  configuration_unavailable: "diff.providerErrors.configuration",
  provider_authentication_failed: "diff.providerErrors.authentication",
  provider_credits_exhausted: "diff.providerErrors.credits",
  provider_incomplete: "diff.providerErrors.incomplete",
  provider_permission_denied: "diff.providerErrors.permission",
  provider_rate_limited: "diff.providerErrors.rateLimited",
  provider_unavailable: "diff.providerErrors.unavailable",
  provider_unknown_failure: "diff.providerErrors.unknown",
} as const satisfies Readonly<Record<string, string>>;

export type RoleBrainFailureMessageKey =
  | (typeof generationFailureKeys)[keyof typeof generationFailureKeys]
  | (typeof diffFailureKeys)[keyof typeof diffFailureKeys]
  | "diff.providerErrors.provider"
  | "generation.errors.provider";

function keyFor<K extends string, V extends string>(
  table: Readonly<Record<K, V>>,
  code: string | null,
): V | null {
  const entry = Object.entries<V>(table).find(([known]) => known === code);
  return entry === undefined ? null : entry[1];
}

/**
 * The Role page's wording for why an extraction failed, as a key under
 * `Product.Role.overview.brain`. A code the page has no wording for, and none at
 * all, get its general line, so a failure is never drawn as a raw code.
 */
export function roleBrainFailureMessageKey(
  kind: RoleBrainExtractionKind,
  errorCode: string | null,
): RoleBrainFailureMessageKey {
  return kind === "generation"
    ? (keyFor(generationFailureKeys, errorCode) ?? "generation.errors.provider")
    : (keyFor(diffFailureKeys, errorCode) ?? "diff.providerErrors.provider");
}
