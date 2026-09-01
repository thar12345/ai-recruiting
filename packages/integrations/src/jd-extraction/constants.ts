export const JD_EXTRACTOR_VERSION = "jd-extraction-v1" as const;
export const JD_CONNECT_DEADLINE_MS = 2_000;
export const JD_TOTAL_DEADLINE_MS = 10_000;
export const JD_MAX_REDIRECTS = 5;
export const JD_MAX_COMPRESSED_BYTES = 2_097_152;
export const JD_MAX_DECOMPRESSED_BYTES = 2_097_152;
export const JD_MAX_OUTPUT_CHARACTERS = 250_000;
export const JD_MAX_URL_CHARACTERS = 2_048;
export const JD_MAX_HTML_MARKUP_TOKENS = 2_048;

export const JD_REQUEST_HEADERS = Object.freeze({
  accept: "text/plain, text/html;q=0.9, application/xhtml+xml;q=0.8",
  "accept-encoding": "gzip, deflate, br",
  "user-agent": "Provena-JD-Extractor/1",
});
