import { BanIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

/** Marks a person who must not be contacted, by icon and by word. */
export function SuppressedLabel() {
  const t = useTranslations("Product.Chat.labels");
  return (
    <Badge size="lg" variant="destructive">
      <BanIcon aria-hidden="true" />
      {t("suppressed")}
    </Badge>
  );
}
