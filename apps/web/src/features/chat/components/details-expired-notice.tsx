import { ClockIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** A result whose details were redacted: it says so and shows none of them. */
export function DetailsExpiredNotice() {
  const t = useTranslations("Product.Chat.notices.expired");
  return (
    <Alert role="status">
      <ClockIcon aria-hidden="true" />
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription>{t("description")}</AlertDescription>
    </Alert>
  );
}
