import { isValidOptionalRoleCompanyPrimaryDomain } from "./role-intake.ts";

const maximumForwardingDestinationLength = 2_048;

/** Keep a bare domain concise while preserving an explicit website or page URL. */
export function normalizeSendingForwardingDomain(
  value: unknown,
): string | null {
  if (
    typeof value !== "string" ||
    value.length > maximumForwardingDestinationLength
  )
    return null;
  if (/[\\\u0000-\u001f\u007f]/u.test(value)) return null;
  const candidate = value.trim();
  if (candidate === "" || /\s/u.test(candidate) || candidate.startsWith("//"))
    return null;
  const explicitUrl = /^[a-z][a-z0-9+.-]*:\/\//iu.test(candidate);
  if (explicitUrl && !/^https?:\/\/[^/?#]/iu.test(candidate)) return null;
  const authority =
    (explicitUrl
      ? candidate.slice(candidate.indexOf("://") + 3)
      : candidate
    ).split(/[/?#]/u)[0] ?? "";
  if (authority.includes("@")) return null;
  if (
    !explicitUrl &&
    authority.includes(":") &&
    !/^[^:@]+:\d+$/u.test(authority)
  )
    return null;

  let parsed: URL;
  try {
    parsed = new URL(explicitUrl ? candidate : `https://${candidate}`);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !/^[a-z0-9.-]+$/u.test(parsed.hostname) ||
    parsed.hostname === "localhost" ||
    parsed.hostname.endsWith(".localhost") ||
    !isValidOptionalRoleCompanyPrimaryDomain(parsed.hostname)
  )
    return null;

  const normalized =
    !explicitUrl && !/[/?#:]/u.test(candidate) ? parsed.hostname : parsed.href;
  return normalized.length <= maximumForwardingDestinationLength
    ? normalized
    : null;
}

/** A path, port or URL scheme cannot turn the purchased domain into a destination. */
export function isSendingForwardingDomainSelfReference(
  value: unknown,
  sendingDomain: string,
): boolean {
  const normalized = normalizeSendingForwardingDomain(value);
  if (normalized === null) return false;
  const hostname = new URL(
    normalized.includes("://") ? normalized : `https://${normalized}`,
  ).hostname;
  return hostname === sendingDomain.trim().toLowerCase();
}
