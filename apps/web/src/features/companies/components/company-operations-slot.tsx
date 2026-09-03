import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { loadCompanyOperationsData } from "@/features/companies/company-page-data";
import { CompanyOperationsIsland } from "@/features/companies/components/company-operations-island";

export async function CompanyOperationsSlot({
  companyId,
  slug,
}: Readonly<{ companyId: string; slug: string }>) {
  const state = await loadCompanyOperationsData(slug);
  if (
    state.status !== "ready" ||
    state.view.companyId !== companyId ||
    state.view.slug !== slug
  ) {
    return <CompanyOperationsUnavailable />;
  }
  return (
    <CompanyOperationsIsland
      companyId={state.view.companyId}
      companyName={state.view.name}
      companySlug={state.view.slug}
      domains={state.view.domains}
      suppressions={state.view.suppressions}
    />
  );
}

export function CompanyOperationsUnavailable() {
  const t = useTranslations("Product.Company.operations");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Alert variant="destructive">
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function CompanyOperationsSkeleton() {
  const t = useTranslations("Product.Company.operations");
  return (
    <Card aria-label={t("loading")}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-20 w-full" />
      </CardContent>
    </Card>
  );
}
