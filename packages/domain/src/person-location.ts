/**
 * PRO-494. Reads the country a person's own location text names, for the code
 * rule "located in one of these countries". The text is free-form ("Austin,
 * TX", "Berlin, Germany", "Greater Boston Area", "Remote"), so the parser
 * answers only when the text says a country outright, by name, or by a US state
 * or Canadian province: every other text is `null`, which a caller treats as
 * "cannot tell" and never as a country. It is deliberately small and bounded.
 */

const unitedStatesStates: ReadonlyArray<readonly [string, string]> = [
  ["al", "alabama"],
  ["ak", "alaska"],
  ["az", "arizona"],
  ["ar", "arkansas"],
  ["ca", "california"],
  ["co", "colorado"],
  ["ct", "connecticut"],
  ["de", "delaware"],
  ["fl", "florida"],
  ["ga", "georgia"],
  ["hi", "hawaii"],
  ["id", "idaho"],
  ["il", "illinois"],
  ["in", "indiana"],
  ["ia", "iowa"],
  ["ks", "kansas"],
  ["ky", "kentucky"],
  ["la", "louisiana"],
  ["me", "maine"],
  ["md", "maryland"],
  ["ma", "massachusetts"],
  ["mi", "michigan"],
  ["mn", "minnesota"],
  ["ms", "mississippi"],
  ["mo", "missouri"],
  ["mt", "montana"],
  ["ne", "nebraska"],
  ["nv", "nevada"],
  ["nh", "new hampshire"],
  ["nj", "new jersey"],
  ["nm", "new mexico"],
  ["ny", "new york"],
  ["nc", "north carolina"],
  ["nd", "north dakota"],
  ["oh", "ohio"],
  ["ok", "oklahoma"],
  ["or", "oregon"],
  ["pa", "pennsylvania"],
  ["ri", "rhode island"],
  ["sc", "south carolina"],
  ["sd", "south dakota"],
  ["tn", "tennessee"],
  ["tx", "texas"],
  ["ut", "utah"],
  ["vt", "vermont"],
  ["va", "virginia"],
  ["wa", "washington state"],
  ["wv", "west virginia"],
  ["wi", "wisconsin"],
  ["wy", "wyoming"],
  ["dc", "district of columbia"],
];

/** "Georgia" is a US state and a country, so a bare "Georgia" tells nothing. */
const ambiguousStateNames: ReadonlySet<string> = new Set(["georgia"]);

const canadianProvinces: ReadonlyArray<readonly [string, string]> = [
  ["ab", "alberta"],
  ["bc", "british columbia"],
  ["mb", "manitoba"],
  ["nb", "new brunswick"],
  ["nl", "newfoundland and labrador"],
  ["ns", "nova scotia"],
  ["nt", "northwest territories"],
  ["nu", "nunavut"],
  ["on", "ontario"],
  ["pe", "prince edward island"],
  ["qc", "quebec"],
  ["sk", "saskatchewan"],
  ["yt", "yukon"],
];

const countries: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "US",
    [
      "united states",
      "united states of america",
      "usa",
      "us",
      "u s",
      "u s a",
      "america",
    ],
  ],
  ["CA", ["canada"]],
  [
    "GB",
    [
      "united kingdom",
      "uk",
      "great britain",
      "england",
      "scotland",
      "wales",
      "northern ireland",
    ],
  ],
  ["IE", ["ireland"]],
  ["DE", ["germany", "deutschland"]],
  ["FR", ["france"]],
  ["ES", ["spain", "españa"]],
  ["PT", ["portugal"]],
  ["IT", ["italy", "italia"]],
  ["NL", ["netherlands", "the netherlands", "holland"]],
  ["BE", ["belgium"]],
  ["CH", ["switzerland"]],
  ["AT", ["austria"]],
  ["SE", ["sweden"]],
  ["NO", ["norway"]],
  ["DK", ["denmark"]],
  ["FI", ["finland"]],
  ["PL", ["poland"]],
  ["CZ", ["czechia", "czech republic"]],
  ["RO", ["romania"]],
  ["UA", ["ukraine"]],
  ["GR", ["greece"]],
  ["TR", ["turkey", "türkiye"]],
  ["IL", ["israel"]],
  ["AE", ["united arab emirates", "uae"]],
  ["SA", ["saudi arabia"]],
  ["EG", ["egypt"]],
  ["ZA", ["south africa"]],
  ["NG", ["nigeria"]],
  ["KE", ["kenya"]],
  ["IN", ["india"]],
  ["PK", ["pakistan"]],
  ["BD", ["bangladesh"]],
  ["LK", ["sri lanka"]],
  ["CN", ["china", "people's republic of china"]],
  ["HK", ["hong kong"]],
  ["TW", ["taiwan"]],
  ["JP", ["japan"]],
  ["KR", ["south korea", "korea", "republic of korea"]],
  ["SG", ["singapore"]],
  ["MY", ["malaysia"]],
  ["ID", ["indonesia"]],
  ["PH", ["philippines"]],
  ["VN", ["vietnam", "viet nam"]],
  ["TH", ["thailand"]],
  ["AU", ["australia"]],
  ["NZ", ["new zealand"]],
  ["BR", ["brazil", "brasil"]],
  ["AR", ["argentina"]],
  ["CL", ["chile"]],
  ["CO", ["colombia"]],
  ["MX", ["mexico", "méxico"]],
  ["PE", ["peru"]],
  ["UY", ["uruguay"]],
  ["RU", ["russia"]],
];

