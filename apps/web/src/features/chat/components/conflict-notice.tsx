import { TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { ConflictMessageKey } from "@/features/chat/tool-result-view-model";

/**
 * What a tool found had changed since the chat read it. The resource is named
 * by a type the build knows; its id and any other type are never drawn.
 */
export function ConflictNotice({
  messageKey,
}: Readonly<{ messageKey: ConflictMessageKey }>) {
  const t = useTranslations("Product.Chat");
  return (
    <Alert role="status" variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("notices.conflict.title")}</AlertTitle>
      <AlertDescription>{t(messageKey)}</AlertDescription>
    </Alert>
  );
}
