export const companyBrainSections = [
  "what_they_do",
  "stage_and_funding",
  "competitor",
  "talent_source",
  "selling_point",
] as const;

export type CompanyBrainSection = (typeof companyBrainSections)[number];
export type CompanyBrainCoverage = "supported" | "unknown";
export type CompanyBrainContentState =
  | "absent"
  | "completed"
  | "empty"
  | "legacy_unverified"
  | "partial"
  | "unavailable";
export type CompanyBrainResearchState =
  | "dead_lettered"
  | "failed"
  | "idle"
  | "not_started"
  | "pending"
  | "processing"
  | "retrying"
  | "stale"
  | "unavailable";
export type CompanyBrainItemOrigin =
  "human_authored" | "legacy_unverified" | "web_researched";
export type CompanyBrainSectionProvenance =
  "ai_researched" | "cpl_edited" | "legacy_unverified" | "mixed";

export type CompanyBrainResearchInput = Readonly<
  Record<
    | "competitors"
    | "selling_points"
    | "stage_and_funding"
    | "talent_sources"
    | "what_they_do",
    Readonly<{
      coverage: CompanyBrainCoverage;
      items: readonly Readonly<{
        source_urls: readonly string[];
        text: string;
      }>[];
    }>
  >
>;

export type ConsultedCompanyBrainSource = Readonly<{
  title?: string | null;
  url: string;
}>;

export type GroundedCompanyBrainSource = Readonly<{
  checksumInput: string;
  publisher: string;
  title: string;
  url: string;
}>;

export type GroundedCompanyBrainItem = Readonly<{
  ordinal: number;
  origin: CompanyBrainItemOrigin;
  section: CompanyBrainSection;
  sourceUrls: readonly string[];
  stableKey: string;
  text: string;
}>;

export type GroundedCompanyBrainDraft = Readonly<{
  canonicalContent: string;
  contentState: CompanyBrainContentState;
  coverage: Readonly<Record<CompanyBrainSection, CompanyBrainCoverage>>;
  items: readonly GroundedCompanyBrainItem[];
  sources: readonly GroundedCompanyBrainSource[];
}>;

export type GroundCompanyBrainResult =
  | Readonly<{ ok: true; value: GroundedCompanyBrainDraft }>
  | Readonly<{
      error: Readonly<{
        code: "company_brain_output_invalid" | "company_brain_sources_invalid";
        kind: "validation";
      }>;
      ok: false;
    }>;

const inputSections = [
  "what_they_do",
  "stage_and_funding",
  "competitors",
  "talent_sources",
  "selling_points",
] as const;

const storageSectionByInput = Object.freeze({
  competitors: "competitor",
  selling_points: "selling_point",
  stage_and_funding: "stage_and_funding",
  talent_sources: "talent_source",
  what_they_do: "what_they_do",
} as const satisfies Record<
  (typeof inputSections)[number],
  CompanyBrainSection
>);

function invalid(
  code: Exclude<GroundCompanyBrainResult, { ok: true }>["error"]["code"],
): GroundCompanyBrainResult {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const }),
    ok: false as const,
  });
}

function normalizedText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/**
 * F12 (PRO-262) extracted this URL-normalization rule into a neutrally
 * named domain module shared with the sourcing chat `web_search` tool;
 * this export keeps its original name and exact behaviour for every
 * existing caller and test.
 */
export { normalizePublicSourceUrl as normalizeCompanyBrainSourceUrl } from "./public-source-url.ts";
import { normalizePublicSourceUrl as normalizeCompanyBrainSourceUrl } from "./public-source-url.ts";

function containsObviousPersonalData(text: string): boolean {
  return (
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu.test(text) ||
    /(?:\+?\d[\d ().-]{7,}\d)/u.test(text) ||
    /https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\//iu.test(text)
  );
}

