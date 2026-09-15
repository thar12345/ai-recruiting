import { isValidOptionalRoleCompanyPrimaryDomain } from "@provena/domain";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export type CompanyAvatarProps = Readonly<{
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

export function CompanyAvatar({ name, primaryDomain }: CompanyAvatarProps) {
  const logoUrl = companyLogoUrl(primaryDomain);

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
