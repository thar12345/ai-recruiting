import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { SourcingPackStatus } from "@/features/chat/tool-result-view-model";

const statusKey = {
  completed: "pack.status.completed",
  evaluating: "pack.status.evaluating",
  failed: "pack.status.failed",
  partially_completed: "pack.status.partiallyCompleted",
  queued: "pack.status.queued",
  running: "pack.status.running",
} as const satisfies Record<SourcingPackStatus, string>;

const statusVariant = {
  completed: "success",
  evaluating: "info",
  failed: "destructive",
  partially_completed: "warning",
  queued: "outline",
  running: "info",
} as const satisfies Record<SourcingPackStatus, string>;

/** Where a run is, as a word, so the colour is never the only signal. */
export function SourcingPackStatusBadge({
  status,
}: Readonly<{ status: SourcingPackStatus }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <Badge size="lg" variant={statusVariant[status]}>
      {t(statusKey[status])}
    </Badge>
  );
}
