const htmlWhitespace = /[\t\n\f\r ]+/gu;
const outerHtmlWhitespace = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/gu;
const campaignTag = /^(?:<\/?(?:p|ul|li)>|<br \/>|<a href="[^"<>]*">|<\/a>)$/u;

/**
 * Match the serializer's restricted HTML without changing stored evidence.
 * Provider conversion of literal non-breaking spaces is normalized only in
 * text nodes. Tags, link destinations, entities and explicit breaks stay exact.
 * Unknown markup and plain text require an exact match.
 */
function normalizedSendingHtml(value: string): string | null {
  if (value.length > 100_000) return null;
  const trimmed = value.replaceAll(outerHtmlWhitespace, "");
  if (
    (!trimmed.startsWith("<p>") && !trimmed.startsWith("<ul>")) ||
    (!trimmed.endsWith("</p>") && !trimmed.endsWith("</ul>"))
  )
    return null;
  const fragments = trimmed.split(/(<[^>]*>)/gu);
  const normalized: string[] = [];
  for (const fragment of fragments) {
    if (fragment.startsWith("<")) {
      if (!campaignTag.test(fragment)) return null;
      normalized.push(fragment);
    } else {
      if (/[<>]/u.test(fragment)) return null;
      normalized.push(
        fragment.replaceAll("\u00a0", " ").replaceAll(htmlWhitespace, " "),
      );
    }
  }
  return normalized.join("");
}

export function sendingBodiesMatch(expected: string, actual: string): boolean {
  if (expected === actual) return true;
  const normalized = normalizedSendingHtml(expected);
  return normalized !== null && normalized === normalizedSendingHtml(actual);
}
