import type { SearchPromptAddition } from "@provena/contracts";

import type { SearchPromptChange } from "@/features/chat/search-prompt-changes";

export type SearchPromptSegment = Readonly<{
  /** Who wrote the text when it is not the Member's own words. */
  addition: SearchPromptAddition["source"] | null;
  changed: boolean;
  text: string;
}>;

/**
 * The prompt cut wherever a mark starts or stops, so each piece carries exactly
 * the marks it sits inside. The ranges are UTF-16 code units, the unit `slice`
 * counts in; a range outside the text is clamped rather than trusted.
 */
export function searchPromptSegments(
  text: string,
  additions: readonly SearchPromptAddition[],
  changes: readonly SearchPromptChange[],
): readonly SearchPromptSegment[] {
  const clamp = (offset: number) => Math.min(Math.max(offset, 0), text.length);
  const cuts = [
    ...new Set([
      0,
      text.length,
      ...additions.flatMap((range) => [clamp(range.start), clamp(range.end)]),
      ...changes.flatMap((range) => [clamp(range.start), clamp(range.end)]),
    ]),
  ].sort((a, b) => a - b);

  return cuts.slice(0, -1).flatMap((start, index) => {
    const end = cuts[index + 1]!;
    const addition = additions.find(
      (range) => clamp(range.start) <= start && end <= clamp(range.end),
    );
    return [
      {
        addition: addition?.source ?? null,
        changed: changes.some(
          (range) => clamp(range.start) <= start && end <= clamp(range.end),
        ),
        text: text.slice(start, end),
      },
    ];
  });
}
