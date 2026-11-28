import { useTranslations } from "next-intl";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2SectionCard } from "@/features/v2/kit/v2-section-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import { companyName, summarizeChanges } from "../database-model";
import type { ChangeType, SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";

type TagTone = "positive" | "neutral" | "outline";

const tagTones = {
  companyAdded: "positive",
  signalGained: "positive",
  signalLost: "neutral",
  wentDormant: "neutral",
  funding: "outline",
  headcount: "outline",
  openness: "outline",
} as const satisfies Record<ChangeType, TagTone>;

/** What the latest refresh changed, as a summary and one row per change. */
export function UpdatesSection({
  dataset,
}: Readonly<{ dataset: SampleDatabase }>) {
  const t = useTranslations("V2.Database.updates");
  const sources = useTranslations("V2.Database.sources");
  const display = useDatabaseFormat();
  const summary = summarizeChanges(dataset.changes);
  const run = dataset.runs.find((item) => item.id === dataset.changesRunId);

  const from =
    run?.startedAt === null || run === undefined
      ? t("fromManual")
      : t("fromScheduled", {
          date: display.date(run.startedAt),
          time: display.time(run.startedAt),
        });

  return (
    <V2SectionCard
      title={t("title")}
      action={<span className="text-v2-muted-foreground">{from}</span>}
    >
      {dataset.changes.length === 0 ? (
        <div className="px-5 pb-5">
          <V2EmptyState
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        </div>
      ) : (
        <>
          <ul
            aria-label={t("summaryLabel")}
            className="flex flex-wrap gap-2 px-5 pb-4"
          >
            {summary.map(({ count, type }) => (
              <li
                key={type}
                className="rounded-full bg-v2-subtle px-3 py-1 type-v2-small"
              >
                <strong className="font-semibold">{count}</strong>{" "}
                {t(`summary.${type}`, { count })}
              </li>
            ))}
          </ul>
          <ul aria-label={t("listLabel")} className="border-t border-v2-border">
            {dataset.changes.map((change) => (
              <li
                key={`${change.type}:${change.companyKey}:${change.detail}`}
                className="grid gap-x-4 gap-y-1 border-b border-v2-border px-5 py-3 last:border-b-0 md:grid-cols-[9rem_9rem_1fr_10rem]"
              >
                <span>
                  <V2Tag tone={tagTones[change.type]}>
                    {t(`types.${change.type}`)}
                  </V2Tag>
                </span>
                <span className="font-semibold">
                  {companyName(dataset, change.companyKey)}
                </span>
                <span>{change.detail}</span>
                <span className="text-v2-muted-foreground">
                  {sources(change.source)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </V2SectionCard>
  );
}
