import { isValidOptionalRoleCompanyPrimaryDomain } from "@provena/domain";

const faviconServiceUrl = "https://www.google.com/s2/favicons";
const faviconSizePx = "64";

/**
 * The image source for a company's icon, drawn by the browser from a favicon
 * service by domain. Nothing is fetched or stored server side. With `sz` set,
 * the service answers 404 for a domain it has no icon for, so the `<img>`
 * errors and the caller's initials stay. An empty or invalid domain has no
 * source.
 */
export function companyLogoUrl(domain: string | null): string | null {
  if (domain === null) return null;
  const normalized = domain.trim().toLowerCase();
  if (
    normalized === "" ||
    !isValidOptionalRoleCompanyPrimaryDomain(normalized)
  ) {
    return null;
  }
  const query = new URLSearchParams({ domain: normalized, sz: faviconSizePx });
  return `${faviconServiceUrl}?${query.toString()}`;
}
