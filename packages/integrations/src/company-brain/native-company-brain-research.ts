import {
  companyBrainResearchOutputSchema,
  companyBrainResearchSectionNames,
  type CompanyBrainResearchOutput,
} from "@provena/contracts";
import { normalizeCompanyBrainSourceUrl } from "@provena/domain";

type Citation = Readonly<{
  start: number;
  end: number;
  url: string;
  title: string | null;
}>;
type Bullet = Readonly<{ section: string; start: number; end: number }>;
type ParsedNativeResearch =
  | Readonly<{
      ok: true;
      output: CompanyBrainResearchOutput;
      consultedSources: readonly Readonly<{
        title: string | null;
        url: string;
      }>[];
    }>
  | Readonly<{
      ok: false;
      errorCode:
        "company_brain_output_invalid" | "company_brain_sources_invalid";
    }>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function invalid(sources = false): ParsedNativeResearch {
  return {
    ok: false,
    errorCode: sources
      ? "company_brain_sources_invalid"
      : "company_brain_output_invalid",
  };
}

// Observed native citation spans are Markdown source links; citation tokens are
// also supported. Never remove an arbitrary annotated span containing claim text.
function citationMarker(text: string): boolean {
  return /^(?:\(?\[[^\]\r\n]+\]\(https?:\/\/[^\s\r\n]+\)\)?|\uE200cite\uE202[^\uE201\r\n]+\uE201)$/u.test(
    text,
  );
}

/** Project native provider citations into the existing nine-section contract. */
export function parseNativeCompanyBrainResearch(
  response: unknown,
): ParsedNativeResearch {
  if (
    !record(response) ||
    response.status !== "completed" ||
    response.error != null ||
    response.incomplete_details != null ||
    !Array.isArray(response.output)
  )
    return invalid();
  if (
    !response.output.some((item) => {
      if (
        !record(item) ||
        item.type !== "web_search_call" ||
        item.status !== "completed" ||
        !record(item.action)
      )
        return false;
      if (item.action.type === "search") return true;
      return (
        (item.action.type === "open_page" ||
          item.action.type === "find_in_page") &&
        typeof item.action.url === "string" &&
        normalizeCompanyBrainSourceUrl(item.action.url) !== null
      );
    })
  )
    return invalid(true);
  let text = "";
  const citations: Citation[] = [];
  for (const item of response.output) {
    if (
      !record(item) ||
      typeof item.type !== "string" ||
      !["reasoning", "web_search_call", "message"].includes(item.type)
    )
      return invalid();
    if (item.type !== "message") continue;
    if (
      item.status !== "completed" ||
      item.role !== "assistant" ||
      !Array.isArray(item.content)
    )
      return invalid();
    for (const content of item.content) {
      if (
        !record(content) ||
        content.type !== "output_text" ||
        typeof content.text !== "string" ||
        !Array.isArray(content.annotations)
      )
        return invalid();
      const base = text.length;
      text += content.text + "\n";
      for (const annotation of content.annotations) {
        if (!record(annotation) || typeof annotation.type !== "string")
          return invalid(true);
        if (annotation.type !== "url_citation") continue;
        const normalizedUrl =
          typeof annotation.url === "string"
            ? normalizeCompanyBrainSourceUrl(annotation.url)
            : null;
        if (
          normalizedUrl === null ||
          typeof annotation.title !== "string" ||
          typeof annotation.start_index !== "number" ||
          typeof annotation.end_index !== "number" ||
          !Number.isSafeInteger(annotation.start_index) ||
          !Number.isSafeInteger(annotation.end_index) ||
          annotation.start_index < 0 ||
          annotation.end_index <= annotation.start_index ||
          annotation.end_index > content.text.length
        )
          return invalid(true);
        if (
          !citationMarker(
            content.text.slice(annotation.start_index, annotation.end_index),
          )
        )
          return invalid(true);
        const title = annotation.title
          .normalize("NFKC")
          .replace(/\s+/gu, " ")
          .trim();
        citations.push({
          start: base + annotation.start_index,
          end: base + annotation.end_index,
          url: normalizedUrl,
          title: title !== "" && [...title].length <= 300 ? title : null,
        });
      }
    }
  }
  const sections = new Map<
    string,
    { unknown: boolean; items: Array<{ text: string; source_urls: string[] }> }
  >();
  const bullets: Bullet[] = [];
  let section: string | null = null;
  const cursor: { active: Bullet | null } = { active: null };
  let offset = 0;
  const finish = () => {
    if (cursor.active !== null) bullets.push(cursor.active);
    cursor.active = null;
  };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/u, "");
    const end = offset + line.length;
    const heading = /^## ([a-z_]+)$/u.exec(line);
    if (heading !== null) {
      finish();
      const key = heading[1];
      if (
        key === undefined ||
        !companyBrainResearchSectionNames.some((name) => name === key) ||
        sections.has(key)
      )
        return invalid();
      section = key;
      sections.set(key, { unknown: false, items: [] });
    } else if (line.trim() === "") {
      finish();
    } else {
      const entry = section === null ? undefined : sections.get(section);
      if (entry === undefined || section === null || entry.unknown)
        return invalid();
      if (line === "Unknown") {
        finish();
        if (bullets.some((bullet) => bullet.section === section))
          return invalid();
        entry.unknown = true;
      } else if (line.startsWith("- ")) {
        finish();
        cursor.active = { section, start: offset + 2, end };
      } else if (cursor.active !== null && !/^\s*(?:#|[-*]\s)/u.test(line)) {
        cursor.active = { ...cursor.active, end };
      } else return invalid();
    }
    offset += rawLine.length + 1;
  }
  finish();
  if (sections.size !== companyBrainResearchSectionNames.length)
    return invalid();
  const used = new Set<Citation>();
  const sources = new Map<
    string,
    Readonly<{ title: string | null; url: string }>
  >();
  for (const bullet of bullets) {
    const bound = citations
      .filter(
        (citation) =>
          citation.start >= bullet.start && citation.end <= bullet.end,
      )
      .sort((a, b) => a.start - b.start || a.end - b.end);
    if (bound.length === 0) return invalid(true);
    let body = text.slice(bullet.start, bullet.end);
    const ranges: Citation[] = [];
    const urls = new Set<string>();
    for (const citation of bound) {
      used.add(citation);
      urls.add(citation.url);
      const existing = sources.get(citation.url);
      if (
        existing === undefined ||
        (existing.title === null && citation.title !== null)
      ) {
        sources.set(citation.url, { title: citation.title, url: citation.url });
      }
      const previous = ranges.at(-1);
      if (previous !== undefined && citation.start < previous.end) {
        if (citation.start !== previous.start || citation.end !== previous.end)
          return invalid(true);
      } else ranges.push(citation);
    }
    for (const citation of ranges.reverse())
      body =
        body.slice(0, citation.start - bullet.start) +
        body.slice(citation.end - bullet.start);
    body = body.replace(/\s+/gu, " ").trim();
    if (/https?:\/\/|www\./iu.test(body)) return invalid(true);
    sections
      .get(bullet.section)
      ?.items.push({ text: body, source_urls: [...urls] });
  }
  if (used.size !== citations.length) return invalid(true);
  const output = Object.fromEntries(
    [...sections].map(([key, value]) => [
      key,
      { coverage: value.unknown ? "unknown" : "supported", items: value.items },
    ]),
  );
  const parsed = companyBrainResearchOutputSchema.safeParse(output);
  if (!parsed.success) return invalid();
  return {
    ok: true,
    output: parsed.data,
    consultedSources: [...sources.values()],
  };
}
