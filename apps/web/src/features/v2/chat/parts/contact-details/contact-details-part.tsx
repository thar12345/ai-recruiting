import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { ContactDetailsData } from "./schema";

function statusTone(status: ContactDetailsData["rows"][number]["status"]) {
  return status === "verified" ? "positive" : "outline";
}

export function ContactDetailsPart({
  data,
}: V2ChatPartProps<ContactDetailsData>) {
  const t = useTranslations("V2.Chat.parts.contactDetails");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <V2ChatCardHeading>{data.name}</V2ChatCardHeading>
        {data.doNotContact ? (
          <V2Tag tone="warning">{t("doNotContact")}</V2Tag>
        ) : null}
      </div>
      {data.doNotContact ? (
        <p className="type-v2-body text-v2-muted-foreground">
          {t("suppressed")}
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 type-v2-small">
          {data.rows.map((row) => (
            <div key={row.channel} className="contents">
              <dt className="text-v2-muted-foreground">
                {t(`channel.${row.channel}`)}
              </dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="break-all">{row.value ?? t("none")}</span>
                <V2Tag tone={statusTone(row.status)}>
                  {t(`status.${row.status}`)}
                </V2Tag>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </V2ChatCard>
  );
}
