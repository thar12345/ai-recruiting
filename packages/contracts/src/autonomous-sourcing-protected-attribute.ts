import {
  autonomousSourcingProtectedAttributeCategories,
  type AutonomousSourcingProtectedAttributeCategory,
} from "@provena/domain";

import { textMentionsProtectedAttribute } from "./sourcing-checklist.ts";

/**
 * The screen a Role's learnings pass before they are saved. It is wider than
 * `textMentionsProtectedAttribute`, which covers age and gender only and is
 * unchanged: it composes that check for `age_or_gender` and adds word lists for
 * race and ethnicity, religion, disability, sexual orientation, pregnancy and
 * marital or family status.
 *
 * Nationality and language are deliberately not on it, so a learning can ask
 * for a language or a region. Like the age and gender check it leans to
 * refusing and has no allow-list: a real requirement that shares a word, such as
 * "disability insurance claims", is refused and the Member rewrites it. The
 * vectors file records those over-refusals so a change to a list is visible.
 *
 * The database cannot run this check. The edit door trusts the application
 * command, which screens every line before it calls the door.
 */

// `\b` only knows ASCII letters; these lookarounds use Unicode letters and
// digits. Re-declared here because the checklist keeps its own private.
const wordStart = String.raw`(?<![\p{L}\p{N}_])`;
const wordEnd = String.raw`(?![\p{L}\p{N}_])`;

function wordPattern(source: string): RegExp {
  return new RegExp(`${wordStart}(?:${source})${wordEnd}`, "u");
}

const personNouns = String.raw`candidates?|applicants?|people|persons?|folks?|men|man|women|woman|engineers?|developers?|professionals?|leaders?|founders?|managers?|executives?|individuals?|talent|workers?|staff|employees?|hires?|recruits?|students?|graduates?`;

const raceOrEthnicityPattern = wordPattern(
  String.raw`race|races|racial|racially|ethnic|ethnicity|ethnicities|caucasians?|hispanics?|latino|latina|latinx|latinos|latinas|people\s+of\s+colou?r|pocs?|bipocs?|african[\s-]americans?|asian[\s-]americans?|(?:black|white|asian)(?:[\s-]+(?:or|and)[\s-]+(?:black|white|asian|hispanic|latino|latina))?[\s-]+(?:${personNouns})`,
);

const religionPattern = wordPattern(
  String.raw`religion|religions|religious|christians?|muslims?|islam|islamic|jewish|jews?|hindus?|buddhists?|sikhs?|catholics?|protestants?|atheists?|church[\s-]?going|mosques?|synagogues?`,
);

const disabilityPattern = wordPattern(
  String.raw`disability|disabilities|disabled|handicap|handicapped|wheelchairs?|neurodivergent|neurodivergence|autistic|autism|adhd|dyslexic|dyslexia|able[\s-]bodied|chronic\s+illness(?:es)?`,
);

const sexualOrientationPattern = wordPattern(
  String.raw`gay|gays|lesbians?|bisexuals?|queer|lgbt(?:q(?:ia)?)?\+?|homosexuals?|heterosexuals?|sexual\s+orientation`,
);

const pregnancyPattern = wordPattern(
  String.raw`pregnant|pregnancy|pregnancies|maternity|paternity|parental\s+leave`,
);

const maritalOrFamilyStatusPattern = wordPattern(
  String.raw`married|unmarried|divorced|widowed|spouses?|husbands?|wife|wives|marital\s+status|family\s+status|children|kids|childcare|child[\s-]care|single\s+(?:parents?|mothers?|fathers?|moms?|dads?)|working\s+parents?|mothers?|fathers?|moms?|mums?|dads?`,
);

const wordCategoryPatterns: readonly (readonly [
  Exclude<AutonomousSourcingProtectedAttributeCategory, "age_or_gender">,
  RegExp,
])[] = [
  ["race_or_ethnicity", raceOrEthnicityPattern],
  ["religion", religionPattern],
  ["disability", disabilityPattern],
  ["sexual_orientation", sexualOrientationPattern],
  ["pregnancy", pregnancyPattern],
  ["marital_or_family_status", maritalOrFamilyStatusPattern],
];

// Fails the build if the tuple in the domain gains a category this file has no
// pattern for, or the other way round.
const coveredCategories: readonly string[] = [
  "age_or_gender",
  ...wordCategoryPatterns.map(([category]) => category),
];
if (
  coveredCategories.join() !==
  autonomousSourcingProtectedAttributeCategories.join()
) {
  throw new Error(
    "The protected attribute screen and the domain categories differ.",
  );
}

/**
 * The first category the text mentions, or null. Age and gender come first,
 * through the existing check, then the other categories in the order of the
 * domain tuple.
 */
export function autonomousSourcingProtectedAttributeCategory(
  text: string,
): AutonomousSourcingProtectedAttributeCategory | null {
  if (textMentionsProtectedAttribute(text)) {
    return "age_or_gender";
  }
  const normalized = text.normalize("NFC").toLowerCase().replace(/[‘’]/gu, "'");
  for (const [category, pattern] of wordCategoryPatterns) {
    if (pattern.test(normalized)) {
      return category;
    }
  }
  return null;
}

export function autonomousSourcingTextMentionsProtectedAttribute(
  text: string,
): boolean {
  return autonomousSourcingProtectedAttributeCategory(text) !== null;
}
