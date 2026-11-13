/**
 * Events, logs, traces, and step results are all persisted by infrastructure we
 * do not control, so "no personal data leaves the database" has to be a check a
 * test can run rather than a rule a reviewer remembers. These guards are the
 * mechanical form of that rule.
 *
 * Two guards, because the two surfaces have opposite defaults:
 *
 * - An event payload carries opaque identifiers and controlled values only, so
 *   it is checked against an allowlist of safe shapes. Anything unrecognized is
 *   a finding, which is what catches a field nobody thought to look at.
 * - A log line legitimately contains prose, so it is checked with detectors for
 *   the specific shapes that must never appear.
 *
 * A finding never carries the offending value. Reporting it would move the leak
 * from the payload into the failure message and the CI log.
 */

export type PersonalDataKind =
  "credential" | "email_address" | "phone_number" | "url";

export type UnsafeValueKind = PersonalDataKind | "unclassified_value";

export type UnsafeValueFinding = Readonly<{
  kind: UnsafeValueKind;
  /** Dotted path to the offending value. Never the value itself. */
  path: string;
}>;

export type PersonalDataMatch = Readonly<{
  kind: PersonalDataKind;
  /** Zero-based index of the match inside the scanned text. */
  index: number;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const isoInstantPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const decimalPattern = /^-?\d{1,32}$/u;

/**
 * Lowercase, punctuation-limited tokens: event names, error codes, provider
 * names, state names, and the reconciliation tag. Uppercase is excluded so a
 * bearer token or a base64 blob cannot pass as a control value, and `//` is
 * excluded so an absolute URL cannot either.
 */
const controlTokenPattern = /^[a-z][a-z0-9._/-]{0,127}$/u;

/**
 * Object keys are written by us, not received, so they are held to a plain
 * identifier shape. That still rejects the cases that matter: a key carrying an
 * address, or free text used as a key.
 */
const objectKeyPattern = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;

const emailPattern = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const urlPattern = /[a-z][a-z0-9+.-]*:\/\/\S+/giu;
/** The shape of a phone number, shared with callers that remove one from free
 * text. Global: use it with `String.prototype.replace`, which resets it. */
export const personalDataPhonePattern =
  /(?<!\d)\+?\d(?:[\d ().-]{7,18})\d(?!\d)/gu;
const phonePattern = personalDataPhonePattern;
const credentialPattern =
  /\b(?:xox[abposr]-[\w-]{6,}|sk-[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}|(?:[Bb]earer|[Bb]asic) [\w+/=-]{8,})/gu;

const detectors: readonly Readonly<{
  kind: PersonalDataKind;
  pattern: RegExp;
}>[] = Object.freeze([
  Object.freeze({ kind: "credential" as const, pattern: credentialPattern }),
  Object.freeze({ kind: "email_address" as const, pattern: emailPattern }),
  Object.freeze({ kind: "url" as const, pattern: urlPattern }),
  Object.freeze({ kind: "phone_number" as const, pattern: phonePattern }),
]);

/**
 * Credentials are checked before the allowlist because they are the one shape
 * that mimics a control value: `xoxb-0000-...` is lowercase, dash-separated, and
 * would otherwise read as an event name.
 */
function looksLikeCredential(value: string): boolean {
  credentialPattern.lastIndex = 0;
  return credentialPattern.test(value);
}

function isSafeControlValue(value: string): boolean {
  if (looksLikeCredential(value)) {
    return false;
  }
  return (
    uuidPattern.test(value) ||
    isoInstantPattern.test(value) ||
    sha256Pattern.test(value) ||
    decimalPattern.test(value) ||
    (controlTokenPattern.test(value) && !value.includes("//"))
  );
}

function classifyUnsafeString(value: string): UnsafeValueKind {
  for (const detector of detectors) {
    detector.pattern.lastIndex = 0;
    if (detector.pattern.test(value)) {
      return detector.kind;
    }
  }
  return "unclassified_value";
}

function joinPath(parent: string, segment: string): string {
  return parent === "" ? segment : `${parent}.${segment}`;
}

function collectUnsafeValues(
  value: unknown,
  path: string,
  findings: UnsafeValueFinding[],
): void {
  if (value === null || typeof value === "boolean") {
    return;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      findings.push(Object.freeze({ kind: "unclassified_value", path }));
    }
    return;
  }

  if (typeof value === "string") {
    if (!isSafeControlValue(value)) {
      findings.push(Object.freeze({ kind: classifyUnsafeString(value), path }));
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((element, index) => {
      collectUnsafeValues(element, joinPath(path, String(index)), findings);
    });
    return;
  }

  if (typeof value === "object") {
    for (const [key, member] of Object.entries(value)) {
      const memberPath = joinPath(path, key);
      if (!objectKeyPattern.test(key)) {
        findings.push(
          Object.freeze({ kind: classifyUnsafeString(key), path: memberPath }),
        );
      }
      collectUnsafeValues(member, memberPath, findings);
    }
    return;
  }

  findings.push(Object.freeze({ kind: "unclassified_value", path }));
}

/**
 * Report every value in an event payload that is not a recognized safe shape.
 * An empty result is the only acceptable outcome for anything that will be sent
 * to Inngest, written to `app.outbox_events.payload_json`, or stored as a step
 * result.
 */
export function findUnsafeEventValues(
  payload: unknown,
): readonly UnsafeValueFinding[] {
  const findings: UnsafeValueFinding[] = [];
  collectUnsafeValues(payload, "", findings);
  return Object.freeze(findings);
}

const maskedIdentifierPattern = new RegExp(
  `${uuidPattern.source.slice(1, -1)}|${isoInstantPattern.source.slice(1, -1)}`,
  "giu",
);

/**
 * Blank out the identifier shapes a log line is allowed to carry, keeping the
 * text the same length so reported indexes still point at the original. Without
 * this, the digit runs inside a UUID or a timestamp read as a phone number.
 */
function maskSafeIdentifiers(text: string): string {
  maskedIdentifierPattern.lastIndex = 0;
  return text.replace(maskedIdentifierPattern, (match) =>
    "#".repeat(match.length),
  );
}

/**
 * Report personal-data shapes inside free text such as a log line, an error
 * message, or a captured trace attribute. Names are undetectable by shape and
 * are not covered here; keeping names out of logs stays a design obligation of
 * the code that builds the log record.
 */
export function findPersonalDataMatches(
  text: string,
): readonly PersonalDataMatch[] {
  const scanned = maskSafeIdentifiers(text);
  const matches: PersonalDataMatch[] = [];

  for (const detector of detectors) {
    detector.pattern.lastIndex = 0;
    for (const match of scanned.matchAll(detector.pattern)) {
      if (match.index !== undefined) {
        matches.push(
          Object.freeze({ index: match.index, kind: detector.kind }),
        );
      }
    }
  }

  return Object.freeze(matches.sort((left, right) => left.index - right.index));
}

/** What stands in for a masked value, so a reader sees that text was removed. */
export const personalDataRedactionToken = "[redacted]" as const;

function redactSegment(segment: string): string {
  let redacted = segment;
  for (const detector of detectors) {
    detector.pattern.lastIndex = 0;
    redacted = redacted.replace(detector.pattern, personalDataRedactionToken);
  }
  return redacted;
}

/**
 * Mask every shape `findPersonalDataMatches` reports in free text: credentials,
 * email addresses, URLs and phone numbers. The identifier shapes a log line may
 * carry (UUIDs and timestamps) stay, for the same reason that scan leaves them
 * alone. Text that was authored for a person, such as a job description or a
 * Brain item, passes through this before a model reads it; names are not
 * detectable by shape and are not covered.
 */
export function redactPersonalData(text: string): string {
  maskedIdentifierPattern.lastIndex = 0;
  let redacted = "";
  let cursor = 0;
  for (const match of text.matchAll(maskedIdentifierPattern)) {
    redacted += redactSegment(text.slice(cursor, match.index)) + match[0];
    cursor = match.index + match[0].length;
  }
  return redacted + redactSegment(text.slice(cursor));
}
