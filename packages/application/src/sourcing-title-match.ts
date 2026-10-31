/**
 * How close a job title is to a title phrase a requirement or a preference
 * names. A profile writes "Sr. Software Engineer" for "Senior Software
 * Engineer", "SDE III" for a software development engineer and "Senior Full
 * Stack Engineer" for a senior engineer of some other kind, so a literal
 * substring test hides people a Member would call a match.
 *
 * The title is read as words. Abbreviations are written out first, and a few
 * words that name the same job (developer and engineer) read as one. The
 * closeness is the share of the phrase's words the title covers, and it is
 * only partial when the title covers the phrase's last word, the kind of job:
 * "Senior Account Manager" does not come close to "Senior Account Executive".
 * A title that covers every word, in any order, matches (1); one that covers
 * half or more, including the kind of job, is near (the evaluator reads 0.5
 * and above as near); anything else is 0.
 */

const abbreviations: ReadonlyMap<string, readonly string[]> = new Map([
  ["sr", ["senior"]],
  ["snr", ["senior"]],
  ["jr", ["junior"]],
  ["jnr", ["junior"]],
  ["eng", ["engineer"]],
  ["engr", ["engineer"]],
  ["engg", ["engineer"]],
  ["dev", ["developer"]],
  ["mgr", ["manager"]],
  ["swe", ["software", "engineer"]],
  ["sde", ["software", "development", "engineer"]],
  ["sdet", ["software", "development", "engineer", "test"]],
]);

/** Words that name the same job read as one, after abbreviations are written
 * out; "development" adds nothing to "software development engineer". */
const equivalents: ReadonlyMap<string, string | null> = new Map([
  ["engineers", "engineer"],
  ["engineering", "engineer"],
  ["developer", "engineer"],
  ["developers", "engineer"],
  ["programmer", "engineer"],
  ["development", null],
  ["managers", "manager"],
]);

function titleWords(value: string): readonly string[] {
  const words: string[] = [];
  for (const raw of value.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw === "") continue;
    for (const written of abbreviations.get(raw) ?? [raw]) {
      const word = equivalents.has(written)
        ? (equivalents.get(written) ?? null)
        : written;
      if (word !== null) words.push(word);
    }
  }
  return words;
}

function phraseCloseness(
  titleWordSet: ReadonlySet<string>,
  phrase: string,
): number {
  const words = [...new Set(titleWords(phrase))];
  if (words.length === 0) return 0;
  const covered = words.filter((word) => titleWordSet.has(word)).length;
  if (covered === words.length) return 1;
  const kindOfJob = words[words.length - 1]!;
  const closeness = covered / words.length;
  return titleWordSet.has(kindOfJob) && closeness >= 0.5 ? closeness : 0;
}

/** The best closeness of `title` to any of `phrases`, in `[0, 1]`. */
export function titleCloseness(
  title: string,
  phrases: readonly string[],
): number {
  const lowered = title.trim().toLowerCase();
  const titleWordSet = new Set(titleWords(title));
  let best = 0;
  for (const phrase of phrases) {
    const target = phrase.trim().toLowerCase();
    if (target !== "" && lowered.includes(target)) return 1;
    best = Math.max(best, phraseCloseness(titleWordSet, phrase));
    if (best === 1) return 1;
  }
  return best;
}
