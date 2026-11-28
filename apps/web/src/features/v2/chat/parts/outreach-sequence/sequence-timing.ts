export type SequenceTiming =
  | Readonly<{ kind: "first" }>
  | Readonly<{ kind: "after"; days: number; step: number }>;

/**
 * When a step goes out. The first step goes first; a later one goes `delayDays`
 * after the step before it, which is why `step` names that earlier step.
 */
export function sequenceTiming(
  index: number,
  delayDays: number,
): SequenceTiming {
  return index === 0
    ? { kind: "first" }
    : { kind: "after", days: delayDays, step: index };
}

/** The paragraphs of a step's body. */
export function sequenceParagraphs(body: string): readonly string[] {
  return body
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}
