/**
 * PRO-671. A persona stays inside the seniority band of the Role Brain version
 * its cycle pinned. The persona agent proposes the titles and the years of
 * experience; this module narrows both to the band before the persona is
 * saved, so the search that follows never asks for people the Role does not aim
 * at. It is pure and holds no state.
 *
 * Titles are judged only by an explicit marker. A title with no marker says
 * nothing about level, so it is kept: the search's own years filter and the
 * judge handle what a bare title cannot. `seniority.vectors.json` holds the
 * title cases and the clamp cases, and the domain test executes them.
 */

import {
  roleBrainSeniorityLevelRank,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import type { AutonomousSourcingPersonaDraft } from "./persona.ts";

/**
 * Titles that name a job family, not a level, and are therefore not read as
 * the level that their last word suggests: a product, project or program
 * manager is an individual contributor in most companies, so "Senior Product
 * Manager" reads as senior, not as manager. They are removed before the markers
 * are read.
 */
const familyManagerTitle =
  /\b(?:product|project|program|programme|account|delivery|release|portfolio|partner|community|customer success)\s+managers?\b/giu;

/**
 * "Member of Technical Staff" and "Research Staff Member" are job names, and
 * the word staff in them is not the staff level of an engineering ladder.
 */
const memberOfStaffTitle =
  /\bmembers?\s+of\s+(?:the\s+)?(?:[\p{L}-]+\s+){0,2}staff\b|\bstaff\s+members?\b/giu;

/**
 * The markers of each level, checked from the most senior level down, so a
 * title with more than one marker reads as the most senior of them: "Senior
 * Engineering Manager" is a manager and "Associate Director" a director.
 *
 * - `junior`: junior, jr, associate, entry.
 * - `mid`: mid, unless it opens "mid-market".
 * - `senior`: senior, sr.
 * - `lead`: lead (not "lead generation"), staff, principal. The ladder has no
 *   level for staff and principal, so both read as lead.
 * - `manager`: manager, and head of. A head of a function leads people as a
 *   manager does and the ladder has no level between manager and director, so
 *   it takes the lower of the two.
 * - `director`: director.
 * - `executive`: VP, SVP, EVP, vice president, president, chief, c-level,
 *   c-suite and the C-suite initialisms.
 */
const levelMarkers: readonly (readonly [RoleBrainSeniorityLevel, RegExp])[] = [
  [
    "executive",
    /\b(?:vp|svp|evp|vice[\s-]+president|president|chief|c-level|c-suite|ceo|cto|cfo|coo|cio|cmo|cpo|cso|cro|cdo|cco|clo|chro|ciso|cxo)\b/iu,
  ],
  ["director", /\bdirector\b/iu],
  ["manager", /\bmanager\b|\bhead\s+of\b/iu],
  ["lead", /\blead\b(?![\s-]+gen(?:eration)?\b)|\b(?:staff|principal)\b/iu],
  ["senior", /\b(?:senior|sr)\b/iu],
  ["mid", /\bmid\b(?![\s-]*market\b)/iu],
  ["junior", /\b(?:junior|jr|associate|entry)\b/iu],
];

/**
 * The ladder level a job title states with an explicit marker, or null when it
 * states none. Markers are matched as whole words, so "Principled Engineer"
 * and "Leadership Coach" have none.
 */
export function readTitleSeniorityLevel(
  title: string,
): RoleBrainSeniorityLevel | null {
  const marked = title
    .replace(familyManagerTitle, " ")
    .replace(memberOfStaffTitle, " ");
  for (const [level, pattern] of levelMarkers) {
    if (pattern.test(marked)) return level;
  }
  return null;
}

function titleIsInsideBand(
  title: string,
  band: RoleBrainSeniorityBand,
): boolean {
  const level = readTitleSeniorityLevel(title);
  if (level === null) return true;
  const rank = roleBrainSeniorityLevelRank(level);
  return (
    rank >= roleBrainSeniorityLevelRank(band.levelMin) &&
    rank <= roleBrainSeniorityLevelRank(band.levelMax)
  );
}

/**
 * The draft inside the band. A null band is a Role Brain version that has none,
 * and the draft is returned unchanged.
 *
 * Years of experience become the intersection of the draft's range, where a
 * null maximum is open, with the band's range. A draft that lies wholly
 * outside the band gets the band's own range. Titles whose marker is outside
 * the band's levels are dropped and titles with no marker are kept, so the
 * result may have no title at all; the caller treats that as an unusable
 * draft.
 */
export function applySeniorityBandToPersonaDraft(
  draft: AutonomousSourcingPersonaDraft,
  band: RoleBrainSeniorityBand | null,
): AutonomousSourcingPersonaDraft {
  if (band === null) return draft;
  const min = Math.max(draft.experienceYears.min, band.yearsMin);
  const max =
    draft.experienceYears.max === null
      ? band.yearsMax
      : Math.min(draft.experienceYears.max, band.yearsMax);
  const experienceYears =
    min <= max ? { max, min } : { max: band.yearsMax, min: band.yearsMin };
  return Object.freeze({
    ...draft,
    experienceYears: Object.freeze(experienceYears),
    titles: Object.freeze(
      draft.titles.filter((title) => titleIsInsideBand(title, band)),
    ),
  });
}
