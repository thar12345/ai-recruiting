import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  briefItemMessageKey,
  useSourcingBriefSummary,
} from "@/features/chat/sourcing-brief-summary";
import type { SourcingBriefChangeModel } from "@/features/chat/tool-result-view-model";

/**
 * What a save changed in an answer the Member had already given: each item as
 * it stood and as it stands, in the words the brief card uses for an answer,
 * with the way a seniority answer moved said in words beside an arrow. Before
 * and After are labels, so the change never rests on colour.
 */
export function SourcingBriefChange({
  change,
}: Readonly<{ change: SourcingBriefChangeModel }>) {
  const t = useTranslations("Product.Chat.toolResult.briefChange");
  const tb = useTranslations("Product.Chat.sourcingBrief");
  const summarise = useSourcingBriefSummary();
  return (
    <section
      aria-labelledby="brief-change-heading"
      className="flex min-w-0 flex-col gap-1.5"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3
          className="type-label text-muted-foreground"
          id="brief-change-heading"
        >
          {t("heading")}
        </h3>
        <p className="type-caption text-muted-foreground">
          {t("versions", { from: change.fromVersion, to: change.toVersion })}
        </p>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
        {change.items.map((item) => {
          const answer = (side: "after" | "before") => {
            const brief = item[side];
            return (
              summarise(item.key, brief) ??
              (brief.items[item.key].status === "answered"
                ? t("notAnswered")
                : tb(`status.${brief.items[item.key].status}`))
            );
          };
          const Arrow =
            item.direction === "lower" ? ArrowDownIcon : ArrowUpIcon;
          return (
            <li
              className="flex min-w-0 flex-col gap-0.5 px-3 py-2"
              key={item.key}
            >
              <span className="type-body font-medium">
                {tb(`item.${briefItemMessageKey[item.key]}`)}
              </span>
              <p className="type-caption break-words">
                <span className="text-muted-foreground">{t("before")}: </span>
                {answer("before")}
              </p>
              <p className="type-caption break-words">
                <span className="text-muted-foreground">{t("after")}: </span>
                {answer("after")}
              </p>
              {item.direction === null ? null : (
                <p className="inline-flex items-center gap-1 type-caption text-muted-foreground">
                  <Arrow aria-hidden="true" className="size-3.5 shrink-0" />
                  {t(`direction.${item.direction}`)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
