import {
  contextItemMaximumBytes,
  normalizeContextItemTitle,
} from "./client-context-item.ts";
import {
  transcriptUploadExtensions,
  transcriptUploadMediaTypes,
} from "./role-brain-transcript.ts";

/**
 * What a Member can say an item is. The three connector-only kinds, a chat thread, an email thread
 * and an org chart, are not offered because a Member has no way to give them the one-message-per-line
 * shape they are split by. The database door checks the same four values.
 */
export const memberContextItemKinds = Object.freeze([
  "meeting_transcript",
  "job_description",
  "document",
  "note",
] as const);

export type MemberContextItemKind = (typeof memberContextItemKinds)[number];

export function isMemberContextItemKind(
  value: unknown,
): value is MemberContextItemKind {
  return (
    typeof value === "string" &&
    (memberContextItemKinds as readonly string[]).includes(value)
  );
}

/** The same ceiling as an intake transcript and as a connector item. */
export const memberContextItemMaximumBytes = contextItemMaximumBytes;

/**
 * Why a Member's text is refused before the database is asked. `unsupported_file` is the one wrong
 * file answer: a name, a type, a header or an encoding the upload does not accept.
 */
export const memberContextItemRefusalCodes = Object.freeze([
  "invalid_request",
  "empty_content",
  "invalid_text",
  "too_large",
  "unsupported_file",
] as const);

export type MemberContextItemRefusalCode =
  (typeof memberContextItemRefusalCodes)[number];

export type MemberContextItemSourceGroup = "member_paste" | "member_upload";

export type MemberContextItem = Readonly<{
  kind: MemberContextItemKind;
  sourceGroup: MemberContextItemSourceGroup;
  /** Normalized the way the database stores a title. */
  title: string;
  /**
   * The text exactly as given or decoded. A byte-order mark and the line endings are left for the
   * database to normalize, so the stored digest never depends on which side did it.
   */
  content: string;
}>;

export type MemberContextItemResult =
  | Readonly<{ ok: true; value: MemberContextItem }>
  | Readonly<{ ok: false; code: MemberContextItemRefusalCode }>;

export type MemberContextPasteInput = Readonly<{
  kind: unknown;
  title: unknown;
  text: unknown;
}>;

/** Every field is checked at run time, because an upload reaches here from a form. */
export type MemberContextUploadInput = Readonly<{
  kind: unknown;
  title: unknown;
  bytes: unknown;
  filename: unknown;
  mediaType: unknown;
}>;

const maximumFilenameCharacters = 255;
const forbiddenControlPattern =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const nonSpacePattern = /[^\s﻿]/u;
const textEncoder = new TextEncoder();

function refusal(
  code: MemberContextItemRefusalCode,
): Extract<MemberContextItemResult, { ok: false }> {
  return Object.freeze({ ok: false, code });
}

/** The checks both ways of giving text share, after the size has been checked. */
function checkedText(
  kind: MemberContextItemKind,
  sourceGroup: MemberContextItemSourceGroup,
  title: string,
  text: string,
): MemberContextItemResult {
  if (!text.isWellFormed() || forbiddenControlPattern.test(text)) {
    return refusal("invalid_text");
  }
  if (!nonSpacePattern.test(text)) return refusal("empty_content");
  return Object.freeze({
    ok: true,
    value: Object.freeze({ kind, sourceGroup, title, content: text }),
  });
}

/**
 * The shape the add door requires of pasted text, checked before the door is called so a bad
 * request costs nothing. The size is checked before the text, and a refusal never carries any of it.
 */
export function parseMemberContextPaste(
  input: MemberContextPasteInput,
): MemberContextItemResult {
  const title = normalizeContextItemTitle(input.title);
  if (
    !isMemberContextItemKind(input.kind) ||
    title === null ||
    typeof input.text !== "string"
  ) {
    return refusal("invalid_request");
  }
  if (textEncoder.encode(input.text).byteLength > memberContextItemMaximumBytes)
    return refusal("too_large");
  return checkedText(input.kind, "member_paste", title, input.text);
}

/**
 * The shape the add door requires of an uploaded `.md`, `.txt` or `.vtt` file. Any of the three
 * types may carry any kind. A file the upload cannot read as text, by name, declared type, encoding
 * or WebVTT header, is `unsupported_file`.
 */
export function parseMemberContextUpload(
  input: MemberContextUploadInput,
): MemberContextItemResult {
  const title = normalizeContextItemTitle(input.title);
  if (!isMemberContextItemKind(input.kind) || title === null) {
    return refusal("invalid_request");
  }
  const bytes: unknown = input.bytes;
  const filename: unknown = input.filename;
  const declaredType: unknown = input.mediaType;
  if (
    !(bytes instanceof Uint8Array) ||
    typeof filename !== "string" ||
    typeof declaredType !== "string"
  ) {
    return refusal("unsupported_file");
  }
  if (bytes.byteLength > memberContextItemMaximumBytes) {
    return refusal("too_large");
  }
  if (
    filename === "" ||
    filename.length > maximumFilenameCharacters ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("..") ||
    forbiddenControlPattern.test(filename)
  ) {
    return refusal("unsupported_file");
  }
  const dotIndex = filename.lastIndexOf(".");
  const extension = dotIndex < 0 ? "" : filename.slice(dotIndex).toLowerCase();
  const checkedExtension = transcriptUploadExtensions.find(
    (candidate) => candidate === extension,
  );
  if (checkedExtension === undefined) return refusal("unsupported_file");
  const mediaType = declaredType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (!transcriptUploadMediaTypes[checkedExtension].includes(mediaType)) {
    return refusal("unsupported_file");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return refusal("unsupported_file");
  }
  if (checkedExtension === ".vtt") {
    const firstLine = text
      .replace(/^﻿/u, "")
      .split(/\r\n?|\n/u, 1)[0]
      ?.trim();
    if (firstLine !== "WEBVTT") return refusal("unsupported_file");
  }
  return checkedText(input.kind, "member_upload", title, text);
}
