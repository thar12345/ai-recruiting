import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { companyLogoUrl } from "@/lib/company-logo-url";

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

/**
 * A Member-uploaded logo wins over the favicon the browser loads by domain.
 * Its version is part of the URL, so a replacement changes the image source and
 * is drawn at once.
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
