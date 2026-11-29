import {
  clientContextSourceGroups,
  isClientContextSourceGroup,
  type ClientContextSourceGroup,
} from "./client-context-source.ts";
import { transcriptMaximumBytes } from "./role-brain-transcript.ts";

/**
 * What kind of thing a context item is. The database checks the same seven
 * values, so a change here needs a migration.
 */
export const contextItemKinds = Object.freeze([
  "document",
  "job_description",
  "meeting_transcript",
  "chat_thread",
  "email_thread",
  "org_chart",
  "note",
] as const);

export type ContextItemKind = (typeof contextItemKinds)[number];

/**
 * Where an item is in its life: receiving while parts are missing, complete
 * once every part arrived, refused when it was too large or repeated an earlier
 * item, redacted after its text was removed. The database checks the same four
 * values.
 */
export const contextItemStatuses = Object.freeze([
  "receiving",
  "complete",
  "refused",
  "redacted",
] as const);

export type ContextItemStatus = (typeof contextItemStatuses)[number];

/** Why a stored item was refused. A refused item keeps no text. */
export const contextItemRefusalReasons = Object.freeze([
  "duplicate",
  "too_large",
] as const);

export type ContextItemRefusalReason =
  (typeof contextItemRefusalReasons)[number];

/** Why a connector call was refused before anything was stored. */
export const contextItemCallRefusalReasons = Object.freeze([
  "source_not_allowed",
  "limit_reached",
  "too_large",
] as const);

export type ContextItemCallRefusalReason =
  (typeof contextItemCallRefusalReasons)[number];

export function isContextItemKind(value: unknown): value is ContextItemKind {
  return (
    typeof value === "string" &&
    (contextItemKinds as readonly string[]).includes(value)
  );
}

export type ContextItemSegmentMode = "lines" | "paragraphs";

/**
 * How a kind is split into numbered segments: by line where each line is a
 * message or a row, by paragraph otherwise. The database function
 * `private.segment_context_item_text` does the splitting and takes the mode
 * from this table's kind list, which a parity test keeps equal.
 */
export const contextItemSegmentModes: Readonly<
  Record<ContextItemKind, ContextItemSegmentMode>
> = Object.freeze({
  document: "paragraphs",
  job_description: "paragraphs",
  meeting_transcript: "lines",
  chat_thread: "lines",
  email_thread: "lines",
  org_chart: "lines",
  note: "paragraphs",
});

export function contextItemSegmentMode(
  kind: ContextItemKind,
): ContextItemSegmentMode {
  return contextItemSegmentModes[kind];
}

/** Source groups only a Member can claim: an upload, a paste or Role intake. */
export const provenaContextSourceGroups = Object.freeze([
  "member_upload",
  "member_paste",
  "role_intake",
] as const);

export type ProvenaContextSourceGroup =
  (typeof provenaContextSourceGroups)[number];

/** Every value `app.context_items.source_group` accepts. */
export const contextItemSourceGroups = Object.freeze([
  ...clientContextSourceGroups,
  ...provenaContextSourceGroups,
] as const);

export type ContextItemSourceGroup = (typeof contextItemSourceGroups)[number];

/**
 * The most characters one call may carry. This is the one named per-call limit:
 * the tool description states it to the assistant and the door refuses more.
 * Nobody has measured how faithfully an assistant copies long text, so the
 * pilot (MC-30) measures it and may lower this number.
 */
export const contextItemPartMaximumCharacters = 100_000;

/** The most bytes all parts of one item may total: the intake transcript ceiling. */
export const contextItemMaximumBytes = transcriptMaximumBytes;

export const contextItemMaximumParts = 50;
export const contextItemMaximumSegments = 20_000;
export const contextItemSegmentMaximumCharacters = 10_000;

/** An item still missing parts this long after its first part is never extracted. */
export const contextItemReceivingLifetimeHours = 24;

/** What one connection may add per UTC day. */
export const contextItemDailyItemCap = 200;
export const contextItemDailyByteCap = 25_000_000;

const maximumOriginLabelCharacters = 200;
const maximumTitleCharacters = 300;
const maximumSourceUrlCharacters = 2048;
const earliestSourceDate = "1990-01-01";
const whitespaceRunPattern = /\s+/gu;
const controlPattern = /\p{Cc}/u;
const keyPattern = /^[!-~]{1,200}$/u;
const sourceUrlPattern = /^https:\/\/[^\s\p{Cc}]+$/u;
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const nonSpacePattern = /[^\s﻿]/u;

export type ConnectorContextItemPartInput = Readonly<{
  kind: unknown;
  sourceGroup: unknown;
  originLabel: unknown;
  title: unknown;
  sourceUrl?: unknown;
  sourceDatedOn?: unknown;
  itemKey?: unknown;
  partIndex: unknown;
  partCount: unknown;
  content: unknown;
  idempotencyKey: unknown;
}>;

