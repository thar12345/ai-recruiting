/**
 * What changed between the version a client signed off and the one on the
 * screen now.
 *
 * The diff is computed and never stored. Versions are immutable and never
 * deleted, so the version somebody reviewed is always readable and the answer
 * is always derivable; storing it would be a second copy of a fact that cannot
 * drift.
 *
 * It reads the typed document model rather than the canonical HTML, so a
 * changed word reports as a changed line instead of as a delta over tags. And
 * it deliberately does **not** classify a change as trivial or significant.
 * Deciding whether a change is worth another call to the client is the CPL's
 * judgement; a classifier here would either be wrong about a claim that moved
 * or would need a model call to be right, and the reason the dialog shows the
 * diff at all is so a person makes that call.
 */

import type {
  CampaignBodyInline,
  CampaignBodyModel,
} from "./campaign-copy/body.ts";

/** One step of a version, as much of it as a diff is about. */
export type CampaignSequenceDiffStep = Readonly<{
  body: CampaignBodyModel;
  dayOffset: number;
  /** Step one only; the follow-ups reply on its thread. */
  subject: string | null;
}>;

/**
 * One line of copy. A paragraph is a line, a list item is a line, and a break
 * ends one — so a body reflowed between two paragraphs and one paragraph with
 * a break between them reads as unchanged, which is the right answer for a
 * diff about words.
 */
export type CampaignSequenceLine = Readonly<{
  bullet: boolean;
  /** Every address the line links to, in order. */
  links: readonly string[];
  text: string;
}>;

export type CampaignSequenceLineChange = Readonly<{
  kind: "added" | "removed" | "unchanged";
  line: CampaignSequenceLine;
}>;

/**
 * A field that either moved or did not. The previous value is present only
 * when there is one, so a subject that changed from nothing and a subject that
 * did not change cannot be read as the same thing.
 */
export type CampaignSequenceFieldChange<T> =
  | Readonly<{ changed: false; value: T }>
  | Readonly<{ changed: true; previous: T; value: T }>;

export type CampaignSequenceStepDiff = Readonly<{
  dayOffset: CampaignSequenceFieldChange<number>;
  kind: "added" | "changed" | "removed" | "unchanged";
  lines: readonly CampaignSequenceLineChange[];
  /** The rank by day offset, from one, as the steps were stored. */
  position: number;
  subject: CampaignSequenceFieldChange<string | null>;
}>;

export type CampaignSequenceDiff = Readonly<{
  changed: boolean;
  steps: readonly CampaignSequenceStepDiff[];
}>;

/**
 * Past this many lines on either side the quadratic alignment stops being
 * worth its cost, and a body with hundreds of lines is a paste rather than an
 * email anyone wrote. Beyond it the step still reports honestly — every old
 * line removed and every new one added — rather than reporting nothing.
 */
const maximumAlignedLines = 200;

const unchangedField = <T>(value: T): CampaignSequenceFieldChange<T> =>
  Object.freeze({ changed: false as const, value });

function field<T>(
  previous: T,
  value: T,
  equal: (left: T, right: T) => boolean,
): CampaignSequenceFieldChange<T> {
  return equal(previous, value)
    ? unchangedField(value)
    : Object.freeze({ changed: true as const, previous, value });
}

function collectInline(
  nodes: readonly CampaignBodyInline[],
  bullet: boolean,
  into: CampaignSequenceLine[],
): void {
  let text = "";
  let links: string[] = [];

  function end(): void {
    const trimmed = text.trim();
    if (trimmed !== "" || links.length > 0) {
      into.push(
        Object.freeze({
          bullet,
          links: Object.freeze(links),
          text: trimmed,
        }),
      );
    }
    text = "";
    links = [];
  }

  for (const node of nodes) {
    if (node.kind === "break") {
      end();
      continue;
    }
    if (node.kind === "text") {
      text += node.text;
      continue;
    }
    links.push(node.href);
    for (const phrase of node.children) {
      if (phrase.kind === "break") text += " ";
      else text += phrase.text;
    }
  }

  end();
}

/** The lines a body reads as, in order. */
export function campaignBodyLines(
  model: CampaignBodyModel,
): readonly CampaignSequenceLine[] {
  const lines: CampaignSequenceLine[] = [];
  for (const block of model) {
    if (block.kind === "paragraph") {
      collectInline(block.children, false, lines);
      continue;
    }
    for (const item of block.items) collectInline(item.children, true, lines);
  }
  return Object.freeze(lines);
}

function sameLine(
  left: CampaignSequenceLine,
  right: CampaignSequenceLine,
): boolean {
  return (
    left.bullet === right.bullet &&
    left.text === right.text &&
    left.links.length === right.links.length &&
    left.links.every((href, index) => href === right.links[index])
  );
}

