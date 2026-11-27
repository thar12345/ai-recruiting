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
import { loadCompanyClientStageData } from "@/features/companies/company-client-stage-data";
import { CompanyClientStageCard } from "@/features/companies/components/company-client-stage-card";

/**
 * The Company page's size and funding card, on its own Suspense boundary. The loader answers
 * every failure as a state rather than throwing, so a failed read renders the unavailable card
 * and never takes the page with it.
 */
export async function CompanyClientStageSlot({
  companyId,
  name,
  slug,
}: Readonly<{ companyId: string; name: string; slug: string }>) {
  const state = await loadCompanyClientStageData({ companyId, name, slug });
  if (state.status === "ready") {
    return <CompanyClientStageCard view={state.view} />;
  }
  return <CompanyClientStageUnavailable company={name} />;
}

function CardFrame({
  children,
  company,
  label,
}: Readonly<{ children: React.ReactNode; company: string; label?: string }>) {
  const t = useTranslations("Product.Company.clientStage");
  return (
    <Card aria-label={label}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description", { company })}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

export function CompanyClientStageUnavailable({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.clientStage");
  return (
    <CardFrame company={company}>
      <Alert variant="destructive" data-client-stage-card="unavailable">
        <AlertTitle>{t("unavailable.title")}</AlertTitle>
        <AlertDescription>{t("unavailable.description")}</AlertDescription>
      </Alert>
    </CardFrame>
  );
}

export function CompanyClientStageSkeleton({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.clientStage");
  return (
    <CardFrame company={company} label={t("loading")}>
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-16 w-full" />
    </CardFrame>
  );
}
