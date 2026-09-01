import "server-only";

export {
  JD_CONNECT_DEADLINE_MS,
  JD_EXTRACTOR_VERSION,
  JD_MAX_COMPRESSED_BYTES,
  JD_MAX_DECOMPRESSED_BYTES,
  JD_MAX_HTML_MARKUP_TOKENS,
  JD_MAX_OUTPUT_CHARACTERS,
  JD_MAX_REDIRECTS,
  JD_MAX_URL_CHARACTERS,
  JD_TOTAL_DEADLINE_MS,
} from "./constants.ts";
export {
  createPublicJobDescriptionResolver,
  type PublicResolverOptions,
} from "./resolver.ts";
export type {
  JdExtractionDurationBucket,
  JdExtractionSizeBucket,
  JdExtractionTelemetry,
  JdExtractionTelemetryEvent,
} from "./internal-types.ts";
