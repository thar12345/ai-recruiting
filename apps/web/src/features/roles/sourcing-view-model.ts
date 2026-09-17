import {
  describeSourcingSearchChips,
  type SourcingSearchChip,
  type SourcingSearchChipFormat,
  type SourcingWorkspaceSnapshot,
} from "@provena/application";
import {
  sourcingFilterDisplayGroups,
  type SourcingFieldKey,
  type SourcingFilterDisplayGroup,
  type SourcingFilterMode,
  type SourcingSearchCriterion,
  type SourcingSearchSignal,
  type SourcingSearchSort,
} from "@provena/contracts";

/**
 * Server-computed view model for the Sourcing tab. Chips are grouped and
 * ordered here so the client component renders plain data -- the field
 * catalog and the compiler stay out of the client bundle, and `en.json` owns
 * every word the Member reads.
 */

export type SourcingChipView = Readonly<{
  displayGroup: SourcingFilterDisplayGroup;
  field: SourcingFieldKey;
  format: SourcingSearchChipFormat;
  key: string;
  max: number | null;
  min: number | null;
  mode: SourcingFilterMode;
  radiusKm: number | null;
  value: string | null;
}>;

export type SourcingFilterGroupView = Readonly<{
  chips: readonly SourcingChipView[];
  group: SourcingFilterDisplayGroup;
}>;

export type SourcingRankingCriterionView = Readonly<{
  key: string;
  kind: "judgement" | "signal";
  signal: SourcingSearchSignal | null;
  text: string | null;
  weight: "high" | "low" | "medium";
}>;

export type SourcingVersionMetaView = Readonly<{
  createdAt: string;
  createdByName: string | null;
  versionNumber: number;
}>;

export type SourcingWorkspaceView = Readonly<{
  brainApproved: boolean;
  currentVersionId: string | null;
  filterGroups: readonly SourcingFilterGroupView[];
  hasStrategy: boolean;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  lockVersion: string | null;
  ranking: readonly SourcingRankingCriterionView[];
  roleId: string;
  sort: SourcingSearchSort;
  versionMeta: SourcingVersionMetaView | null;
}>;

function toChipView(chip: SourcingSearchChip): SourcingChipView {
  return Object.freeze({
    displayGroup: chip.displayGroup,
    field: chip.field,
    format: chip.format,
    key: chip.key,
    max: chip.max,
    min: chip.min,
    mode: chip.mode,
    radiusKm: chip.radiusKm,
    value: chip.value,
  });
}

function toFilterGroups(
  chips: readonly SourcingSearchChip[],
): readonly SourcingFilterGroupView[] {
  return Object.freeze(
    sourcingFilterDisplayGroups
      .map((group) =>
        Object.freeze({
          chips: Object.freeze(
            chips.filter((chip) => chip.displayGroup === group).map(toChipView),
          ),
          group,
        }),
      )
      .filter((entry) => entry.chips.length > 0),
  );
}

function criterionKey(criterion: SourcingSearchCriterion): string {
  return criterion.kind === "signal"
    ? `signal|${criterion.signal ?? ""}`
    : `judgement|${criterion.text ?? ""}`;
}

export function toSourcingWorkspaceView(
  snapshot: SourcingWorkspaceSnapshot,
  roleId: string,
): SourcingWorkspaceView {
  const spec = snapshot.currentVersion?.spec ?? null;
  const chips = spec === null ? [] : describeSourcingSearchChips(spec);

  return Object.freeze({
    brainApproved: snapshot.roleBrainApproved,
    currentVersionId: snapshot.currentVersionId,
    filterGroups: toFilterGroups(chips),
    hasStrategy: snapshot.currentVersion !== null,
    lockVersion: snapshot.lockVersion?.toString() ?? null,
    ranking: Object.freeze(
      (spec?.ranking ?? []).map((criterion) =>
        Object.freeze({
          key: criterionKey(criterion),
          kind: criterion.kind,
          signal: criterion.signal,
          text: criterion.text,
          weight: criterion.weight,
        }),
      ),
    ),
    roleId,
    sort: spec?.sort ?? "stable",
    versionMeta:
      snapshot.currentVersion === null
        ? null
        : Object.freeze({
            createdAt: snapshot.currentVersion.createdAt.toISOString(),
            createdByName: snapshot.currentVersion.createdByName,
            versionNumber: snapshot.currentVersion.versionNumber,
          }),
  });
}
