/**
 * The title ladder that defines what counts as a promotion. It lives in the domain so the
 * Sourcing checklist evaluator and the Talent Intelligence career facts read one definition.
 */

/**
 * S1 (PRO-300, owner decision): a title's rank on a six-level ladder --
 * intern/trainee 0, junior/associate/"I" 1, base 2 (also every unrecognised
 * title), senior/"II" 3, "III"/principal/staff 4, lead/manager/head/director
 * 5. Checked from the most senior pattern down so a title matching more than
 * one band (e.g. "Senior Engineering Manager") reads as its most senior one.
 * Word-boundary matched so "Principled Engineer" does not false-match
 * "principal" and a bare Roman numeral only matches as its own token.
 */
const seniorityLadderPatterns: readonly (readonly [number, RegExp])[] = [
  [5, /\b(lead|manager|head|director)\b/iu],
  [4, /\b(iii|principal|staff)\b/iu],
  [3, /\b(senior|ii)\b/iu],
  [1, /\b(junior|associate|i)\b/iu],
  [0, /\b(intern|trainee)\b/iu],
];

/** Base rank -- also what an unrecognised (but non-null) title compares as. */
export const titleSeniorityBaseRank = 2;

export function titleSeniorityRank(title: string | null): number | null {
  if (title === null) return null;
  for (const [rank, pattern] of seniorityLadderPatterns) {
    if (pattern.test(title)) return rank;
  }
  return titleSeniorityBaseRank;
}

/** A promotion is a strict rank increase, except a transition *out of*
 * intern/trainee (rank 0) is a conversion, not a promotion (owner
 * decision) -- an internship becoming a full-time base role does not count. */
export function isPromotionTransition(
  fromRank: number,
  toRank: number,
): boolean {
  if (fromRank === 0) return false;
  return toRank > fromRank;
}
