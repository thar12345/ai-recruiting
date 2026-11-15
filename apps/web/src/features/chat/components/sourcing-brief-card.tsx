import {
  CheckIcon,
  CircleDashedIcon,
  SkipForwardIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { SourcingBriefChange } from "@/features/chat/components/sourcing-brief-change";
import {
  briefItemMessageKey,
  briefSourceMessageKey,
  useSourcingBriefSummary,
} from "@/features/chat/sourcing-brief-summary";
import type { SourcingBriefModel } from "@/features/chat/tool-result-view-model";

const statusIcon = {
  answered: CheckIcon,
  open: CircleDashedIcon,
  skipped: SkipForwardIcon,
} as const satisfies Record<string, LucideIcon>;

/**
 * The focused Role's search brief: each item, whether it is required, where it
 * stands and what it holds, and whether the brief is ready. Status and
 * requirement are words beside an icon, never colour alone.
 */
export function SourcingBriefCard({
  model,
}: Readonly<{ model: SourcingBriefModel }>) {
  const t = useTranslations("Product.Chat.sourcingBrief");
  const summarise = useSourcingBriefSummary();
  const openRequired = model.items.filter(
    (item) =>
      item.required && model.brief.items[item.key].status !== "answered",
  ).length;

  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="type-label text-muted-foreground">{t("label")}</p>
        <Badge variant={model.ready ? "success" : "warning"}>
          {model.ready ? t("ready") : t("notReady")}
        </Badge>
        <p className="type-caption text-muted-foreground">
          {model.versionNumber === 0
            ? t("unsaved")
            : t("version", { version: model.versionNumber })}
        </p>
      </div>
      <p className="type-caption text-muted-foreground">
        {model.ready ? t("readyLine") : t("openLine", { count: openRequired })}
      </p>
      <ul
        aria-label={t("itemsLabel")}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
      >
        {model.items.map(({ key, required }) => {
          const item = model.brief.items[key];
          const Icon = statusIcon[item.status];
          const summary = summarise(key, model.brief);
          return (
            <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2" key={key}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="type-body font-medium">
                  {t(`item.${briefItemMessageKey[key]}`)}
                </span>
                <span className="type-caption text-muted-foreground">
                  {required ? t("required") : t("optional")}
                </span>
                <span className="inline-flex items-center gap-1 type-caption text-muted-foreground">
                  <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                  {t(`status.${item.status}`)}
                </span>
                {item.source === null ? null : (
                  <span className="type-caption text-muted-foreground">
                    {t(`source.${briefSourceMessageKey[item.source]}`)}
                  </span>
                )}
              </div>
              {summary === null ? null : (
                <p className="type-caption break-words text-foreground">
                  {summary}
                </p>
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
