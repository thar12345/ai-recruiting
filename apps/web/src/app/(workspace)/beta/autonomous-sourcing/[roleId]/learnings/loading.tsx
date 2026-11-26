import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

export default function AutonomousSourcingLearningsLoading() {
  const t = useTranslations("Product.AutonomousSourcing.role");

  return (
    <div
      className="flex flex-col gap-3"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{t("loading")}</span>
      <div className="flex flex-col gap-3" aria-hidden="true">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