function stableHash(value: string): string {
  function fnv32(seed: number): string {
    let hash = seed;
    for (const character of value) {
      hash ^= character.codePointAt(0) ?? 0;
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }
  return `${fnv32(0x811c9dc5)}${fnv32(0x9e3779b9)}`;
}

function sourceTitle(
  value: string | null | undefined,
  hostname: string,
): string | null {
  const normalized =
    value === undefined || value === null ? "" : normalizedText(value);
  const title = normalized === "" ? hostname : normalized;
  return [...title].length <= 300 ? title : null;
}

export function deriveCompanyBrainContentState(
  coverage: Readonly<Record<CompanyBrainSection, CompanyBrainCoverage>>,
): Extract<CompanyBrainContentState, "completed" | "empty" | "partial"> {
  const supported = companyBrainSections.filter(
    (section) => coverage[section] === "supported",
  ).length;
  if (supported === 0) return "empty";
  if (supported === companyBrainSections.length) return "completed";
  return "partial";
}

/** Cross-check model citations against the exact completed provider source set. */
export function groundCompanyBrainResearch(
  output: CompanyBrainResearchInput,
  consultedSources: readonly ConsultedCompanyBrainSource[],
  requestedSections: readonly CompanyBrainSection[],
): GroundCompanyBrainResult {
  if (
    consultedSources.length < 1 ||
    consultedSources.length > 100 ||
    requestedSections.length < 1 ||
    new Set(requestedSections).size !== requestedSections.length ||
    requestedSections.some((section) => !companyBrainSections.includes(section))
  ) {
    return invalid("company_brain_sources_invalid");
  }

  const sources = new Map<string, GroundedCompanyBrainSource>();
  for (const source of consultedSources) {
    const url = normalizeCompanyBrainSourceUrl(source.url);
    if (url === null) {
      return invalid("company_brain_sources_invalid");
    }
    const hostname = new URL(url).hostname.toLowerCase();
    const title = sourceTitle(source.title, hostname);
    if (
      title === null ||
      containsObviousPersonalData(title) ||
      hostname.length > 253 ||
      !/^[a-z0-9.-]+$/u.test(hostname)
    ) {
      return invalid("company_brain_sources_invalid");
    }
    // Validate every observation before coalescing repeated canonical sources.
    if (sources.has(url)) continue;
    sources.set(
      url,
      Object.freeze({
        checksumInput: JSON.stringify({ publisher: hostname, title, url }),
        publisher: hostname,
        title,
        url,
      }),
    );
  }
  // The provider's search reports deep pages of a site while the model cites
  // that site's front page for site-wide facts. The front page of a consulted
  // site is the one citation admitted beyond the reported source set.
  const consultedSiteRoots = new Set(
    [...sources.keys()].map((url) => `${new URL(url).origin}/`),
  );

  const requested = new Set(requestedSections);
  const coverage = {} as Record<CompanyBrainSection, CompanyBrainCoverage>;
  const items: GroundedCompanyBrainItem[] = [];
  for (const inputSection of inputSections) {
    const storageSection = storageSectionByInput[inputSection];
    const section = output[inputSection];
    if (
      !requested.has(storageSection) &&
      (section.coverage !== "unknown" || section.items.length !== 0)
    ) {
      return invalid("company_brain_output_invalid");
    }
    coverage[storageSection] = section.coverage;
    const seenText = new Set<string>();
    for (const [ordinal, item] of section.items.entries()) {
      const text = normalizedText(item.text);
      const normalizedKey = text.toLocaleLowerCase();
      if (
        text === "" ||
        [...text].length > 1_500 ||
        seenText.has(normalizedKey) ||
        containsObviousPersonalData(text)
      ) {
        return invalid("company_brain_output_invalid");
      }
      seenText.add(normalizedKey);
      const sourceUrls = item.source_urls.map(normalizeCompanyBrainSourceUrl);
      if (
        sourceUrls.some((url) => url === null) ||
        new Set(sourceUrls).size !== sourceUrls.length
      ) {
        return invalid("company_brain_sources_invalid");
      }
      for (const url of sourceUrls as readonly string[]) {
        if (sources.has(url)) continue;
        if (!consultedSiteRoots.has(url) || sources.size >= 100) {
          return invalid("company_brain_sources_invalid");
        }
        const hostname = new URL(url).hostname.toLowerCase();
        sources.set(
          url,
          Object.freeze({
            checksumInput: JSON.stringify({
              publisher: hostname,
              title: hostname,
              url,
            }),
            publisher: hostname,
            title: hostname,
            url,
          }),
        );
      }
      items.push(
        Object.freeze({
          ordinal,
          origin: "web_researched" as const,
          section: storageSection,
          sourceUrls: Object.freeze(sourceUrls as string[]),
          stableKey: `${storageSection}:${stableHash(normalizedKey)}`,
          text,
        }),
      );
    }
  }

  const contentState = deriveCompanyBrainContentState(coverage);
  const canonicalContent = JSON.stringify({
    coverage: companyBrainSections.map((section) => ({
      coverage: coverage[section],
      humanEditReason: null,
      provenance: "ai_researched",
      section,
    })),
    items: items.map((item) => ({
      origin: item.origin,
      section: item.section,
      sourceUrls: item.sourceUrls,
      stableKey: item.stableKey,
      text: item.text,
    })),
  });
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      canonicalContent,
      contentState,
      coverage: Object.freeze(coverage),
      items: Object.freeze(items),
      sources: Object.freeze([...sources.values()]),
    }),
  });
}
