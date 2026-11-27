/**
 * The seniority ladder a Role's band is stated on, lowest first. Staff and
 * principal titles are read as `lead` by whatever compares a person's title
 * with a band; they are not levels of their own.
 */
export const roleBrainSeniorityLevels = [
  "junior",
  "mid",
  "senior",
  "lead",
  "manager",
  "director",
  "executive",
] as const;

export type RoleBrainSeniorityLevel = (typeof roleBrainSeniorityLevels)[number];

export const roleBrainSeniorityYearsMaximum = 50;

/**
 * The level range and the range of years of experience a Role aims at. All
 * four fields are required: a band is complete or absent. The years are a
 * range of experience computed from work dates, never an age.
 */
export type RoleBrainSeniorityBand = Readonly<{
  levelMax: RoleBrainSeniorityLevel;
  levelMin: RoleBrainSeniorityLevel;
  yearsMax: number;
  yearsMin: number;
}>;

/** Position on the ladder: 0 for `junior` up to 6 for `executive`. */
export function roleBrainSeniorityLevelRank(
  level: RoleBrainSeniorityLevel,
): number {
  return roleBrainSeniorityLevels.indexOf(level);
}

export function isRoleBrainSeniorityLevel(
  value: unknown,
): value is RoleBrainSeniorityLevel {
  return (
    typeof value === "string" &&
    (roleBrainSeniorityLevels as readonly string[]).includes(value)
  );
}

function isYears(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= roleBrainSeniorityYearsMaximum
  );
}

/**
 * A band is valid when it has exactly the four fields, both levels are on the
 * ladder with the minimum not above the maximum, and both years are whole
 * numbers from 0 to 50 with the minimum not above the maximum. Mirrors
 * `private.role_brain_seniority_band_is_valid`.
 */
export function isValidRoleBrainSeniorityBand(
  value: unknown,
): value is RoleBrainSeniorityBand {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value).sort();
  if (
    keys.length !== 4 ||
    keys.join(",") !== "levelMax,levelMin,yearsMax,yearsMin"
  ) {
    return false;
  }
  const levelMin: unknown = Reflect.get(value, "levelMin");
  const levelMax: unknown = Reflect.get(value, "levelMax");
  const yearsMin: unknown = Reflect.get(value, "yearsMin");
  const yearsMax: unknown = Reflect.get(value, "yearsMax");
  return (
    isRoleBrainSeniorityLevel(levelMin) &&
    isRoleBrainSeniorityLevel(levelMax) &&
    roleBrainSeniorityLevelRank(levelMin) <=
      roleBrainSeniorityLevelRank(levelMax) &&
    isYears(yearsMin) &&
    isYears(yearsMax) &&
    yearsMin <= yearsMax
  );
}
