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

import {
  loadCalcomAmbiguousBookingsData,
  loadCalcomConnectionsData,
} from "../calcom-data";
import { CompanyCalcomCard } from "./company-calcom-card";

/**
 * The Company page's booking sync card, on its own Suspense boundary. Every
 * failure is a state, so a failed read never takes the page with it.
 */
export async function CompanyCalcomSlot({
  companyId,
}: Readonly<{ companyId: string }>) {
  const [state, ambiguous] = await Promise.all([
    loadCalcomConnectionsData(companyId),
    loadCalcomAmbiguousBookingsData(companyId),
  ]);
  if (state.status === "ready")
    return (
      <CompanyCalcomCard
        view={state.view}
        ambiguous={ambiguous.status === "ready" ? ambiguous.bookings : []}
      />
    );
  return (
    <CompanyCalcomUnavailable
      notConfigured={state.status === "not_configured"}
    />
  );
}

export function CalcomCardFrame({
  children,
  label,
}: Readonly<{ children: React.ReactNode; label?: string }>) {
  const t = useTranslations("Product.Company.calcom");
  return (
    <Card aria-label={label} data-calcom-card="">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

function CompanyCalcomUnavailable({
  notConfigured,
}: Readonly<{ notConfigured: boolean }>) {
  const t = useTranslations("Product.Company.calcom");
  return (
    <CalcomCardFrame>
      {notConfigured ? (
        <p
          className="text-sm text-muted-foreground"
          data-calcom-card-state="not_configured"
        >
          {t("notConfigured")}
        </p>
      ) : (
        <Alert variant="destructive" data-calcom-card-state="unavailable">
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      )}
    </CalcomCardFrame>
  );
}

export function CompanyCalcomSkeleton() {
  const t = useTranslations("Product.Company.calcom");
  return (
    <CalcomCardFrame label={t("loading")}>
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-full" />
    </CalcomCardFrame>
  );
}
