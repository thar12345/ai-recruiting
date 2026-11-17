export type SearchPromptChange = Readonly<{ end: number; start: number }>;

type Word = Readonly<{ end: number; start: number; text: string }>;

/** A word is letters and digits with the marks inside it; punctuation never counts. */
const wordPattern = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;

function wordsOf(text: string): readonly Word[] {
  return Array.from(text.matchAll(wordPattern), (match) => ({
    end: match.index + match[0].length,
    start: match.index,
    text: match[0],
  }));
}

/**
 * The ranges of `next` (in UTF-16 code units) whose words are new or changed
 * since `previous`, found by the longest run of words the two share. Words
 * that were deleted leave nothing to mark, and punctuation alone is not a
 * change. Changed words that touch across whitespace form one range.
 */
export function searchPromptChanges(
  previous: string,
  next: string,
): readonly SearchPromptChange[] {
  const before = wordsOf(previous);
  const after = wordsOf(next);

  // lengths[i][j] is the longest shared run of before[i..] and after[j..].
  const lengths = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i]![j] =
        before[i]!.text === after[j]!.text
          ? lengths[i + 1]![j + 1]! + 1
          : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }

  const kept = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i]!.text === after[j]!.text) {
      kept.add(j);
      i += 1;
      j += 1;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }

  const changes: { end: number; start: number }[] = [];
  after.forEach((word, index) => {
    if (kept.has(index)) return;
    const last = changes.at(-1);
    if (last !== undefined && /^\s*$/u.test(next.slice(last.end, word.start))) {
      last.end = word.end;
    } else {
      changes.push({ end: word.end, start: word.start });
    }
  });
  return changes;
}
