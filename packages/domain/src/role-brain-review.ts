import {
  roleBrainSections,
  type RoleBrainSection,
} from "./role-brain-generation.ts";

export type RoleBrainEditItem = Readonly<{
  displayText: string;
  evidenceExemptionReason: string | null;
  evidenceLineIds: readonly string[];
  sourceItemId: string | null;
}>;

export type RoleBrainEditSection = Readonly<{
  coverage: "covered" | "not_covered";
  items: readonly RoleBrainEditItem[];
  section: RoleBrainSection;
}>;

export type RoleBrainEditSnapshot = readonly RoleBrainEditSection[];

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Validate a complete replacement snapshot before it reaches persistence. */
export function isValidRoleBrainEditSnapshot(
  snapshot: RoleBrainEditSnapshot,
): boolean {
  if (
    snapshot.length !== roleBrainSections.length ||
    snapshot.some((entry, index) => entry.section !== roleBrainSections[index])
  ) {
    return false;
  }

  const usedSourceIds = new Set<string>();
  for (const section of snapshot) {
    if (
      section.items.length > 50 ||
      (section.coverage === "covered") !== section.items.length > 0
    ) {
      return false;
    }
    const normalizedText = new Set<string>();
    for (const item of section.items) {
      const displayText = item.displayText.trim();
      const exemption = item.evidenceExemptionReason?.trim() ?? null;
      if (
        displayText.length === 0 ||
        displayText !== item.displayText ||
        displayText.length > 5_000 ||
        item.evidenceLineIds.length > 100 ||
        (item.sourceItemId !== null &&
          !canonicalUuidPattern.test(item.sourceItemId)) ||
        item.evidenceLineIds.some(
          (lineId) => !canonicalUuidPattern.test(lineId),
        ) ||
        new Set(item.evidenceLineIds).size !== item.evidenceLineIds.length ||
        (item.evidenceLineIds.length === 0 &&
          (exemption === null || exemption.length === 0)) ||
        (item.evidenceExemptionReason !== null &&
          exemption !== item.evidenceExemptionReason) ||
        (exemption !== null && exemption.length > 500)
      ) {
        return false;
      }
      if (item.sourceItemId !== null) {
        if (usedSourceIds.has(item.sourceItemId)) return false;
        usedSourceIds.add(item.sourceItemId);
      }
      const key = displayText.normalize("NFKC").toLocaleLowerCase();
      if (normalizedText.has(key)) return false;
      normalizedText.add(key);
    }
  }
  return true;
}

export type ApprovedRoleBrainRequirement =
  | Readonly<{ ok: true; versionId: string }>
  | Readonly<{
      error:
        | "role_brain_approval_stale"
        | "role_brain_not_approved"
        | "role_brain_unavailable";
      ok: false;
    }>;

/** Fail closed unless the available current Role Brain is exactly approved. */
export function requireApprovedRoleBrain(
  approval:
    | Readonly<{
        availability: "available";
        currentVersionId: string | null;
        latestApprovedVersionId: string | null;
      }>
    | Readonly<{ availability: "unavailable" }>,
): ApprovedRoleBrainRequirement {
  if (approval.availability === "unavailable") {
    return Object.freeze({ error: "role_brain_unavailable", ok: false });
  }
  if (approval.latestApprovedVersionId === null) {
    return Object.freeze({ error: "role_brain_not_approved", ok: false });
  }
  if (
    approval.currentVersionId === null ||
    approval.currentVersionId !== approval.latestApprovedVersionId
  ) {
    return Object.freeze({ error: "role_brain_approval_stale", ok: false });
  }
  return Object.freeze({ ok: true, versionId: approval.currentVersionId });
}
