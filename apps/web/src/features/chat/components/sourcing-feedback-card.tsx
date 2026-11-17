import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import { briefItemMessageKey } from "@/features/chat/sourcing-brief-summary";
import type {
  SourcingFeedbackCountsModel,
  SourcingFeedbackModel,
} from "@/features/chat/tool-result-view-model";

function Counts({ counts }: Readonly<{ counts: SourcingFeedbackCountsModel }>) {
  const t = useTranslations("Product.Chat.toolResult.feedback");
  return (
    <>
      <span className="type-body font-medium">
        {t("reasonCount", { count: counts.total })}
      </span>
      {counts.agentBatch === 0 ? null : (
        <span className="type-caption text-muted-foreground">
          {t("split", {
            agentBatch: counts.agentBatch,
            oneByOne: counts.oneByOne,
          })}
        </span>
      )}
    </>
  );
}

/**
 * Why the Member rejected people in a search, as counts, with the brief item
 * each standard reason points at and the way it leans, said in words. Decisions
 * confirmed in bulk are counted in full but named apart from one-by-one ones.
 * The Member's own wording is never drawn, and neither is anything about a
 * person.
 */
export function SourcingFeedbackCard({
  model,
}: Readonly<{ model: SourcingFeedbackModel }>) {
  const t = useTranslations("Product.Chat.toolResult.feedback");
  const tb = useTranslations("Product.Chat.sourcingBrief");
  const hasReasons =
    model.standardReasons.length > 0 ||
    model.brainReasons.length > 0 ||
    model.custom.total > 0;
  return (
    <Card className="min-w-0 px-3" size="sm">
      <p className="type-label text-muted-foreground">{t("label")}</p>
      <p className="type-body break-words">
        {t("summary", {
          approved: model.approved.total,
          rejected: model.rejected.total,
          runs: model.runCount,
        })}
      </p>
      {model.rejected.agentBatch === 0 ? null : (
        <p className="type-caption text-muted-foreground">
          {t("split", {
            agentBatch: model.rejected.agentBatch,
            oneByOne: model.rejected.oneByOne,
          })}
        </p>
      )}
      {hasReasons ? (
        <ul
          aria-label={t("reasonsLabel")}
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
        >
          {model.standardReasons.map((reason) => {
            const item = tb(`item.${briefItemMessageKey[reason.briefItem]}`);
            return (
              <li
                className="flex min-w-0 flex-col gap-0.5 px-3 py-2"
                key={reason.code}
              >
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="type-body font-medium">
                    {t(`standard.${reason.code}`)}
                  </span>
                  <Counts counts={reason.counts} />
                </div>
                <p className="type-caption text-muted-foreground">
                  {reason.direction === null
                    ? t("points", { item })
                    : t("pointsDirection", {
                        direction: t(`direction.${reason.direction}`),
                        item,
                      })}
                </p>
              </li>
            );
          })}
          {model.brainReasons.map((reason) => (
            <li
              className="flex min-w-0 flex-col gap-0.5 px-3 py-2"
              key={reason.itemId}
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="type-body font-medium break-words">
                  {t("brainReason", { text: reason.text })}
                </span>
                <Counts counts={reason.counts} />
              </div>
            </li>
          ))}
          {model.custom.total === 0 ? null : (
            <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="type-body font-medium">{t("custom")}</span>
                <Counts counts={model.custom} />
              </div>
              <p className="type-caption text-muted-foreground">
                {t("customNote")}
              </p>
            </li>
          )}
        </ul>
      ) : (
        <p className="type-caption text-muted-foreground">{t("none")}</p>
      )}
    </Card>
  );
}
