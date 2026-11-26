import "server-only";

import { normalizeCompanyBrainSourceUrl } from "@provena/domain";
import type { Response } from "openai/resources/responses/responses";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function consultedSources(
  response: Response,
  includeDeepResearchSources: boolean,
): readonly Readonly<{ title: null; url: string }>[] | null {
  if (!Array.isArray(response.output)) return null;
  if (
    response.output.some(
      (item) =>
        !isRecord(item) ||
        (item.type !== "message" &&
          item.type !== "reasoning" &&
          item.type !== "web_search_call"),
    )
  ) {
    return null;
  }
  const calls: Record<string, unknown>[] = [];
  for (const item of response.output) {
    if (isRecord(item) && item.type === "web_search_call") calls.push(item);
  }
  if (
    calls.length < 1 ||
    (!includeDeepResearchSources &&
      (calls.length > 4 ||
        calls.some(
          (call) => call.status !== "completed" || !isRecord(call.action),
        )))
  ) {
    return null;
  }

  const sources: Array<Readonly<{ title: null; url: string }>> = [];
  let completedSearch = false;
  for (const call of calls) {
    // A completed response can retain an unfinished exploratory tool record.
    // Only completed provider actions contribute citation authority.
    if (call.status !== "completed") continue;
    const action = call.action;
    if (!isRecord(action)) return null;
    if (action.type === "search") {
      if (
        !Array.isArray(action.sources) ||
        (!includeDeepResearchSources && action.sources.length < 1)
      ) {
        return null;
      }
      completedSearch = true;
      for (const source of action.sources) {
        if (!isRecord(source) || typeof source.url !== "string") return null;
        sources.push(Object.freeze({ title: null, url: source.url }));
      }
    } else if (action.type === "open_page") {
      if (
        action.url !== undefined &&
        action.url !== null &&
        typeof action.url !== "string"
      ) {
        return null;
      }
      if (includeDeepResearchSources && typeof action.url === "string") {
        sources.push(Object.freeze({ title: null, url: action.url }));
      }
    } else if (action.type === "find_in_page") {
      if (typeof action.url !== "string") return null;
      if (includeDeepResearchSources) {
        sources.push(Object.freeze({ title: null, url: action.url }));
      }
    } else {
      return null;
    }
  }
  // Native annotations are provider metadata; JSON source_urls never extend this set.
  if (includeDeepResearchSources && completedSearch) {
    for (const item of response.output) {
      if (
        !isRecord(item) ||
        item.type !== "message" ||
        item.status !== "completed"
      )
        continue;
      if (!Array.isArray(item.content)) return null;
      for (const content of item.content) {
        if (!isRecord(content) || content.type !== "output_text") continue;
        if (content.annotations === undefined) continue;
        if (
          !Array.isArray(content.annotations) ||
          typeof content.text !== "string"
        )
          return null;
        for (const annotation of content.annotations) {
          if (!isRecord(annotation) || typeof annotation.type !== "string")
            return null;
          if (annotation.type !== "url_citation") continue;
          if (
            typeof annotation.url !== "string" ||
            normalizeCompanyBrainSourceUrl(annotation.url) === null ||
            typeof annotation.title !== "string" ||
            typeof annotation.start_index !== "number" ||
            typeof annotation.end_index !== "number" ||
            !Number.isSafeInteger(annotation.start_index) ||
            !Number.isSafeInteger(annotation.end_index) ||
            annotation.start_index < 0 ||
            annotation.end_index < annotation.start_index ||
            annotation.end_index > content.text.length
          )
            return null;
          sources.push(Object.freeze({ title: null, url: annotation.url }));
        }
      }
    }
  }
  return sources.length < 1 && !(includeDeepResearchSources && completedSearch)
    ? null
    : Object.freeze(sources);
}

/**
 * `tool_choice: "required"` asks for a search but does not prove one finished, so the proof is a
 * completed `web_search_call` whose action is a search.
 */
export function hasCompletedSearch(response: Response): boolean {
  return (
    Array.isArray(response.output) &&
    response.output.some(
      (item) =>
        isRecord(item) &&
        item.type === "web_search_call" &&
        item.status === "completed" &&
        isRecord(item.action) &&
        item.action.type === "search",
    )
  );
}

/**
 * The addresses the search itself returned, and nothing the model went on to read. It is the union
 * of the `sources` of every completed `search` action, so an event can cite only a page the
 * provider listed. The addresses of `open_page` and `find_in_page` actions and of calls that did
 * not complete are ignored, and a search that returned nothing adds nothing.
 *
 * Null when the response cannot be read as a search response: an output item this code does not
 * know, more than `maxCalls` searches, a completed call without a known action, a source without
 * an address, or no completed search at all. An unreadable response is never read as an empty one.
 */
export function searchReturnedSourceUrls(
  response: Response,
  maxCalls: number,
): readonly string[] | null {
  if (!Array.isArray(response.output)) return null;
  if (
    response.output.some(
      (item) =>
        !isRecord(item) ||
        (item.type !== "message" &&
          item.type !== "reasoning" &&
          item.type !== "web_search_call"),
    )
  ) {
    return null;
  }
  const calls: Record<string, unknown>[] = [];
  for (const item of response.output) {
    if (isRecord(item) && item.type === "web_search_call") calls.push(item);
  }
  if (calls.length > maxCalls) return null;

  const urls = new Set<string>();
  let completedSearch = false;
  for (const call of calls) {
    if (call.status !== "completed") continue;
    const action = call.action;
    if (!isRecord(action)) return null;
    if (action.type === "search") {
      if (!Array.isArray(action.sources)) return null;
      completedSearch = true;
      for (const source of action.sources) {
        if (!isRecord(source) || typeof source.url !== "string") return null;
        urls.add(source.url);
      }
    } else if (action.type === "open_page") {
      if (
        action.url !== undefined &&
        action.url !== null &&
        typeof action.url !== "string"
      ) {
        return null;
      }
    } else if (action.type === "find_in_page") {
      if (typeof action.url !== "string") return null;
    } else {
      return null;
    }
  }
  return completedSearch ? Object.freeze([...urls]) : null;
}
