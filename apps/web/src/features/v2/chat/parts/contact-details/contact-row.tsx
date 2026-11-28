import { useTranslations } from "next-intl";

import { ContactStatusTag } from "./contact-status-tag";
import type { ContactChannel, ContactDetailsStatus } from "./schema";

export type ContactRowView = Readonly<{
  channel: ContactChannel;
  status: ContactDetailsStatus;
  /** Never set for a person on the do-not-contact list. */
  value: string | null;
  hidden: boolean;
  checkedAt: number | null;
}>;

/**
 * One channel: name, value, status word and the day it was checked. On a phone
 * the name and status share the first line and the value takes the second;
 * from `sm` up the four sit in one row.
 */
export function ContactRow({ row }: Readonly<{ row: ContactRowView }>) {
  const t = useTranslations("V2.Chat.parts.contactDetails");
  const muted = row.hidden || row.value === null;
  const value = row.hidden
    ? t("value.hidden")
    : (row.value ??
      (row.status === "pending"
        ? t("value.notLookedUp")
        : t("value.noResult")));

  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)_auto_4.5rem]">
      <span className="col-start-1 row-start-1 type-v2-small font-semibold text-v2-foreground sm:col-start-auto sm:row-start-auto">
        {t(`channel.${row.channel}`)}
      </span>
      <span
        data-muted={muted ? "" : undefined}
        className="col-span-2 row-start-2 min-w-0 type-v2-small [overflow-wrap:anywhere] text-v2-foreground data-[muted]:text-v2-muted-foreground sm:col-span-1 sm:col-start-auto sm:row-start-auto"
      >
        {value}
      </span>
      <span className="col-start-2 row-start-1 flex items-center gap-3 sm:contents">
        <ContactStatusTag status={row.status} />
        <span className="type-v2-small whitespace-nowrap text-v2-muted-foreground sm:text-end">
          {row.checkedAt === null ? (
            t("notYet")
          ) : (
            <>
              <span className="sr-only">{t("checkedPrefix")} </span>
              {t("checked", { date: new Date(row.checkedAt) })}
            </>
          )}
        </span>
      </span>
    </li>
  );
}
