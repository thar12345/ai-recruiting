import {
  sourcingPromptTextMaximumLength,
  type SearchPromptAddition,
  type SourcingBrief,
} from "@provena/contracts";

/** Who wrote a part of the prompt: the Member, the agent, or the Role Brain. */
export type SearchPromptSegmentSource = "inferred" | "member" | "role_brain";

export type SearchPromptSegment = Readonly<{
  source: SearchPromptSegmentSource;
  text: string;
}>;

export type SearchPrompt = Readonly<{
  additions: readonly SearchPromptAddition[];
  promptText: string;
}>;

export type SearchPromptRefusal = "prompt_blank" | "prompt_too_long";

/** Whether a ready brief carries anything the Role Brain contributed. */
export function briefHasRoleBrainAnswer(brief: SourcingBrief): boolean {
  const { education, must_haves: mustHaves, ...rest } = brief.items;
  return (
    [education, mustHaves, ...Object.values(rest)].some(
      (item) => item.source === "role_brain",
    ) ||
    education.requiredBecause?.kind === "role_brain" ||
    (mustHaves.answer?.mustHaves ?? []).some(
      (entry) => entry.origin === "role_brain",
    )
  );
}

/**
 * Joins the agent's segments into the prompt the Member reads and saves, and
 * turns every part the Member did not write into a character range of it (in
 * UTF-16 code units). Neighbours from the same source merge first, whitespace
 * is trimmed off the prompt and off each range, and a range left empty is
 * dropped, so the card never underlines a space.
 */
export function buildSearchPrompt(
  segments: readonly SearchPromptSegment[],
):
  | Readonly<{ ok: true; prompt: SearchPrompt }>
  | Readonly<{ ok: false; reason: SearchPromptRefusal }> {
  const merged: { source: SearchPromptSegmentSource; text: string }[] = [];
  for (const segment of segments) {
    const last = merged.at(-1);
    if (last?.source === segment.source) last.text += segment.text;
    else merged.push({ source: segment.source, text: segment.text });
  }

  const joined = merged.map((segment) => segment.text).join("");
  const promptText = joined.trim();
  if (promptText.length === 0) return { ok: false, reason: "prompt_blank" };
  if (promptText.length > sourcingPromptTextMaximumLength) {
    return { ok: false, reason: "prompt_too_long" };
  }

  const leading = joined.length - joined.trimStart().length;
  const additions: SearchPromptAddition[] = [];
  let offset = 0;
  for (const segment of merged) {
    const segmentStart = offset;
    offset += segment.text.length;
    if (segment.source === "member") continue;
    const start =
      segmentStart +
      (segment.text.length - segment.text.trimStart().length) -
      leading;
    const end = segmentStart + segment.text.trimEnd().length - leading;
    const range = {
      end: Math.min(end, promptText.length),
      source: segment.source,
      start: Math.max(start, 0),
    };
    if (range.end > range.start) additions.push(range);
  }
  return { ok: true, prompt: { additions, promptText } };
}
