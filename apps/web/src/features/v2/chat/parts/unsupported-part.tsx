import { useTranslations } from "next-intl";

import { V2ChatCard, V2ChatCardHeading } from "./chat-card";

/**
 * What a slot shows when its payload is unknown, invalid or its renderer
 * threw. It carries no payload text, so nothing sensitive or malformed leaks.
 */
export function V2ChatUnsupportedPart() {
  const t = useTranslations("V2.Chat.message.unsupported");

  return (
    <V2ChatCard className="bg-v2-subtle" data-part-state="unsupported">
      <V2ChatCardHeading>{t("title")}</V2ChatCardHeading>
      <p className="type-v2-small text-v2-muted-foreground">
        {t("description")}
      </p>
    </V2ChatCard>
  );
}
