import type { CompanyIdentity } from "@provena/application";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/product/page-header";
import { PageState } from "@/components/page-state";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";

export type CompanyLivePageProps = Readonly<{
  brain: ReactNode;
  identity: CompanyIdentity;
  operations: ReactNode;
  roles: ReactNode;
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

export function CompanyLivePage({
  brain,
  identity,
  operations,
  roles,
}: CompanyLivePageProps) {
  const t = useTranslations("Product.Company");
  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar>
              <AvatarFallback>{companyInitials(identity.name)}</AvatarFallback>
            </Avatar>
            <span>{identity.name}</span>
            <Badge variant="success">{t(`status.${identity.status}`)}</Badge>
          </span>
        }
      />
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {brain}
          {roles}
        </div>
        <div className="flex min-w-0 flex-col gap-4">{operations}</div>
      </div>
    </div>
  );
}

export function CompanyIdentityUnavailablePage() {
  const t = useTranslations("Product.Company.identityUnavailable");
  return (
    <PageState
      announceError
      title={t("title")}
      description={t("description")}
    />
  );
}
