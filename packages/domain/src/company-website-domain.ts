import { isValidOptionalRoleCompanyPrimaryDomain } from "./role-intake.ts";

const maximumCompanyWebsiteLength = 2_048;

/**
 * Reduce a provider-reported company website (`http://www.ramp.com`,
 * `ramp.com/careers`) to the bare hostname the browser can draw a favicon
 * from. The hostname must pass the same rule as a Company's primary domain, so
 * IP literals, single-label hosts and `localhost` names read as unknown. Only a
 * domain is kept; the logo itself is never fetched or stored server side.
 */
export function normalizeCompanyWebsiteDomain(value: unknown): string | null {
  if (typeof value !== "string" || value.length > maximumCompanyWebsiteLength) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "") return null;

  let hostname: string;
  try {
    const parsed = new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`,
    );
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return null;
    }
    hostname = parsed.hostname;
  } catch {
    return null;
  }

  const domain = hostname.replace(/\.$/u, "").replace(/^www\./u, "");
  // A second `www.` label would be stripped again on re-normalization, so it is
  // refused here to keep the rule idempotent.
  if (
    domain === "" ||
    domain.startsWith("www.") ||
    domain === "localhost" ||
    domain.endsWith(".localhost") ||
    !isValidOptionalRoleCompanyPrimaryDomain(domain)
  ) {
    return null;
  }
  return domain;
}
