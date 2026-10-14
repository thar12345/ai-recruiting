import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * What a Role tab shows between a click on a tab and that tab's first paint.
 * The Role header is the layout's and stays up, so only the tab's body is a
 * skeleton, in the shape of the workspace's own.
 */
export default function RoleTabLoading() {
  const t = useTranslations("AppState");

  return (
    <div
      className="bg-background p-4 md:p-6"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{t("loading")}</span>
      <div
        className="mx-auto grid w-full max-w-7xl gap-4 md:grid-cols-2"
        aria-hidden="true"
      >
        <Skeleton className="min-h-56 w-full motion-reduce:animate-none" />
        <Skeleton className="min-h-56 w-full motion-reduce:animate-none" />
        <Skeleton className="min-h-80 w-full motion-reduce:animate-none md:col-span-2" />
      </div>
    </div>
  );
}
