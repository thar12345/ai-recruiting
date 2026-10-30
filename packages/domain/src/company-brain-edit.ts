import {
  companyBrainSections,
  companyBrainLegacySections,
  type CompanyBrainCoverage,
  type CompanyBrainItemOrigin,
  type CompanyBrainSection,
  type CompanyBrainSectionProvenance,
} from "./company-brain.ts";

export type CompanyBrainEditItem = Readonly<{
  itemId: string | null;
  text: string;
}>;

export type CompanyBrainEditSection = Readonly<{
  coverage: CompanyBrainCoverage;
  editReason: string | null;
  items: readonly CompanyBrainEditItem[];
  section: CompanyBrainSection;
}>;

export type CompanyBrainEditSnapshot = readonly CompanyBrainEditSection[];

export type CurrentCompanyBrainEditItem = Readonly<{
  itemId: string;
  origin: CompanyBrainItemOrigin;
  stableKey: string;
  text: string;
}>;

export type CurrentCompanyBrainEditSection = Readonly<{
  coverage: CompanyBrainCoverage;
  items: readonly CurrentCompanyBrainEditItem[];
  provenance: CompanyBrainSectionProvenance;
  section: CompanyBrainSection;
}>;

export type CompanyBrainEditComparison = Readonly<{
  changedSections: readonly CompanyBrainSection[];
  normalizedSnapshot: CompanyBrainEditSnapshot;
}>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function snapshotSections(
  snapshot: readonly { section: CompanyBrainSection }[],
) {
  return [companyBrainSections, companyBrainLegacySections].find(
    (sections) =>
      snapshot.length === sections.length &&
      snapshot.every((entry, index) => entry.section === sections[index]),
  );
}

function normalizeProse(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function sameSection(
  current: CurrentCompanyBrainEditSection,
  proposed: CompanyBrainEditSection,
): boolean {
  return (
    current.coverage === proposed.coverage &&
    current.items.length === proposed.items.length &&
    proposed.items.every((item, index) => {
      const currentItem = current.items[index];
      return (
        currentItem !== undefined &&
        item.itemId === currentItem.itemId &&
        item.text === currentItem.text
      );
    })
  );
}

/** Validate and normalize a complete source-free snapshot without current state. */
export function normalizeCompanyBrainEditSnapshot(
  proposed: CompanyBrainEditSnapshot,
): CompanyBrainEditSnapshot | null {
  const sections = snapshotSections(proposed);
  if (sections === undefined) return null;

  const submittedIds = new Set<string>();
  const normalized: CompanyBrainEditSection[] = [];
  for (const section of proposed) {
    if (
      Object.keys(section).sort().join(",") !==
        ["coverage", "editReason", "items", "section"].sort().join(",") ||
      (section.coverage !== "supported" && section.coverage !== "unknown") ||
      section.items.length >
        (sections === companyBrainLegacySections &&
        ["what_they_do", "stage_and_funding"].includes(section.section)
          ? 1
          : 10)
    ) {
      return null;
    }
    const normalizedItems: CompanyBrainEditItem[] = [];
    const texts = new Set<string>();
    for (const item of section.items) {
      if (
        Object.keys(item).sort().join(",") !== "itemId,text" ||
        typeof item.text !== "string" ||
        (item.itemId !== null && typeof item.itemId !== "string")
      ) {
        return null;
      }
      const text = normalizeProse(item.text);
      const itemId = item.itemId?.toLowerCase() ?? null;
      const duplicateKey = text.toLocaleLowerCase();
      if (
        text === "" ||
        [...text].length > 1_500 ||
        texts.has(duplicateKey) ||
        (itemId !== null &&
          (!canonicalUuidPattern.test(itemId) || submittedIds.has(itemId)))
      ) {
        return null;
      }
      texts.add(duplicateKey);
      if (itemId !== null) submittedIds.add(itemId);
      normalizedItems.push(Object.freeze({ itemId, text }));
    }
    if ((section.coverage === "supported") !== normalizedItems.length > 0) {
      return null;
    }
    if (section.editReason !== null && typeof section.editReason !== "string") {
      return null;
    }
    const editReason =
      section.editReason === null ? null : normalizeProse(section.editReason);
    if (
      editReason !== null &&
      (editReason === "" || [...editReason].length > 500)
    ) {
      return null;
    }
    normalized.push(
      Object.freeze({
        coverage: section.coverage,
        editReason,
        items: Object.freeze(normalizedItems),
        section: section.section,
      }),
    );
  }
  return Object.freeze(normalized);
}

/** Validate and compare the browser's complete, source-free edit snapshot. */
export function compareCompanyBrainEdit(
  current: readonly CurrentCompanyBrainEditSection[],
  proposed: CompanyBrainEditSnapshot,
): CompanyBrainEditComparison | null {
  const sections = snapshotSections(current);
  if (sections === undefined || snapshotSections(proposed) !== sections)
    return null;

  const normalizedSnapshot = normalizeCompanyBrainEditSnapshot(proposed);
  if (normalizedSnapshot === null) return null;

  const currentItems = new Map(
    current.flatMap((section) =>
      section.items.map(
        (item) => [item.itemId.toLowerCase(), section.section] as const,
      ),
    ),
  );
  const changedSections: CompanyBrainSection[] = [];

  for (const [index, section] of normalizedSnapshot.entries()) {
    for (const item of section.items) {
      if (
        item.itemId !== null &&
        currentItems.get(item.itemId) !== section.section
      ) {
        return null;
      }
    }

    const changed = !sameSection(current[index]!, section);
    if (
      (changed && (section.editReason === null || section.editReason === "")) ||
      (!changed && section.editReason !== null)
    ) {
      return null;
    }
    if (changed) changedSections.push(section.section);
  }

  return Object.freeze({
    changedSections: Object.freeze(changedSections),
    normalizedSnapshot,
  });
}
