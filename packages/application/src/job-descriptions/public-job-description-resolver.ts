export const JOB_DESCRIPTION_RESOLUTION_ERROR_CODES = Object.freeze([
  "invalid_url",
  "blocked_destination",
  "redirect_limit",
  "timeout",
  "http_status",
  "too_large",
  "unsupported_mime",
  "login_required",
  "empty",
  "extraction_failed",
] as const);

export type JobDescriptionResolutionErrorCode =
  (typeof JOB_DESCRIPTION_RESOLUTION_ERROR_CODES)[number];

export type JobDescriptionSourceFamily =
  "ashby" | "generic" | "google_docs" | "greenhouse" | "lever" | "notion";

export type JobDescriptionSourceKind =
  "jobposting_jsonld" | "plain_text" | "visible_html";

export type ResolvedPublicJobDescription = Readonly<{
  canonicalSourceUrl: string;
  contentChecksum: string;
  contentClassification: "untrusted_public_job_description";
  extractorVersion: "jd-extraction-v1";
  retrievedAt: string;
  sourceFamily: JobDescriptionSourceFamily;
  sourceKind: JobDescriptionSourceKind;
  text: string;
}>;

export type PublicJobDescriptionResolutionError = Readonly<{
  code: JobDescriptionResolutionErrorCode;
  correlationId: string;
  kind: "job_description_resolution_failed";
}>;

export type PublicJobDescriptionResolution =
  | Readonly<{ ok: true; value: ResolvedPublicJobDescription }>
  | Readonly<{ error: PublicJobDescriptionResolutionError; ok: false }>;

export type ResolvePublicJobDescriptionInput = Readonly<{
  correlationId: string;
  sourceUrl: string;
}>;

export interface PublicJobDescriptionResolverPort {
  readonly resolve: (
    input: ResolvePublicJobDescriptionInput,
  ) => Promise<PublicJobDescriptionResolution>;
}

export function publicJobDescriptionResolutionFailure(
  code: JobDescriptionResolutionErrorCode,
  correlationId: string,
): PublicJobDescriptionResolution {
  return Object.freeze({
    error: Object.freeze({
      code,
      correlationId,
      kind: "job_description_resolution_failed" as const,
    }),
    ok: false as const,
  });
}

/** Convert an unexpected adapter failure to the same safe paste-fallback shape. */
export async function resolvePublicJobDescription(
  resolver: PublicJobDescriptionResolverPort,
  input: ResolvePublicJobDescriptionInput,
): Promise<PublicJobDescriptionResolution> {
  try {
    return await resolver.resolve(input);
  } catch {
    return publicJobDescriptionResolutionFailure(
      "extraction_failed",
      input.correlationId,
    );
  }
}
