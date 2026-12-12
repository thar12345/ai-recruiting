import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useBriefUpdatedItems } from "@/features/chat/brief-updated-items-context";
import { SourcingBriefChange } from "@/features/chat/components/sourcing-brief-change";
import {
  briefItemMessageKey,
  briefSourceMessageKey,
  useSourcingBriefSummary,
} from "@/features/chat/sourcing-brief-summary";
import type { SourcingBriefModel } from "@/features/chat/tool-result-view-model";

const blockerMessageKey = {
  question_waiting: "questionWaiting",
  role_brain_changed_since_approval: "roleBrainChangedSinceApproval",
  role_brain_not_approved: "roleBrainNotApproved",
  role_brain_not_extracted: "roleBrainNotExtracted",
} as const satisfies Record<SourcingBriefModel["blockers"][number], string>;

const valueClass = {
  answered: "min-w-0 flex-1 type-reading break-words text-foreground",
  open: "min-w-0 flex-1 type-reading break-words text-muted-foreground",
  skipped: "min-w-0 flex-1 type-reading break-words text-muted-foreground",
} as const satisfies Record<
  SourcingBriefModel["brief"]["items"]["location"]["status"],
  string
>;

/** The Role Brain's answers stand out; every other source is a plain outline. */
const sourceVariant = {
  agent: "outline",
  company_brain: "outline",
  member: "outline",
  role_brain: "info",
} as const satisfies Record<
  NonNullable<SourcingBriefModel["brief"]["items"]["location"]["source"]>,
  "info" | "outline"
>;

/**
 * The focused Role's search brief: every item the brief asks about, what it
 * holds and where the answer came from, and whether there is enough to search.
 * No item is required. An item nobody has set says so in words, and a skipped
 * one says whether the Member has no preference or is not sure, so nothing
 * rests on colour alone.
 */
export function SourcingBriefCard({
  model,
}: Readonly<{ model: SourcingBriefModel }>) {
  const t = useTranslations("Product.Chat.sourcingBrief");
  const summarise = useSourcingBriefSummary();
  const updated = useBriefUpdatedItems();

  const headline = model.ready
    ? { text: t("ready"), variant: "info" as const }
    : model.gaps > 0
      ? {
          text: t("gaps", { count: model.gaps }),
          variant: "secondary" as const,
        }
      : { text: t("notReady"), variant: "warning" as const };
  const lines = model.ready
    ? [model.gaps > 0 ? t("openLine", { count: model.gaps }) : t("readyLine")]
    : model.blockers.map((blocker) =>
        t(`blocker.${blockerMessageKey[blocker]}`),
      );

  return (
    <Card className="@container min-w-0 gap-3 px-4 py-4" size="sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="type-reading font-semibold">{t("label")}</p>
        <Badge size="lg" variant={headline.variant}>
          {headline.text}
        </Badge>
        <p className="type-body text-muted-foreground">
          {model.versionNumber === 0
            ? t("unsaved")
            : t("version", { version: model.versionNumber })}
        </p>
      </div>
      {lines.map((line) => (
        <p className="type-body text-muted-foreground" key={line}>
          {line}
        </p>
      ))}
      <ul aria-label={t("itemsLabel")} className="flex flex-col gap-1">
        {model.items.map(({ key }) => {
          const item = model.brief.items[key];
          const value =
            item.status === "open"
              ? t("noValue")
              : item.status === "skipped"
                ? item.skipReason === "unknown"
                  ? t("notSure")
                  : t("noPreference")
                : (summarise(key, model.brief) ?? t("noValue"));
          return (
            <li
              className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5"
              key={key}
            >
              <span className="w-full shrink-0 type-reading text-muted-foreground @lg:w-40">
                {t(`item.${briefItemMessageKey[key]}`)}
              </span>
              <span className="sr-only">{t(`status.${item.status}`)}</span>
              <span className={valueClass[item.status]}>{value}</span>
              {updated.includes(key) ? (
                <Badge size="lg" variant="secondary">
                  {t("updated")}
                </Badge>
              ) : null}
              {item.source === null ? (
                <Badge className="italic" size="lg" variant="outline">
                  {t("notSet")}
                </Badge>
              ) : (
                <Badge size="lg" variant={sourceVariant[item.source]}>
                  {t(`source.${briefSourceMessageKey[item.source]}`)}
                </Badge>
              )}
            </li>
          );
        })}
      </ul>
      {model.change === null ? null : (
        <SourcingBriefChange change={model.change} />
      )}
    </Card>
  );
}
