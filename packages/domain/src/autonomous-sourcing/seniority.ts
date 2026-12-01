/**
 * PRO-671. A persona stays inside the seniority band of the Role Brain version
 * its cycle pinned, whether it is the per-company persona or the Role persona.
 * The persona agent proposes the titles and the years of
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
 * "Member of Technical Staff" and "Research Staff Member" are job names, and
 * the word staff in them is not the staff level of an engineering ladder.
 */
const memberOfStaffTitle =
  /\bmembers?\s+of\s+(?:the\s+)?(?:[\p{L}-]+\s+){0,2}staff\b|\bstaff\s+members?\b/giu;

/**
 * Sales jobs named after a lead as a noun: "Lead Development Representative",
 * "Lead Qualification Specialist", "Lead Generation Manager", "Lead Gen". The
 * word lead in them is not the lead level.
 */
const leadAsNounTitle =
  /\blead[\s-]+(?:development|qualification|generation|gen)\b/giu;

/**
 * The functions whose team managers lead engineers, analysts or testers. They
 * are written in "Engineering Manager", "Manager of Engineering" and
 * "Manager, Software Engineering" alike.
 */
const teamFunction =
  "(?:(?:software|sales|solutions?|customer|site reliability|platform|data|systems?|backend|back-end|frontend|front-end|full[\\s-]?stack|mobile|cloud|embedded|firmware|hardware|quality|test|machine learning|ml)\\s+)?engineering|software development|devops|sre|infrastructure|data science|data engineering|data analytics|machine learning|qa|quality assurance|it|information technology|technology";

/**
 * The only forms in which "manager" is a level marker: the title names the
 * management of people. Most "X Manager" titles are not that. A product,
 * marketing, partnerships, brand, revenue operations or account manager is an
 * individual contributor in most companies, and "Senior Product Marketing
 * Manager" is a senior one. A list of those families can never be complete,
 * so the rule is the other way round: it lists the people-management forms and
 * leaves any other "X Manager" with no marker, which keeps it. A missed
 * people-management title is kept and left to the search's years filter and the
 * judge, which is the cheaper mistake than dropping an individual contributor
 * from every band and failing the persona. The forms are team, people and line
 * manager, a manager of or a manager, of one of the team functions above,
 * and a team function followed by manager. "Development Manager" counts unless
 * a sales, product or talent word comes before it, as in "Business Development
 * Manager".
 */
const peopleManagementTitle = new RegExp(
  [
    String.raw`\b(?:team|people|line)\s+managers?\b`,
    String.raw`\b(?:${teamFunction})\s+managers?\b`,
    String.raw`\bmanagers?(?:\s+of|\s*,)\s+(?:the\s+)?(?:${teamFunction})\b`,
    String.raw`(?<!(?:\b(?:business|product|sales|talent|market|partner|partnership|leadership|learning|professional|and)|&)\s)\bdevelopment\s+managers?\b`,
  ].join("|"),
  "iu",
);

/**
 * An inclusive range of ladder levels.
 */
export type TitleSeniorityRange = Readonly<{
  max: RoleBrainSeniorityLevel;
  min: RoleBrainSeniorityLevel;
}>;

const single = (level: RoleBrainSeniorityLevel): TitleSeniorityRange =>
  Object.freeze({ max: level, min: level });

/**
 * The markers, checked in this order, and the first that matches decides the
 * range of the title. Most senior first, so a title with more than one marker
 * reads as the most senior of them: "Senior Engineering Manager" is a manager,
 * "Senior Director" and "Associate Director" are directors.
 *
 * - `executive`: VP, SVP, EVP, vice president, president, chief, c-level,
 *   c-suite and the C-suite initialisms.
 * - `director`: director.
 * - head of: a span from `manager` to `executive`. A head of a function is its
 *   top role: a manager in a company with directors above, the executive in a
 *   startup. The title cannot say which, so it is kept by any band that
 *   reaches the span. It ranks below director and executive, which narrow it.
 * - `manager`: a people-management title only, see `peopleManagementTitle`.
 * - `lead`: lead, staff, principal. The ladder has no level for staff and
 *   principal, so both read as lead.
 * - `senior`: senior, sr.
 * - `mid`: mid, unless it opens "mid-market".
 * - `junior`: junior, jr, associate, entry.
 */
