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
import { loadCompanyDataUsePolicyData } from "@/features/companies/company-data-use-policy-data";
import { CompanyDataUsePolicyCard } from "@/features/companies/components/company-data-use-policy-card";

/**
 * The Company page's training data use card, on its own Suspense boundary. The
 * loader answers every failure as a state rather than throwing, so a failed
 * read renders the unavailable card and never takes the page with it.
 */
export async function CompanyDataUsePolicySlot({
  companyId,
  name,
  slug,
}: Readonly<{ companyId: string; name: string; slug: string }>) {
  const state = await loadCompanyDataUsePolicyData({ companyId, name, slug });
  if (state.status === "ready") {
    return <CompanyDataUsePolicyCard view={state.view} />;
  }
  return <CompanyDataUsePolicyUnavailable company={name} />;
}

function CardFrame({
  children,
  company,
  label,
}: Readonly<{ children: React.ReactNode; company: string; label?: string }>) {
  const t = useTranslations("Product.Company.dataUse");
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

export function CompanyDataUsePolicyUnavailable({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.dataUse");
  return (
    <CardFrame company={company}>
      <Alert variant="destructive" data-data-use-policy-card="unavailable">
        <AlertTitle>{t("unavailable.title")}</AlertTitle>
        <AlertDescription>{t("unavailable.description")}</AlertDescription>
      </Alert>
    </CardFrame>
  );
}

export function CompanyDataUsePolicySkeleton({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.dataUse");
  return (
    <CardFrame company={company} label={t("loading")}>
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-16 w-full" />
    </CardFrame>
  );
}
