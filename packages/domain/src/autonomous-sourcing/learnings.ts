/**
 * The vocabulary and rules of a Role's learnings: a short numbered list of
 * lessons the engine keeps for the Role, written by the learning agent or by a
 * Member. A version holds the whole list, and every save writes a new version.
 *
 * `scripts/database/autonomous-sourcing-learnings-catalogue.test.ts` fails when
 * the CHECKs and policy defaults in SQL differ from these values.
 */

/** Who wrote a version: the learning agent, or a Member who edited the list. */
export const autonomousSourcingLearningSources = [
  "agent",
  "human_edit",
] as const;
export type AutonomousSourcingLearningSource =
  (typeof autonomousSourcingLearningSources)[number];

/** Who wrote a line. An edited agent line becomes `human`. */
export const autonomousSourcingLearningOriginKinds = [
  "agent",
  "human",
] as const;
export type AutonomousSourcingLearningOriginKind =
  (typeof autonomousSourcingLearningOriginKinds)[number];

/** Why a decision is kept as an example beside the lines. */
export const autonomousSourcingLearningExampleKinds = [
  "reject",
  "approval",
  "overrule",
] as const;
export type AutonomousSourcingLearningExampleKind =
  (typeof autonomousSourcingLearningExampleKinds)[number];

/** Characters, not UTF-16 units: the table counts with `char_length`. */
export const autonomousSourcingLearningLineMaxLength = 300;

/**
 * What the tables hold at most per version. The policy's `learning_lines_max`
 * and `learning_examples_max` are the limits in force, and the policy check
 * keeps them under this ceiling.
 */
export const autonomousSourcingLearningLinesCeiling = 50;
export const autonomousSourcingLearningExamplesCeiling = 50;

/** What the policy says when no later version changed it. */
export const autonomousSourcingLearningLinesDefault = 15;
export const autonomousSourcingLearningExamplesDefault = 10;

/**
 * What a learning may not mention. Nationality and language are deliberately
 * absent: a Role can ask for a language or a work-authorisation region.
 */
export const autonomousSourcingProtectedAttributeCategories = [
  "age_or_gender",
  "race_or_ethnicity",
  "religion",
  "disability",
  "sexual_orientation",
  "pregnancy",
  "marital_or_family_status",
] as const;
export type AutonomousSourcingProtectedAttributeCategory =
  (typeof autonomousSourcingProtectedAttributeCategories)[number];

/** NFC, trimmed, and every run of whitespace collapsed to one space. */
export function normalizeAutonomousSourcingLearningLine(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

export type AutonomousSourcingLearningLinesResult =
  | { readonly outcome: "ok"; readonly lines: readonly string[] }
  | { readonly outcome: "empty_line"; readonly index: number }
  | { readonly outcome: "line_too_long"; readonly index: number }
  | {
      readonly outcome: "duplicate_line";
      readonly index: number;
      readonly firstIndex: number;
    }
  | { readonly outcome: "too_many_lines"; readonly limit: number };

/**
 * Checks the lines of one save, in the order the edit door does: each line in
 * turn for blank, length and a repeat of an earlier line (compared lower-cased),
 * then the count against the limit in force. Indexes are zero-based positions in
 * the list as sent. `ok` carries the normalised lines.
 */
export function validateAutonomousSourcingLearningLines(
  lines: readonly string[],
  limit: number,
): AutonomousSourcingLearningLinesResult {
  const normalized: string[] = [];
  const firstSeen = new Map<string, number>();
  for (const [index, line] of lines.entries()) {
    const text = normalizeAutonomousSourcingLearningLine(line);
    if (text === "") {
      return { outcome: "empty_line", index };
    }
    if ([...text].length > autonomousSourcingLearningLineMaxLength) {
      return { outcome: "line_too_long", index };
    }
    const key = text.toLowerCase();
    const first = firstSeen.get(key);
    if (first !== undefined) {
      return { outcome: "duplicate_line", index, firstIndex: first };
    }
    firstSeen.set(key, index);
    normalized.push(text);
  }
  if (lines.length > limit) {
    return { outcome: "too_many_lines", limit };
  }
  return { outcome: "ok", lines: normalized };
}

export interface AutonomousSourcingLearningEditCounts {
  readonly added: number;
  readonly edited: number;
  readonly deleted: number;
}

/**
 * What a save changed, counted the way the audit row counts it: a line without a
 * source is added, a line whose text differs from its source is edited, and a
 * previous line that no new line names is deleted.
 */
export function summarizeAutonomousSourcingLearningEdit(
  previous: readonly { readonly id: string; readonly text: string }[],
  next: readonly {
    readonly sourceLineId: string | null;
    readonly text: string;
  }[],
): AutonomousSourcingLearningEditCounts {
  const previousText = new Map(previous.map((line) => [line.id, line.text]));
  const kept = new Set<string>();
  let added = 0;
  let edited = 0;
  for (const line of next) {
    if (line.sourceLineId === null) {
      added += 1;
      continue;
    }
    kept.add(line.sourceLineId);
    const before = previousText.get(line.sourceLineId);
    if (
      before !== undefined &&
      normalizeAutonomousSourcingLearningLine(before) !==
        normalizeAutonomousSourcingLearningLine(line.text)
    ) {
      edited += 1;
    }
  }
  const deleted = previous.filter((line) => !kept.has(line.id)).length;
  return { added, edited, deleted };
}
