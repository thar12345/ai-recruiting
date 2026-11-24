import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

export default function AutonomousSourcingLoading() {
  const t = useTranslations("Product.AutonomousSourcing");

  return (
    <div
      className="flex min-h-svh flex-col"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{t("loading")}</span>
      <div
        className="flex min-h-14 items-center border-b bg-card px-4 sm:px-6"
        aria-hidden="true"
      >
        <Skeleton className="h-6 w-48" />
      </div>
      <div className="flex flex-col gap-3 p-4 sm:p-6" aria-hidden="true">
        <Skeleton className="h-5 w-full max-w-xl" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </div>
  );
}
