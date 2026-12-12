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

export const JD_NOTION_API_PATH = "/api/v3/loadPageChunk";
export const JD_NOTION_CHUNK_LIMIT = 100;
export const JD_NOTION_MAX_CHUNKS = 4;
export const JD_NOTION_MAX_BLOCKS = 2_000;
export const JD_NOTION_MAX_DEPTH = 12;
export const JD_NOTION_MAX_CHILDREN_PER_BLOCK = 2_000;
export const JD_NOTION_MAX_RICH_TEXT_SEGMENTS = 1_000;
export const JD_NOTION_MAX_CURSOR_ENTRIES = 64;
export const JD_NOTION_MAX_TABLE_COLUMNS = 64;
export const JD_NOTION_MAX_BLOCK_TYPE_CHARACTERS = 64;

export const JD_NOTION_REQUEST_HEADERS = Object.freeze({
  accept: "application/json",
  "accept-encoding": JD_REQUEST_HEADERS["accept-encoding"],
  "content-type": "application/json",
  "user-agent": JD_REQUEST_HEADERS["user-agent"],
});
