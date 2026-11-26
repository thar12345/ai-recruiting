import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

/** What both Market signals routes show while their read is in flight. */
export function MarketSignalsSkeleton() {
  const t = useTranslations("Product.MarketSignals");

  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex min-h-svh flex-col"
      role="status"
    >
      <span className="sr-only">{t("loading")}</span>
      <div
        aria-hidden="true"
        className="flex min-h-14 items-center border-b bg-card px-4 sm:px-6"
      >
        <Skeleton className="h-6 w-48" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-3 p-4 sm:p-6">
        <Skeleton className="h-5 w-full max-w-xl" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
