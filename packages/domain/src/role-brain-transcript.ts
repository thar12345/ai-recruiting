export const transcriptMaximumBytes = 900_000;
export const transcriptMaximumLines = 10_000;
export const transcriptMaximumLineCharacters = 10_000;

export const transcriptUploadExtensions = [".md", ".txt", ".vtt"] as const;

export type TranscriptSourceKind = "granola_paste" | "granola_upload";

export type TranscriptLine = Readonly<{
  contentChecksum: string;
  lineNumber: number;
  speakerLabel: string | null;
  startedOffsetMs: number | null;
  text: string;
}>;

export type ParsedTranscript = Readonly<{
  byteCount: number;
  contentChecksum: string;
  lines: readonly TranscriptLine[];
  normalizedText: string;
  parserVersion: 1;
  sourceKind: TranscriptSourceKind;
}>;

export type ParsedTranscriptUpload = ParsedTranscript &
  Readonly<{
    extension: (typeof transcriptUploadExtensions)[number];
    mediaType: "text/markdown" | "text/plain" | "text/vtt";
    originalFilename: string;
  }>;

export type TranscriptParseErrorCode =
  | "binary"
  | "empty"
  | "invalid_filename"
  | "invalid_utf8"
  | "line_too_long"
  | "malformed_vtt"
  | "too_large"
  | "too_many_lines"
  | "unsupported_file";

export type TranscriptParseResult<T extends ParsedTranscript> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{
      error: Readonly<{ code: TranscriptParseErrorCode }>;
      ok: false;
    }>;

type UncheckedLine = Readonly<{
  speakerLabel: string | null;
  startedOffsetMs: number | null;
  text: string;
}>;

/**
 * The media types each upload extension may declare. Shared with the context item upload. Every
 * list is frozen, so no importer can widen what an upload accepts.
 */
export const transcriptUploadMediaTypes: Readonly<
  Record<(typeof transcriptUploadExtensions)[number], readonly string[]>
> = Object.freeze({
  ".md": Object.freeze(["text/markdown", "text/plain"]),
  ".txt": Object.freeze(["text/plain"]),
  ".vtt": Object.freeze(["text/vtt"]),
});
const forbiddenControlCharacters =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const speakerPrefix = /^([^:\n]{1,80}):[\t ]+(.+)$/u;
const vttVoicePrefix = /^<v(?:\.[^\s>]+)*\s+([^>]{1,80})>(.*)$/u;
const vttTiming =
  /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})[\t ]+-->[\t ]+(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})(?:[\t ].*)?$/u;

function failure(code: TranscriptParseErrorCode) {
  return Object.freeze({ error: Object.freeze({ code }), ok: false as const });
}

