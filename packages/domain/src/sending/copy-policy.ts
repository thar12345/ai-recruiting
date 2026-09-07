import {
  campaignMaximumDayOffset,
  campaignMaximumStepCount,
  campaignMinimumStepCount,
} from "../campaign-copy/sequence.ts";

/** Absolute offsets are measured from step one; a gap belongs to the preceding step. */
export function deriveSendingStepGapDelays(
  offsets: readonly number[],
):
  | Readonly<{ ok: true; gaps: readonly number[] }>
  | Readonly<{ ok: false; code: "invalid_day_offsets" }> {
  if (
    offsets.length < campaignMinimumStepCount ||
    offsets.length > campaignMaximumStepCount ||
    offsets[0] !== 0 ||
    offsets.some(
      (offset, index) =>
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > campaignMaximumDayOffset ||
        (index > 0 && offset <= (offsets[index - 1] ?? offset)),
    )
  ) {
    return Object.freeze({ ok: false, code: "invalid_day_offsets" });
  }
  const gaps: number[] = [];
  for (let index = 1; index < offsets.length; index += 1) {
    const current = offsets[index];
    const previous = offsets[index - 1];
    if (current === undefined || previous === undefined)
      return Object.freeze({ ok: false, code: "invalid_day_offsets" });
    gaps.push(current - previous);
  }
  return Object.freeze({ ok: true, gaps: Object.freeze(gaps) });
}

/**
 * OUT-76: preparing a payload is never permission to release a person without a
 * usable first name. The later lead command must apply this before enrollment.
 */
export function normalizeSendingRecipientFirstName(
  input: unknown,
): string | null {
  if (typeof input !== "string") return null;
  const name = input.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
  if (
    Array.from(name).length < 2 ||
    !/\p{L}/u.test(name) ||
    /[{}\p{Cc}\p{Cf}]/u.test(name)
  )
    return null;
  return name;
}