/**
 * Every ISO 3166 alpha-2 code, lower case. A two-letter part after a comma that
 * is one of these ("Berlin, DE", "Vancouver, CA", "Bengaluru, IN") could be a
 * country as easily as a US state or a Canadian province, so it decides nothing
 * on its own.
 */
const isoCountryCodes: ReadonlySet<string> = new Set([
  "ad",
  "ae",
  "af",
  "ag",
  "ai",
  "al",
  "am",
  "ao",
  "aq",
  "ar",
  "as",
  "at",
  "au",
  "aw",
  "ax",
  "az",
  "ba",
  "bb",
  "bd",
  "be",
  "bf",
  "bg",
  "bh",
  "bi",
  "bj",
  "bl",
  "bm",
  "bn",
  "bo",
  "bq",
  "br",
  "bs",
  "bt",
  "bv",
  "bw",
  "by",
  "bz",
  "ca",
  "cc",
  "cd",
  "cf",
  "cg",
  "ch",
  "ci",
  "ck",
  "cl",
  "cm",
  "cn",
  "co",
  "cr",
  "cu",
  "cv",
  "cw",
  "cx",
  "cy",
  "cz",
  "de",
  "dj",
  "dk",
  "dm",
  "do",
  "dz",
  "ec",
  "ee",
  "eg",
  "eh",
  "er",
  "es",
  "et",
  "fi",
  "fj",
  "fk",
  "fm",
  "fo",
  "fr",
  "ga",
  "gb",
  "gd",
  "ge",
  "gf",
  "gg",
  "gh",
  "gi",
  "gl",
  "gm",
  "gn",
  "gp",
  "gq",
  "gr",
  "gs",
  "gt",
  "gu",
  "gw",
  "gy",
  "hk",
  "hm",
  "hn",
  "hr",
  "ht",
  "hu",
  "id",
  "ie",
  "il",
  "im",
  "in",
  "io",
  "iq",
  "ir",
  "is",
  "it",
  "je",
  "jm",
  "jo",
  "jp",
  "ke",
  "kg",
  "kh",
  "ki",
  "km",
  "kn",
  "kp",
  "kr",
  "kw",
  "ky",
  "kz",
  "la",
  "lb",
  "lc",
  "li",
  "lk",
  "lr",
  "ls",
  "lt",
  "lu",
  "lv",
  "ly",
  "ma",
  "mc",
  "md",
  "me",
  "mf",
  "mg",
  "mh",
  "mk",
  "ml",
  "mm",
  "mn",
  "mo",
  "mp",
  "mq",
  "mr",
  "ms",
  "mt",
  "mu",
  "mv",
  "mw",
  "mx",
  "my",
  "mz",
  "na",
  "nc",
  "ne",
  "nf",
  "ng",
  "ni",
  "nl",
  "no",
  "np",
  "nr",
  "nu",
  "nz",
  "om",
  "pa",
  "pe",
  "pf",
  "pg",
  "ph",
  "pk",
  "pl",
  "pm",
  "pn",
  "pr",
  "ps",
  "pt",
  "pw",
  "py",
  "qa",
  "re",
  "ro",
  "rs",
  "ru",
  "rw",
  "sa",
  "sb",
  "sc",
  "sd",
  "se",
  "sg",
  "sh",
  "si",
  "sj",
  "sk",
  "sl",
  "sm",
  "sn",
  "so",
  "sr",
  "ss",
  "st",
  "sv",
  "sx",
  "sy",
  "sz",
  "tc",
  "td",
  "tf",
  "tg",
  "th",
  "tj",
  "tk",
  "tl",
  "tm",
  "tn",
  "to",
  "tr",
  "tt",
  "tv",
  "tw",
  "tz",
  "ua",
  "ug",
  "um",
  "us",
  "uy",
  "uz",
  "va",
  "vc",
  "ve",
  "vg",
  "vi",
  "vn",
  "vu",
  "wf",
  "ws",
  "ye",
  "yt",
  "za",
  "zm",
  "zw",
]);

