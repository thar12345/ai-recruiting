import {
  linkedInImportMaximumUrls,
  parseLinkedInImportUrls,
} from "@provena/domain";

/**
 * What the composer's draft asks for. A draft is an import only when every
 * token in it is a LinkedIn profile URL: a URL beside any other word is a
 * question for the agent, and is never read as a request to fetch a profile.
 */
export type ComposerImportIntent =
  | Readonly<{ kind: "none" }>
  /** Every token is a profile URL, and there are `count` distinct profiles. */
  | Readonly<{ count: number; kind: "import" }>
  /** Every token is a profile URL, but more than an import takes. `line` is
   * the first line past the limit. */
  | Readonly<{ kind: "over_limit"; line: number; max: number }>;

const none: ComposerImportIntent = Object.freeze({ kind: "none" });

export function composerImportIntent(draft: string): ComposerImportIntent {
  const parsed = parseLinkedInImportUrls(draft);
  if (parsed.accepted.length === 0) return none;
  const overLimit = parsed.rejected.find(
    (entry) => entry.reason === "over_limit",
  );
  if (parsed.rejected.some((entry) => entry.reason === "invalid_url")) {
    return none;
  }
  if (overLimit !== undefined) {
    return Object.freeze({
      kind: "over_limit" as const,
      line: overLimit.line,
      max: linkedInImportMaximumUrls,
    });
  }
  return Object.freeze({
    count: parsed.accepted.length,
    kind: "import" as const,
  });
}
