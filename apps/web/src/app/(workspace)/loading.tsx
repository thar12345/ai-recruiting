import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

export default function WorkspaceLoading() {
  const t = useTranslations("AppState");

  return (
    <div
      className="flex min-h-svh flex-col"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{t("loading")}</span>
      <div
        className="flex min-h-14 items-center border-b bg-card px-6"
        aria-hidden="true"
      >
        <Skeleton className="h-6 w-32" />
      </div>
      <div className="grid flex-1 gap-4 p-6 md:grid-cols-2" aria-hidden="true">
        <Skeleton className="min-h-56 w-full" />
        <Skeleton className="min-h-56 w-full" />
        <Skeleton className="min-h-80 w-full md:col-span-2" />
      </div>
    </div>
  );
}
