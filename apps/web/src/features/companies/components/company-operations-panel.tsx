import type { CompanySendingDomainSnapshot } from "@provena/application";
import { useTranslations } from "next-intl";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CompanySendingRegister } from "@/features/companies/components/company-sending-register";
import { CompanySuppressionCard } from "@/features/companies/components/company-suppression-card";
import type { SuppressionEntry } from "@/features/companies/suppression-entries";

export type CompanyOperationsPanelProps = Readonly<{
  companyId: string;
  companyName: string;
  domains: readonly CompanySendingDomainSnapshot[];
  persist: (form: {
    displayName: string;
    email: string;
    linkedInUrl: string;
    reasonNote: string;
  }) => void;
  suppressions: readonly SuppressionEntry[];
}>;

export function CompanyOperationsPanel({
  companyId,
  companyName,
  domains,
  persist,
  suppressions,
}: CompanyOperationsPanelProps) {
  const t = useTranslations("Product.Company.infrastructure");
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("registerDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <CompanySendingRegister domains={domains} />
        </CardContent>
      </Card>
      <CompanySuppressionCard
        companyId={companyId}
        companyName={companyName}
        entries={suppressions}
        persist={persist}
      />
    </>
  );
}
