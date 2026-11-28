import Link from "next/link";
import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { V2ChatPartActions } from "../actions";
import type { NeedsYouDigestItem } from "./schema";

/**
 * One thing waiting on the person. The link reads "Review" or "Open", and its
 * accessible name adds the row's title (it starts with the visible word) so the
 * three "Open" links differ. It uses `aria-label`, not an id from `useId`.
 */
export function NeedsYouDigestRow({
  actions,
  item,
}: Readonly<{ actions: V2ChatPartActions; item: NeedsYouDigestItem }>) {
  const t = useTranslations("V2.Chat.parts.needsYouDigest");

  return (
    <li
      data-kind={item.kind}
      className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[5rem_minmax(0,1fr)_auto]"
    >
      <V2Tag
        tone={item.urgent ? "warning" : "positive"}
        className="col-span-2 w-20 justify-center justify-self-start rounded-md sm:col-span-1"
      >
        {t(`kind.${item.kind}`)}
        {item.urgent ? <span className="sr-only"> {t("urgent")}</span> : null}
      </V2Tag>
      <div className="col-start-1 flex min-w-0 flex-col gap-0.5 sm:col-start-2">
        <p className="type-v2-body font-semibold break-words text-v2-foreground">
          {item.title}
        </p>
        <p className="type-v2-small break-words text-v2-muted-foreground">
          {item.reason}
        </p>
      </div>
      <Link
        href={actions.linkTo(item.target)}
        aria-label={
          item.kind === "review"
            ? t("linkLabel.review", { title: item.title })
            : t("linkLabel.open", { title: item.title })
        }
        className={v2PillVariants({
          variant: "secondary",
          size: "compact",
          className: "col-start-2 row-start-2 sm:col-start-3 sm:row-start-1",
        })}
      >
        {item.kind === "review" ? t("action.review") : t("action.open")}
      </Link>
    </li>
  );
}
