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
  loadAmbiguousMeetingBookingsData,
  loadBookingConnectionsData,
} from "../booking-sync-data";
import { CompanyBookingSyncCard } from "./company-booking-sync-card";

/**
 * The Company page's booking sync card, on its own Suspense boundary. Every
 * failure is a state, so a failed read never takes the page with it.
 */
export async function CompanyBookingSyncSlot({
  companyId,
}: Readonly<{ companyId: string }>) {
  const [state, ambiguous] = await Promise.all([
    loadBookingConnectionsData(companyId),
    loadAmbiguousMeetingBookingsData(companyId),
  ]);
  if (state.status === "ready")
    return (
      <CompanyBookingSyncCard
        view={state.view}
        ambiguous={ambiguous.status === "ready" ? ambiguous.bookings : []}
      />
    );
  return (
    <CompanyBookingSyncUnavailable
      notConfigured={state.status === "not_configured"}
    />
  );
}

export function BookingSyncCardFrame({
  children,
  label,
}: Readonly<{ children: React.ReactNode; label?: string }>) {
  const t = useTranslations("Product.Company.bookingSync");
  return (
    <Card aria-label={label} data-booking-sync-card="">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

function CompanyBookingSyncUnavailable({
  notConfigured,
}: Readonly<{ notConfigured: boolean }>) {
  const t = useTranslations("Product.Company.bookingSync");
  return (
    <BookingSyncCardFrame>
      {notConfigured ? (
        <p
          className="text-sm text-muted-foreground"
          data-booking-sync-card-state="not_configured"
        >
          {t("notConfigured")}
        </p>
      ) : (
        <Alert variant="destructive" data-booking-sync-card-state="unavailable">
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      )}
    </BookingSyncCardFrame>
  );
}

export function CompanyBookingSyncSkeleton() {
  const t = useTranslations("Product.Company.bookingSync");
  return (
    <BookingSyncCardFrame label={t("loading")}>
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-full" />
    </BookingSyncCardFrame>
  );
}