export type ConnectorContextItemPart = Readonly<{
  kind: ContextItemKind;
  sourceGroup: ClientContextSourceGroup;
  originLabel: string;
  title: string;
  sourceUrl: string | null;
  sourceDatedOn: string | null;
  itemKey: string | null;
  partIndex: number;
  partCount: number;
  /** The text exactly as sent. Nothing is trimmed, normalized or re-encoded. */
  content: string;
  idempotencyKey: string;
}>;

export type ConnectorContextItemPartResult =
  | Readonly<{ ok: true; value: ConnectorContextItemPart }>
  | Readonly<{ ok: false; code: "invalid_request" | "too_large" }>;

function codePointLength(value: string): number {
  return [...value].length;
}

/**
 * Any control character except tab, line feed and carriage return, which is
 * the set the door refuses in text.
 */
function hasForbiddenControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      (code >= 0x7f && code <= 0x9f)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * One clean line the database stores: NFKC, each run of whitespace a single
 * space, trimmed, no control characters, 1 to `maximum` characters.
 */
function cleanLine(value: unknown, maximum: number): string | null {
  if (typeof value !== "string" || !value.isWellFormed()) return null;
  const normalized = value
    .normalize("NFKC")
    .replaceAll(whitespaceRunPattern, " ")
    .trim();
  return normalized === "" ||
    codePointLength(normalized) > maximum ||
    controlPattern.test(normalized)
    ? null
    : normalized;
}

/**
 * The title the database stores: NFKC, each run of whitespace a single space, trimmed, no control
 * characters, 1 to 300 characters. Null when the value cannot be made into one.
 */
export function normalizeContextItemTitle(value: unknown): string | null {
  return cleanLine(value, maximumTitleCharacters);
}

function sourceUrlOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" &&
    value.isWellFormed() &&
    codePointLength(value) <= maximumSourceUrlCharacters &&
    sourceUrlPattern.test(value)
    ? value
    : undefined;
}

function sourceDateOf(value: unknown, now: Date): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const parts = datePattern.exec(value);
  if (parts === null) return undefined;
  const calendar = new Date(
    Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])),
  );
  if (calendar.toISOString().slice(0, 10) !== value) return undefined;
  const latest = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  )
    .toISOString()
    .slice(0, 10);
  return value >= earliestSourceDate && value <= latest ? value : undefined;
}

function integerBetween(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : null;
}

function keyOf(value: unknown): string | null {
  return typeof value === "string" && keyPattern.test(value) ? value : null;
}

/**
 * The shape the accept door requires of one part, checked before the door is
 * called so a bad call costs nothing. A Provena-side source group is refused
 * because a connector may only claim one of the six client groups. The text is
 * never altered: the door removes a byte-order mark and changes line endings
 * itself, after assembling the parts. `invalid_request` wins over `too_large`,
 * as it does in the door.
 */
export function normalizeConnectorContextItemPart(
  raw: ConnectorContextItemPartInput,
  now: Date,
): ConnectorContextItemPartResult {
  const invalid = { ok: false, code: "invalid_request" } as const;
  const originLabel = cleanLine(raw.originLabel, maximumOriginLabelCharacters);
  const title = normalizeContextItemTitle(raw.title);
  const sourceUrl = sourceUrlOf(raw.sourceUrl);
  const sourceDatedOn = sourceDateOf(raw.sourceDatedOn, now);
  const partCount = integerBetween(raw.partCount, 1, contextItemMaximumParts);
  const partIndex =
    partCount === null ? null : integerBetween(raw.partIndex, 1, partCount);
  const hasItemKey = raw.itemKey !== undefined && raw.itemKey !== null;
  const itemKey = hasItemKey ? keyOf(raw.itemKey) : null;
  const idempotencyKey = keyOf(raw.idempotencyKey);
  const content = raw.content;
  if (
    !isContextItemKind(raw.kind) ||
    !isClientContextSourceGroup(raw.sourceGroup) ||
    originLabel === null ||
    title === null ||
    sourceUrl === undefined ||
    sourceDatedOn === undefined ||
    partCount === null ||
    partIndex === null ||
    hasItemKey !== partCount > 1 ||
    (hasItemKey && itemKey === null) ||
    idempotencyKey === null ||
    typeof content !== "string" ||
    !content.isWellFormed() ||
    hasForbiddenControl(content) ||
    !nonSpacePattern.test(content)
  ) {
    return invalid;
  }
  if (codePointLength(content) > contextItemPartMaximumCharacters) {
    return { ok: false, code: "too_large" };
  }
  return {
    ok: true,
    value: {
      kind: raw.kind,
      sourceGroup: raw.sourceGroup,
      originLabel,
      title,
      sourceUrl,
      sourceDatedOn,
      itemKey,
      partIndex,
      partCount,
      content,
      idempotencyKey,
    },
  };
}
