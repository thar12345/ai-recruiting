import { CircleAlertIcon, CloudOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { RefusalMessageKey } from "@/features/chat/tool-result-view-model";

/**
 * A tool that refused, or could not run. The words come from the refusal code
 * alone: the command's own reason is a token for logs and is never drawn.
 */
export function ToolErrorNotice(
  props: Readonly<
    | { messageKey: RefusalMessageKey; state: "refused" }
    | { retryable: boolean; state: "unavailable" }
  >,
) {
  const t = useTranslations("Product.Chat");

  if (props.state === "refused") {
    return (
      <Alert role="status" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("notices.refused.title")}</AlertTitle>
        <AlertDescription>{t(props.messageKey)}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert role="status" variant="warning">
      <CloudOffIcon aria-hidden="true" />
      <AlertTitle>{t("notices.unavailable.title")}</AlertTitle>
      <AlertDescription>
        {props.retryable
          ? t("notices.unavailable.retryable")
          : t("notices.unavailable.notRetryable")}
      </AlertDescription>
    </Alert>
  );
}
