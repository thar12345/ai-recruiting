import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  const t = useTranslations("AppState");

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <div
        className="flex w-full max-w-md flex-col gap-4"
        role="status"
        aria-busy="true"
        aria-live="polite"
      >
        <span className="sr-only">{t("loading")}</span>
        <div className="flex flex-col gap-4" aria-hidden="true">
          <Skeleton className="h-5 w-28 rounded-full" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-9 w-48" />
            <Skeleton className="h-5 w-full" />
          </div>
        </div>
      </div>
    </main>
  );
}