const levelMarkers: readonly (readonly [TitleSeniorityRange, RegExp])[] = [
  [
    single("executive"),
    /\b(?:vp|svp|evp|vice[\s-]+president|president|chief|c-level|c-suite|ceo|cto|cfo|coo|cio|cmo|cpo|cso|cro|cdo|cco|clo|chro|ciso|cxo)\b/iu,
  ],
  [single("director"), /\bdirector\b/iu],
  [Object.freeze({ max: "executive", min: "manager" }), /\bhead\s+of\b/iu],
  [single("manager"), peopleManagementTitle],
  [single("lead"), /\b(?:lead|staff|principal)\b/iu],
  [single("senior"), /\b(?:senior|sr)\b/iu],
  [single("mid"), /\bmid\b(?![\s-]*market\b)/iu],
  [single("junior"), /\b(?:junior|jr|associate|entry)\b/iu],
];

/**
 * The ladder levels a job title states with an explicit marker, or null when
 * it states none. Most titles name one level and the range has equal ends;
 * "Head of Engineering" spans manager to executive. Markers are matched as
 * whole words, so "Principled Engineer" and "Leadership Coach" have none.
 */
export function readTitleSeniorityRange(
  title: string,
): TitleSeniorityRange | null {
  const readable = title
    .replace(memberOfStaffTitle, " ")
    .replace(leadAsNounTitle, " ");
  for (const [range, pattern] of levelMarkers) {
    if (pattern.test(readable)) return range;
  }
  return null;
}

/**
 * The lowest ladder level a job title states with an explicit marker, or null
 * when it states none: the lower end of `readTitleSeniorityRange`.
 */
export function readTitleSeniorityLevel(
  title: string,
): RoleBrainSeniorityLevel | null {
  return readTitleSeniorityRange(title)?.min ?? null;
}

function titleIsInsideBand(
  title: string,
  band: RoleBrainSeniorityBand,
): boolean {
  const range = readTitleSeniorityRange(title);
  if (range === null) return true;
  return !(
    roleBrainSeniorityLevelRank(range.max) <
      roleBrainSeniorityLevelRank(band.levelMin) ||
    roleBrainSeniorityLevelRank(range.min) >
      roleBrainSeniorityLevelRank(band.levelMax)
  );
}

/**
 * The titles and years of experience inside a band: the part of the clamp both
 * persona shapes share.
 *
 * Years of experience become the intersection of the given range, where a null
 * maximum is open, with the band's range. A range that lies wholly outside the
 * band gets the band's own range. Titles whose marker is outside the band's
 * levels are dropped and titles with no marker are kept, so the result may have
 * no title at all; the caller treats that as an unusable persona.
 */
export function clampTitlesAndYearsToSeniorityBand(
  fields: Readonly<{
    titles: readonly string[];
    experienceYears: Readonly<{ min: number; max: number | null }>;
  }>,
  band: RoleBrainSeniorityBand,
): Readonly<{
  titles: readonly string[];
  experienceYears: Readonly<{ min: number; max: number }>;
}> {
  const min = Math.max(fields.experienceYears.min, band.yearsMin);
  const max =
    fields.experienceYears.max === null
      ? band.yearsMax
      : Math.min(fields.experienceYears.max, band.yearsMax);
  const experienceYears =
    min <= max ? { max, min } : { max: band.yearsMax, min: band.yearsMin };
  return Object.freeze({
    experienceYears: Object.freeze(experienceYears),
    titles: Object.freeze(
      fields.titles.filter((title) => titleIsInsideBand(title, band)),
    ),
  });
}

/**
 * The draft inside the band. A null band is a Role Brain version that has none,
 * and the draft is returned unchanged; otherwise the clamp above applies.
 */
export function applySeniorityBandToPersonaDraft(
  draft: AutonomousSourcingPersonaDraft,
  band: RoleBrainSeniorityBand | null,
): AutonomousSourcingPersonaDraft {
  if (band === null) return draft;
  return Object.freeze({
    ...draft,
    ...clampTitlesAndYearsToSeniorityBand(draft, band),
  });
}
