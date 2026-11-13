import { useTranslations } from "next-intl";

import { Skeleton } from "@/components/ui/skeleton";
import type { ToolResultShape } from "@/features/chat/tool-result-view-model";

function Row() {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <Skeleton className="size-8 shrink-0 rounded-full" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
      </div>
    </div>
  );
}

/** A result still being read, in the shape it will take. */
export function ToolResultSkeleton({
  shape,
}: Readonly<{ shape: ToolResultShape }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <div aria-busy="true" role="status">
      <span className="sr-only">{t("loading")}</span>
      {shape === "line" ? <Skeleton className="h-4 w-40" /> : null}
      {shape === "card" ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
          <Row />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : null}
      {shape === "list" ? (
        <div className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-3">
          <Row />
          <Row />
          <Row />
        </div>
      ) : null}
    </div>
  );
}
