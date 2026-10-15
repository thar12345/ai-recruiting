import { isValidOptionalRoleCompanyPrimaryDomain } from "@provena/domain";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export type CompanyAvatarProps = Readonly<{
  companyId: string;
  logoVersion: string | null;
  name: string;
  primaryDomain: string | null;
}>;

export function companyInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  return (
    words
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? "")
      .join("")
      .toLocaleUpperCase() || "?"
  );
}

export function companyLogoUrl(primaryDomain: string | null): string | null {
  if (primaryDomain === null) return null;
  const domain = primaryDomain.trim().toLowerCase();
  if (domain === "" || !isValidOptionalRoleCompanyPrimaryDomain(domain)) {
    return null;
  }
  return `https://${domain}/favicon.ico`;
}

/**
 * A Member-uploaded logo wins over the domain favicon. Its version is part of
 * the URL, so a replacement is fetched at once and an unchanged logo can be
 * cached.
 */
export function companyAvatarSrc(
  companyId: string,
  logoVersion: string | null,
  primaryDomain: string | null,
): string | null {
  if (logoVersion !== null) {
    return `/api/companies/${encodeURIComponent(companyId)}/logo?v=${encodeURIComponent(logoVersion)}`;
  }
  return companyLogoUrl(primaryDomain);
}

export function CompanyAvatar({
  companyId,
  logoVersion,
  name,
  primaryDomain,
}: CompanyAvatarProps) {
  const logoUrl = companyAvatarSrc(companyId, logoVersion, primaryDomain);

  return (
    <Avatar>
      {logoUrl === null ? null : (
        <AvatarImage
          alt=""
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={logoUrl}
        />
      )}
      <AvatarFallback>{companyInitials(name)}</AvatarFallback>
    </Avatar>
  );
}
