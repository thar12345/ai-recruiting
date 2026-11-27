import type { CompanyIdentity } from "@provena/application";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { PageState } from "@/components/page-state";
import { Badge } from "@/components/ui/badge";
import { CompanyPageHeader } from "@/features/companies/components/company-page-header";

export type CompanyLivePageProps = Readonly<{
  brain: ReactNode;
  clientStage: ReactNode;
  dataUse: ReactNode;
  identity: CompanyIdentity;
  operations: ReactNode;
  roles: ReactNode;
}>;

export function CompanyLivePage({
  brain,
  clientStage,
  dataUse,
  identity,
  operations,
  roles,
}: CompanyLivePageProps) {
  const t = useTranslations("Product.Company");
  return (
    <div className="flex min-h-svh flex-col">
      <CompanyPageHeader
        companyId={identity.companyId}
        companySlug={identity.slug}
        logoVersion={identity.logoVersion}
        name={identity.name}
        primaryDomain={identity.primaryDomain}
        title={
          <span className="flex items-center gap-3">
            <span>{identity.name}</span>
            <Badge variant="success">{t(`status.${identity.status}`)}</Badge>
          </span>
        }
      />
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {brain}
          {clientStage}
          {roles}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {dataUse}
          {operations}
        </div>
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
