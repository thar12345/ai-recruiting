import {
  isRoleBrainSeniorityLevel,
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityYearsMaximum,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

/** The four band fields as the editor holds them: a level id or years text, empty when unset. */
export type SeniorityBandDraft = Readonly<{
  levelMax: string;
  levelMin: string;
  yearsMax: string;
  yearsMin: string;
}>;

export const emptySeniorityBandDraft: SeniorityBandDraft = Object.freeze({
  levelMax: "",
  levelMin: "",
  yearsMax: "",
  yearsMin: "",
});

export type SeniorityBandDraftState =
  | Readonly<{ status: "empty" }>
  | Readonly<{ band: RoleBrainSeniorityBand; status: "complete" }>
  | Readonly<{
      problem:
        "incomplete" | "levels_inverted" | "years_inverted" | "years_invalid";
      status: "invalid";
    }>;

export function seniorityBandDraftOf(
  band: RoleBrainSeniorityBand | null,
): SeniorityBandDraft {
  if (band === null) return emptySeniorityBandDraft;
  return Object.freeze({
    levelMax: band.levelMax,
    levelMin: band.levelMin,
    yearsMax: String(band.yearsMax),
    yearsMin: String(band.yearsMin),
  });
}

function readYears(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  const years = Number(trimmed);
  return years <= roleBrainSeniorityYearsMaximum ? years : null;
}

/**
 * A draft is empty (the band stays unset), complete (a valid band) or
 * invalid with the first problem to show. A band is all four values or none.
 */
export function evaluateSeniorityBandDraft(
  draft: SeniorityBandDraft,
): SeniorityBandDraftState {
  const fields = [
    draft.levelMin,
    draft.levelMax,
    draft.yearsMin.trim(),
    draft.yearsMax.trim(),
  ];
  if (fields.every((field) => field === "")) {
    return Object.freeze({ status: "empty" });
  }
  if (fields.some((field) => field === "")) {
    return Object.freeze({ problem: "incomplete", status: "invalid" });
  }
  const { levelMax, levelMin } = draft;
  const yearsMin = readYears(draft.yearsMin);
  const yearsMax = readYears(draft.yearsMax);
  if (
    !isRoleBrainSeniorityLevel(levelMin) ||
    !isRoleBrainSeniorityLevel(levelMax)
  ) {
    return Object.freeze({ problem: "incomplete", status: "invalid" });
  }
  if (
    roleBrainSeniorityLevelRank(levelMin) >
    roleBrainSeniorityLevelRank(levelMax)
  ) {
    return Object.freeze({ problem: "levels_inverted", status: "invalid" });
  }
  if (yearsMin === null || yearsMax === null) {
    return Object.freeze({ problem: "years_invalid", status: "invalid" });
  }
  if (yearsMin > yearsMax) {
    return Object.freeze({ problem: "years_inverted", status: "invalid" });
  }
  return Object.freeze({
    band: Object.freeze({ levelMax, levelMin, yearsMax, yearsMin }),
    status: "complete",
  });
}
