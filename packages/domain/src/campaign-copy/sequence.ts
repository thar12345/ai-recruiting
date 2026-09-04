/**
 * The shape of a sequence, and the string a save compares against.
 *
 * Position is derived from the day offset rather than set beside it, so a CPL
 * who moves step two to day 5 does not have to also renumber it, and two rows
 * can never disagree about which order the emails go out in.
 */

import { campaignSubjectMaximumCharacters } from "./policy.ts";
import type { CampaignSequenceRefusal } from "./refusals.ts";

export const campaignMinimumStepCount = 2;
export const campaignMaximumStepCount = 3;
/** A sequence still running two weeks later has stopped being a note. */
export const campaignMaximumDayOffset = 14;

export type CampaignSequenceStep = Readonly<{
  /** The canonical stored HTML, as `sanitizeCampaignBody` produced it. */
  body: string;
  dayOffset: number;
  /**
   * Step one only. Follow-ups reply on its thread and carry no subject of their
   * own, so `null` on a follow-up is the correct value rather than a missing
   * one.
   */
  subject: string | null;
}>;

export type PositionedCampaignStep = CampaignSequenceStep &
  Readonly<{ position: number }>;

/**
 * Rank by day offset, ties broken by the order given, and number from one.
 * Called on a sequence that may not be valid yet, because the editor derives
 * the numbers it shows before the CPL has finished making them legal.
 */
export function deriveCampaignStepPositions(
  steps: readonly CampaignSequenceStep[],
): readonly PositionedCampaignStep[] {
  return Object.freeze(
    steps
      .map((step, index) => Object.freeze({ index, step }))
      .sort(
        (left, right) =>
          left.step.dayOffset - right.step.dayOffset ||
          left.index - right.index,
      )
      .map(({ step }, rank) => Object.freeze({ ...step, position: rank + 1 })),
  );
}

/**
 * Every way a sequence's shape is refused, in step order.
 *
 * The subject rules are checked against derived position rather than array
 * order: a CPL who changes day offsets has changed which email carries the
 * subject, and checking the array would name the wrong step.
 */
export function validateCampaignSequenceShape(
  steps: readonly CampaignSequenceStep[],
): readonly CampaignSequenceRefusal[] {
  const refusals: CampaignSequenceRefusal[] = [];
  if (
    steps.length < campaignMinimumStepCount ||
    steps.length > campaignMaximumStepCount
  ) {
    refusals.push(
      Object.freeze({
        code: "step_count_refused" as const,
        stepCount: steps.length,
      }),
    );
  }

  let previousDayOffset: number | null = null;

  for (const step of deriveCampaignStepPositions(steps)) {
    const stepNumber = step.position;
    if (
      !Number.isInteger(step.dayOffset) ||
      step.dayOffset < 0 ||
      step.dayOffset > campaignMaximumDayOffset
    ) {
      refusals.push(
        Object.freeze({
          code: "day_offset_refused" as const,
          dayOffset: step.dayOffset,
          stepNumber,
        }),
      );
    } else if (
      previousDayOffset !== null &&
      step.dayOffset <= previousDayOffset
    ) {
      refusals.push(
        Object.freeze({
          code: "day_offset_not_after_previous" as const,
          dayOffset: step.dayOffset,
          stepNumber,
        }),
      );
    }
    previousDayOffset = step.dayOffset;

    if (stepNumber === 1) {
      const subject = step.subject?.trim() ?? "";
      if (subject === "") {
        refusals.push(
          Object.freeze({ code: "subject_missing" as const, stepNumber }),
        );
      } else if (subject.length > campaignSubjectMaximumCharacters) {
        refusals.push(
          Object.freeze({
            characterCount: subject.length,
            code: "subject_too_long" as const,
            maximumCharacters: campaignSubjectMaximumCharacters,
            stepNumber,
          }),
        );
      }
    } else if (step.subject !== null) {
      refusals.push(
        Object.freeze({ code: "follow_up_has_subject" as const, stepNumber }),
      );
    }
  }

  return Object.freeze(refusals);
}

/**
 * The ASCII unit and record separators. The sanitiser removes control
 * characters from a body, so no step can spell a field or step boundary.
 */
const fieldSeparator = "\u001f";
const stepSeparator = "\u001e";

/**
 * The string a save hashes to decide whether anything changed.
 *
 * The ordered day offset, subject and sanitised body, and nothing else: a save
 * that only reordered the array, or that re-ran the sanitiser over an unchanged
 * body, must not append a version and must not clear a client's review tick.
 */
export function normalizeCampaignSequenceContent(
  steps: readonly CampaignSequenceStep[],
): string {
  return deriveCampaignStepPositions(steps)
    .map((step) =>
      [String(step.dayOffset), step.subject?.trim() ?? "", step.body].join(
        fieldSeparator,
      ),
    )
    .join(stepSeparator);
}