async function sha256(value: Uint8Array | string): Promise<string> {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function normalizedInput(value: string): string {
  const withoutBom = value.startsWith("\uFEFF") ? value.slice(1) : value;
  return withoutBom.replace(/\r\n?/gu, "\n");
}

function plainLines(value: string): readonly UncheckedLine[] {
  return value.split("\n").map((text) => {
    const speaker = speakerPrefix.exec(text);
    return Object.freeze({
      speakerLabel: speaker?.[1]?.trim() ?? null,
      startedOffsetMs: null,
      text: speaker?.[2] ?? text,
    });
  });
}

function timestampMilliseconds(
  hours: string | undefined,
  minutes: string,
  seconds: string,
  milliseconds: string,
): number | null {
  const hourValue = hours === undefined ? 0 : Number.parseInt(hours, 10);
  const minuteValue = Number.parseInt(minutes, 10);
  const secondValue = Number.parseInt(seconds, 10);
  const millisecondValue = Number.parseInt(milliseconds, 10);
  if (
    !Number.isSafeInteger(hourValue) ||
    minuteValue > 59 ||
    secondValue > 59
  ) {
    return null;
  }
  const value =
    ((hourValue * 60 + minuteValue) * 60 + secondValue) * 1_000 +
    millisecondValue;
  return Number.isSafeInteger(value) ? value : null;
}

function parseVtt(value: string): readonly UncheckedLine[] | null {
  const rows = value.split("\n");
  if (rows[0]?.trim() !== "WEBVTT") return null;

  const blocks = rows
    .slice(1)
    .join("\n")
    .split(/\n{2,}/u)
    .map((block) => block.split("\n").filter((line) => line.trim() !== ""))
    .filter((block) => block.length > 0);
  const result: UncheckedLine[] = [];

  for (const block of blocks) {
    const first = block[0]?.trim() ?? "";
    if (/^(NOTE|REGION|STYLE)(?:[\t ]|$)/u.test(first)) continue;

    let timingIndex = 0;
    if (!first.includes("-->")) timingIndex = 1;
    const timing = vttTiming.exec(block[timingIndex]?.trim() ?? "");
    if (timing === null || block.length <= timingIndex + 1) return null;
    const start = timestampMilliseconds(
      timing[1],
      timing[2]!,
      timing[3]!,
      timing[4]!,
    );
    const end = timestampMilliseconds(
      timing[5],
      timing[6]!,
      timing[7]!,
      timing[8]!,
    );
    if (start === null || end === null || end <= start) return null;

    for (const rawLine of block.slice(timingIndex + 1)) {
      const voice = vttVoicePrefix.exec(rawLine);
      const text = (voice?.[2] ?? rawLine).replace(/<[^>]*>/gu, "").trim();
      if (text === "") continue;
      result.push(
        Object.freeze({
          speakerLabel: voice?.[1]?.trim() ?? null,
          startedOffsetMs: start,
          text,
        }),
      );
    }
  }

  return result.length === 0 ? null : Object.freeze(result);
}

async function finalize(
  sourceKind: TranscriptSourceKind,
  rawBytes: Uint8Array,
  decodedText: string,
  lines: readonly UncheckedLine[],
): Promise<TranscriptParseResult<ParsedTranscript>> {
  const normalizedText = normalizedInput(decodedText);
  if (normalizedText.trim() === "" || lines.length === 0)
    return failure("empty");
  if (forbiddenControlCharacters.test(normalizedText)) return failure("binary");
  if (lines.length > transcriptMaximumLines) return failure("too_many_lines");
  if (
    lines.some(
      (line) => Array.from(line.text).length > transcriptMaximumLineCharacters,
    )
  ) {
    return failure("line_too_long");
  }

  const checkedLines = await Promise.all(
    lines.map(async (line, index): Promise<TranscriptLine> => {
      const lineNumber = index + 1;
      return Object.freeze({
        ...line,
        contentChecksum: await sha256(
          `${lineNumber}\u001f${line.speakerLabel ?? ""}\u001f${line.startedOffsetMs ?? ""}\u001f${line.text}`,
        ),
        lineNumber,
      });
    }),
  );

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      byteCount: rawBytes.byteLength,
      contentChecksum: await sha256(rawBytes),
      lines: Object.freeze(checkedLines),
      normalizedText,
      parserVersion: 1,
      sourceKind,
    }),
  });
}

/** Parse one pasted Granola transcript without silently truncating content. */
export async function parseTranscriptPaste(
  rawText: string,
): Promise<TranscriptParseResult<ParsedTranscript>> {
  const bytes = new TextEncoder().encode(rawText);
  if (bytes.byteLength > transcriptMaximumBytes) return failure("too_large");
  const normalizedText = normalizedInput(rawText);
  return finalize("granola_paste", bytes, rawText, plainLines(normalizedText));
}

/** Validate and parse a private Granola text, Markdown, or WebVTT upload. */
export async function parseTranscriptUpload(
  input: Readonly<{
    bytes: Uint8Array;
    filename: string;
    mediaType: string;
  }>,
): Promise<TranscriptParseResult<ParsedTranscriptUpload>> {
  if (input.bytes.byteLength > transcriptMaximumBytes)
    return failure("too_large");
  if (
    input.filename === "" ||
    input.filename.length > 255 ||
    input.filename.includes("/") ||
    input.filename.includes("\\") ||
    input.filename.includes("..") ||
    forbiddenControlCharacters.test(input.filename)
  ) {
    return failure("invalid_filename");
  }

  const dotIndex = input.filename.lastIndexOf(".");
  const extension = input.filename.slice(dotIndex).toLowerCase();
  if (!transcriptUploadExtensions.includes(extension as never)) {
    return failure("unsupported_file");
  }
  const checkedExtension =
    extension as (typeof transcriptUploadExtensions)[number];
  const mediaType =
    input.mediaType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (!transcriptUploadMediaTypes[checkedExtension].includes(mediaType)) {
    return failure("unsupported_file");
  }

  let decodedText: string;
  try {
    decodedText = new TextDecoder("utf-8", { fatal: true }).decode(input.bytes);
  } catch {
    return failure("invalid_utf8");
  }
  const normalizedText = normalizedInput(decodedText);
  const lines =
    checkedExtension === ".vtt"
      ? parseVtt(normalizedText)
      : plainLines(normalizedText);
  if (lines === null) return failure("malformed_vtt");
  const parsed = await finalize(
    "granola_upload",
    input.bytes,
    decodedText,
    lines,
  );
  if (!parsed.ok) return parsed;

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      ...parsed.value,
      extension: checkedExtension,
      mediaType: mediaType as ParsedTranscriptUpload["mediaType"],
      originalFilename: input.filename,
    }),
  });
}
