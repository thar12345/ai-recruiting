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

/**
 * Hosts that a provider reports as a company website but that name a link
 * shortener or a job board rather than the employer. Any subdomain of these
 * is a shortener too, because shorteners hand out branded subdomains.
 * `private.is_employer_identity_domain` mirrors this list in SQL, and
 * `scripts/database/employer-identity-domain-drift.test.ts` fails when they differ.
 */
export const linkShortenerDomains: readonly string[] = [
  "bit.ly",
  "buff.ly",
  "goo.gle",
  "gtnr.it",
  "linktr.ee",
  "lnkd.in",
  "ow.ly",
  "r-7.co",
  "rebrand.ly",
  "t.co",
  "tinyurl.com",
];

/**
 * Employer-neutral subdomains of an otherwise real employer host. Only the
 * exact host is refused: `linkedin.com` is a fair icon for LinkedIn itself.
 */
export const nonEmployerHosts: ReadonlySet<string> = new Set([
  "careers.linkedin.com",
]);

/**
 * Whether a canonical bare domain can stand for an employer's identity, for
 * example to draw its icon. A shortener or job-board host reads as unknown.
 * This is deliberately separate from `normalizeCompanyWebsiteDomain`: stored
 * profile snapshots refine against that function's output, so tightening it
 * would make a snapshot that already holds such a host fail to parse.
 */
export function isEmployerIdentityDomain(domain: string): boolean {
  const host = domain.toLowerCase();
  if (nonEmployerHosts.has(host)) return false;
  return !linkShortenerDomains.some(
    (shortener) => host === shortener || host.endsWith(`.${shortener}`),
  );
}
