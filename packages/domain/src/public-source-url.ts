/**
 * Normalizing a public web address, shared by every capability that records
 * where a piece of AI-produced content came from: Company Brain's own
 * grounding (`company-brain.ts`, which keeps calling this under its existing
 * `normalizeCompanyBrainSourceUrl` name) and F12's (PRO-262) sourcing chat
 * `web_search` tool. The rule is deliberately provider-agnostic: `https:`
 * only, bounded length, no credentials, no fragment, no private or reserved
 * host, and never a LinkedIn profile page (personal data, not a source).
 */

function isPrivateIpv4(hostname: string): boolean {
  const octets = hostname.split(".").map((part) => Number(part));
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [first, second, third] = octets as [number, number, number, number];
  return (
    first === 0 ||
    first === 10 ||
    (first === 100 && second >= 64 && second <= 127) ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}

function unsafeHostLiteral(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    isPrivateIpv4(normalized) ||
    normalized === "[::1]" ||
    normalized === "[::]" ||
    normalized.startsWith("[fc") ||
    normalized.startsWith("[fd") ||
    normalized.startsWith("[fe8") ||
    normalized.startsWith("[fe9") ||
    normalized.startsWith("[fea") ||
    normalized.startsWith("[feb") ||
    normalized.startsWith("[ff") ||
    normalized.startsWith("[2001:db8:")
  );
}

/** `null` for anything that is not a safe, citable public web address:
 * longer than 2048 characters, carrying a control character or a fragment,
 * not `https:`, carrying credentials, resolving to a private/reserved host,
 * or a LinkedIn profile page (`/in/…`, personal data rather than a source). */
export function normalizePublicSourceUrl(value: string): string | null {
  if (
    value.length > 2_048 ||
    /[\u0000- \u007f]/u.test(value) ||
    value.includes("#")
  ) {
    return null;
  }
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== "https:" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      unsafeHostLiteral(parsed.hostname) ||
      (/(^|\.)linkedin\.com$/iu.test(parsed.hostname) &&
        parsed.pathname.toLowerCase().startsWith("/in/"))
    ) {
      return null;
    }
    parsed.hash = "";
    if (parsed.port === "443") parsed.port = "";
    const normalized = parsed.toString();
    return normalized.length <= 2_048 ? normalized : null;
  } catch {
    return null;
  }
}

const trackingParameters = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "fbclid",
  "msclkid",
  "trk",
] as const;

/** A normalized public address with the analytics query parameters removed, so a
 * citation that differs from a provider-reported page only by tracking resolves
 * to that page. Content parameters are kept. */
export function pageWithoutTracking(url: string): string {
  const page = new URL(url);
  for (const name of trackingParameters) {
    page.searchParams.delete(name);
  }
  return page.toString();
}
