/**
 * The longest Strategy prompt template, in Unicode code points, that the
 * generation, agent, expansion and feedback-review input loaders accept.
 * Generation v15 is 51,040 code points; 64,000 matches the Candidate scorer's
 * template bound and leaves about a quarter of headroom. A prompt over the
 * bound can never be claimed, so the seeded-row pgTAP guard and local prompt
 * activation both refuse it before a worker does.
 */
export const strategyPromptTemplateMaximumCodePoints = 64_000;

/** The template rule every Strategy input loader applies to a claimed prompt. */
export function strategyPromptTemplateIsLoadable(
  value: unknown,
): value is string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.normalize("NFC") !== value
  ) {
    return false;
  }
  const codePoints = [...value].length;
  return (
    codePoints >= 1 && codePoints <= strategyPromptTemplateMaximumCodePoints
  );
}
