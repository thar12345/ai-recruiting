import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

export default function ChatLoading() {
  const t = useTranslations("AppState");

  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{t("loading")}</span>
      <div className="flex flex-col gap-6" aria-hidden="true">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  );
}