function lookup(
  rows: ReadonlyArray<readonly [string, readonly string[] | string]>,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const [code, names] of rows) {
    for (const name of typeof names === "string" ? [names] : names) {
      map.set(name, code);
    }
  }
  return map;
}

const countryByName = lookup(countries);
const stateNames = new Set(
  unitedStatesStates
    .map(([, name]) => name)
    .filter((name) => !ambiguousStateNames.has(name)),
);
const stateNamesNeedingContext = new Set(["washington state"]);
const stateAbbreviations = new Set(unitedStatesStates.map(([code]) => code));
const provinceNames = new Set(canadianProvinces.map(([, name]) => name));
const provinceAbbreviations = new Set(canadianProvinces.map(([code]) => code));
const workModeWords = new Set(["remote", "hybrid", "onsite", "on site"]);

function normalizedParts(location: string): readonly string[] {
  const cleaned = location
    .normalize("NFC")
    .toLowerCase()
    .replace(/\./gu, "")
    .replace(/\([^)]*\)/gu, " ");
  return cleaned
    .split(/[,;|/]|\s[-–—]\s/u)
    .map((part) => part.replace(/\s+/gu, " ").trim())
    .filter((part) => part !== "" && !workModeWords.has(part));
}

/**
 * The ISO 3166 alpha-2 country a location text names, or `null` when it does
 * not say. A last part that is a country name decides it. A US state name, or
 * a state or province abbreviation after a comma, decides the United States or
 * Canada, unless the abbreviation is also an ISO country code ("DE", "IN",
 * "CA"): then the text must say more, as "Vancouver, BC, CA" does. A metro area ("Greater Boston Area"), a bare "Remote" and anything
 * unrecognised are `null`.
 */
export function personLocationCountry(location: string | null): string | null {
  if (location === null) return null;
  const parts = normalizedParts(location);
  const last = parts.at(-1);
  if (last === undefined) return null;

  const country = countryByName.get(last);
  if (country !== undefined) return country;
  if (stateNames.has(last)) return "US";
  if (stateNamesNeedingContext.has(last)) return parts.length > 1 ? "US" : null;
  if (provinceNames.has(last)) return "CA";
  if (parts.length > 1) {
    const before = parts.at(-2);
    if (isoCountryCodes.has(last)) {
      // "BC, CA" says more: the part before is a province that is not a country code.
      if (
        before !== undefined &&
        last === "ca" &&
        provinceAbbreviations.has(before) &&
        !isoCountryCodes.has(before)
      )
        return "CA";
      return null;
    }
    if (stateAbbreviations.has(last)) return "US";
    if (provinceAbbreviations.has(last)) return "CA";
  }
  return null;
}

function wordsOf(text: string): string {
  return ` ${text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

const bareUnitedStatesNames: ReadonlySet<string> = new Set([
  "us",
  "u s",
  "america",
]);
const capitalUnitedStates = /(?<![\p{L}\p{N}])(?:US|U\.S\.)(?![\p{L}\p{N}])/u;

/**
 * The ISO 3166 alpha-2 countries a sentence names as whole words, sorted. It reads a rule sentence such as
 * "Based in the US or Canada", not a person's location: country names and aliases from the table above, a
 * US state or Canadian province name (not the ambiguous "Georgia") as its country, and "US" or "U.S." only
 * when written in capitals, because "join us" is not a country. A state or province is read first and set
 * aside, so "New Mexico" does not also name Mexico. A sentence that names none gives an empty list, which a
 * caller treats as "cannot tell".
 */
export function countriesNamedInLocationText(text: string): readonly string[] {
  const found = new Set<string>();
  if (capitalUnitedStates.test(text)) found.add("US");

  let remaining = wordsOf(text);
  const take = (name: string, code: string): void => {
    const needle = wordsOf(name);
    if (remaining.includes(needle)) {
      found.add(code);
      remaining = remaining.split(needle).join(" ");
    }
  };
  const longestFirst = (names: readonly string[]): readonly string[] =>
    [...names].sort((a, b) => b.length - a.length);

  for (const name of longestFirst([
    ...stateNames,
    ...stateNamesNeedingContext,
  ])) {
    take(name, "US");
  }
  for (const name of longestFirst([...provinceNames])) take(name, "CA");
  for (const name of longestFirst([...countryByName.keys()])) {
    if (bareUnitedStatesNames.has(name)) continue;
    take(name, countryByName.get(name) ?? "");
  }
  found.delete("");
  return Object.freeze([...found].sort());
}