function change(
  kind: CampaignSequenceLineChange["kind"],
  line: CampaignSequenceLine,
): CampaignSequenceLineChange {
  return Object.freeze({ kind, line });
}

/**
 * The longest common subsequence of two line lists, walked back into an
 * ordered run of kept, removed and added lines. A moved paragraph reads as one
 * removal and one addition rather than as every line after it changing, which
 * is the difference between a diff a CPL can read and one they cannot.
 */
function alignLines(
  previous: readonly CampaignSequenceLine[],
  next: readonly CampaignSequenceLine[],
): readonly CampaignSequenceLineChange[] {
  if (
    previous.length > maximumAlignedLines ||
    next.length > maximumAlignedLines
  ) {
    return Object.freeze([
      ...previous.map((line) => change("removed", line)),
      ...next.map((line) => change("added", line)),
    ]);
  }

  const lengths: number[][] = Array.from({ length: previous.length + 1 }, () =>
    Array.from({ length: next.length + 1 }, () => 0),
  );
  for (let left = previous.length - 1; left >= 0; left -= 1) {
    for (let right = next.length - 1; right >= 0; right -= 1) {
      lengths[left]![right] = sameLine(previous[left]!, next[right]!)
        ? lengths[left + 1]![right + 1]! + 1
        : Math.max(lengths[left + 1]![right]!, lengths[left]![right + 1]!);
    }
  }

  const changes: CampaignSequenceLineChange[] = [];
  let left = 0;
  let right = 0;
  while (left < previous.length && right < next.length) {
    if (sameLine(previous[left]!, next[right]!)) {
      changes.push(change("unchanged", next[right]!));
      left += 1;
      right += 1;
    } else if (lengths[left + 1]![right]! >= lengths[left]![right + 1]!) {
      changes.push(change("removed", previous[left]!));
      left += 1;
    } else {
      changes.push(change("added", next[right]!));
      right += 1;
    }
  }
  for (; left < previous.length; left += 1) {
    changes.push(change("removed", previous[left]!));
  }
  for (; right < next.length; right += 1) {
    changes.push(change("added", next[right]!));
  }

  return Object.freeze(changes);
}

function addedStep(
  step: CampaignSequenceDiffStep,
  position: number,
): CampaignSequenceStepDiff {
  return Object.freeze({
    dayOffset: unchangedField(step.dayOffset),
    kind: "added" as const,
    lines: Object.freeze(
      campaignBodyLines(step.body).map((line) => change("added", line)),
    ),
    position,
    subject: unchangedField(step.subject),
  });
}

function removedStep(
  step: CampaignSequenceDiffStep,
  position: number,
): CampaignSequenceStepDiff {
  return Object.freeze({
    dayOffset: unchangedField(step.dayOffset),
    kind: "removed" as const,
    lines: Object.freeze(
      campaignBodyLines(step.body).map((line) => change("removed", line)),
    ),
    position,
    subject: unchangedField(step.subject),
  });
}

function comparedStep(
  previous: CampaignSequenceDiffStep,
  next: CampaignSequenceDiffStep,
  position: number,
): CampaignSequenceStepDiff {
  const lines = alignLines(
    campaignBodyLines(previous.body),
    campaignBodyLines(next.body),
  );
  const dayOffset = field(
    previous.dayOffset,
    next.dayOffset,
    (left, right) => left === right,
  );
  const subject = field(
    previous.subject,
    next.subject,
    (left, right) => left === right,
  );

  return Object.freeze({
    dayOffset,
    kind:
      dayOffset.changed ||
      subject.changed ||
      lines.some((entry) => entry.kind !== "unchanged")
        ? ("changed" as const)
        : ("unchanged" as const),
    lines,
    position,
    subject,
  });
}

/**
 * PRD V1-OUT-28 / `screens.md` SC19. What a client would have to be told about.
 *
 * Steps are matched by position — the rank by day offset the version stored —
 * because that is the email a candidate receives first, second and third. Both
 * lists arrive in that order, which is how every reader of a stored version
 * gets them.
 */
export function diffCampaignSequenceVersions(
  previous: readonly CampaignSequenceDiffStep[],
  next: readonly CampaignSequenceDiffStep[],
): CampaignSequenceDiff {
  const steps: CampaignSequenceStepDiff[] = [];
  for (let index = 0; index < Math.max(previous.length, next.length); index++) {
    const before = previous[index];
    const after = next[index];
    const position = index + 1;
    if (before === undefined && after !== undefined) {
      steps.push(addedStep(after, position));
    } else if (after === undefined && before !== undefined) {
      steps.push(removedStep(before, position));
    } else if (before !== undefined && after !== undefined) {
      steps.push(comparedStep(before, after, position));
    }
  }

  return Object.freeze({
    changed: steps.some((step) => step.kind !== "unchanged"),
    steps: Object.freeze(steps),
  });
}
