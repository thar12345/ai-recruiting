import { isValidOptionalRoleCompanyPrimaryDomain } from "./role-intake.ts";

/** The provider accepts a hostname, so pasted URLs may contain only its root. */
export function normalizeSendingForwardingDomain(
  value: unknown,
): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  const candidate = value.trim().toLowerCase();
  if (candidate === "" || /[\s\\\u0000-\u001f\u007f]/u.test(candidate))
    return null;
  let domain = candidate;
  if (candidate.includes("://")) {
    if (!/^https?:\/\/[^/:?#@]+\/?$/u.test(candidate)) return null;
    try {
      domain = new URL(candidate).hostname;
    } catch {
      return null;
    }
  }
  if (
    !/^[a-z0-9.-]+$/u.test(domain) ||
    domain === "localhost" ||
    domain.endsWith(".localhost") ||
    !isValidOptionalRoleCompanyPrimaryDomain(domain)
  )
    return null;
  return domain;
}
