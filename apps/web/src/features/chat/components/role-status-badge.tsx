import { useTranslations } from "next-intl";

import type { RoleLifecycleStatus } from "@provena/domain";

import { Badge } from "@/components/ui/badge";

const variantByStatus = {
  active: "success",
  archived: "outline",
  draft: "secondary",
  paused: "warning",
} as const satisfies Record<RoleLifecycleStatus, string>;

/** A Role's lifecycle as a word, so the colour is never the only signal. */
export function RoleStatusBadge({
  status,
}: Readonly<{ status: RoleLifecycleStatus }>) {
  const t = useTranslations("Product.Chat.roleStatus");
  return (
    <Badge size="lg" variant={variantByStatus[status]}>
      {t(status)}
    </Badge>
  );
}
