/**
 * The sentence an autonomous sourcing search sends to Exa. Exa cannot filter by company, title or
 * place, so the text only steers it and code checks every returned profile afterwards. Both the
 * per-company engine's query compiler and the role persona search plan write their text here, so
 * the two never drift apart. Pure: no clock, no fetch, no database.
 */

/** The most characters the Exa adapter and the search tables accept. */
export const autonomousSourcingSearchTextMaximumLength = 500;

/** Whether the person works at the company now, used to, or either. */
export type AutonomousSourcingSearchTextEmployment =
  "current" | "former" | "either";

export type AutonomousSourcingSearchTextInput = Readonly<{
  titles: readonly string[];
  employment: AutonomousSourcingSearchTextEmployment;
  /** The company the person works or worked at, or null for a search across the market. */
  company: Readonly<{ name: string; domain: string | null }> | null;
  locations: readonly string[];
}>;

export type AutonomousSourcingSearchTextResult =
  | Readonly<{ outcome: "composed"; text: string }>
  | Readonly<{ outcome: "refused"; reason: "empty" | "too_long" }>;

function oneLine(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function employmentPhrase(
  employment: AutonomousSourcingSearchTextEmployment,
): string {
  if (employment === "current") return "currently at";
  if (employment === "former") return "formerly at";
  return "at";
}

function placeClause(locations: readonly string[]): string {
  return locations.length === 0 ? "" : ` in ${locations.join(" or ")}`;
}

function companyText(
  titles: readonly string[],
  employment: AutonomousSourcingSearchTextEmployment,
  company: string,
  domain: string | null,
  locations: readonly string[],
): string {
  const site = domain === null ? "" : ` (${domain})`;
  return `${titles.join(" or ")} ${employmentPhrase(employment)} ${company}${site}${placeClause(locations)}`;
}

function marketText(
  titles: readonly string[],
  locations: readonly string[],
): string {
  return `${titles.join(" or ")}${placeClause(locations)}`;
}

/**
 * The one text for a person description: the titles, whether the person is at the company now or
 * was, the company, its domain when known, and the places. Experience, tenure and education are
 * never in the text; code checks them. A text over 500 characters loses its trailing titles first
 * (one stays), then its places, then the domain, and is refused when that is still too long. With
 * no company the text is the titles and places only, trimmed in the same order. The protected
 * attribute screen is not here: the caller runs it over the composed text.
 */
export function composeAutonomousSourcingSearchText(
  input: AutonomousSourcingSearchTextInput,
): AutonomousSourcingSearchTextResult {
  const titles = input.titles.map(oneLine).filter((title) => title !== "");
  const locations = input.locations
    .map(oneLine)
    .filter((location) => location !== "");
  const company = input.company === null ? null : oneLine(input.company.name);
  const domain =
    input.company === null || input.company.domain === null
      ? null
      : oneLine(input.company.domain) || null;
  if (titles.length === 0 || company === "") {
    return Object.freeze({
      outcome: "refused" as const,
      reason: "empty" as const,
    });
  }

  const write = (
    keptTitles: readonly string[],
    keptDomain: string | null,
    keptLocations: readonly string[],
  ) =>
    company === null
      ? marketText(keptTitles, keptLocations)
      : companyText(
          keptTitles,
          input.employment,
          company,
          keptDomain,
          keptLocations,
        );
  const fits = (text: string) =>
    text.length <= autonomousSourcingSearchTextMaximumLength;

  let keptTitles = titles;
  let keptLocations = locations;
  let keptDomain = domain;
  let text = write(keptTitles, keptDomain, keptLocations);
  while (!fits(text) && keptTitles.length > 1) {
    keptTitles = keptTitles.slice(0, -1);
    text = write(keptTitles, keptDomain, keptLocations);
  }
  while (!fits(text) && keptLocations.length > 0) {
    keptLocations = keptLocations.slice(0, -1);
    text = write(keptTitles, keptDomain, keptLocations);
  }
  if (!fits(text) && keptDomain !== null) {
    keptDomain = null;
    text = write(keptTitles, keptDomain, keptLocations);
  }
  if (!fits(text)) {
    return Object.freeze({
      outcome: "refused" as const,
      reason: "too_long" as const,
    });
  }
  return Object.freeze({ outcome: "composed" as const, text });
}
