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
import { loadCompanySlackChannelData } from "@/features/companies/company-slack-channel-data";
import { CompanySlackChannelCard } from "@/features/companies/components/company-slack-channel-card";

/**
 * The Company page's Slack channel card, on its own Suspense boundary. The
 * loader answers every failure as a state rather than throwing, so a failed
 * read renders the unavailable card and never takes the page with it.
 */
export async function CompanySlackChannelSlot({
  companyId,
  name,
  slug,
}: Readonly<{ companyId: string; name: string; slug: string }>) {
  const state = await loadCompanySlackChannelData({ companyId, name, slug });
  switch (state.status) {
    case "ready":
      return <CompanySlackChannelCard view={state.view} />;
    case "not_configured":
      return <CompanySlackChannelNotConfigured company={name} />;
    default:
      return <CompanySlackChannelUnavailable company={name} />;
  }
}

function CardFrame({
  children,
  company,
  label,
}: Readonly<{ children: React.ReactNode; company: string; label?: string }>) {
  const t = useTranslations("Product.Company.slack");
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

/** OS9: the gate is off, so nothing was read and nothing is offered. */
export function CompanySlackChannelNotConfigured({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.slack");
  return (
    <CardFrame company={company}>
      <p
        className="text-sm text-muted-foreground"
        data-slack-channel-card="not_configured"
      >
        {t("notConfigured")}
      </p>
    </CardFrame>
  );
}

export function CompanySlackChannelUnavailable({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.slack");
  return (
    <CardFrame company={company}>
      <Alert variant="destructive" data-slack-channel-card="unavailable">
        <AlertTitle>{t("unavailable.title")}</AlertTitle>
        <AlertDescription>{t("unavailable.description")}</AlertDescription>
      </Alert>
    </CardFrame>
  );
}

export function CompanySlackChannelSkeleton({
  company,
}: Readonly<{ company: string }>) {
  const t = useTranslations("Product.Company.slack");
  return (
    <CardFrame company={company} label={t("loading")}>
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-7 w-40" />
    </CardFrame>
  );
}
