import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCard,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { SampleCycle } from "../../sample-data/sourcing";

const statusTone = {
  reviewing: "positive",
  completed: "neutral",
} as const satisfies Record<SampleCycle["status"], "positive" | "neutral">;

/** Every sourcing cycle this role has run, newest first. */
export function CyclesView({
  cycles,
}: Readonly<{ cycles: readonly SampleCycle[] }>) {
  const t = useTranslations("V2.Sourcing.cycles");

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-v2-muted-foreground">{t("description")}</p>
      <V2TableCard title={t("title")} count={cycles.length}>
        {cycles.length === 0 ? (
          <p className="px-5 py-8 text-center text-v2-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <V2Table>
            <V2TableHeader>
              <V2TableRow className="border-t-0">
                <V2TableHead>{t("columns.cycle")}</V2TableHead>
                <V2TableHead>{t("columns.startedBy")}</V2TableHead>
                <V2TableHead>{t("columns.status")}</V2TableHead>
                <V2TableHead>{t("columns.companies")}</V2TableHead>
                <V2TableHead>{t("columns.profiles")}</V2TableHead>
                <V2TableHead>{t("columns.verdicts")}</V2TableHead>
                <V2TableHead>{t("columns.cost")}</V2TableHead>
                <V2TableHead>{t("columns.started")}</V2TableHead>
              </V2TableRow>
            </V2TableHeader>
            <V2TableBody>
              {cycles.map((cycle) => (
                <V2TableRow key={cycle.number}>
                  <V2TableCell className="font-semibold tabular-nums">
                    {cycle.number}
                  </V2TableCell>
                  <V2TableCell>{t(`trigger.${cycle.trigger}`)}</V2TableCell>
                  <V2TableCell>
                    <V2Tag tone={statusTone[cycle.status]}>
                      {t(`status.${cycle.status}`)}
                    </V2Tag>
                  </V2TableCell>
                  <V2TableCell className="tabular-nums">
                    {cycle.companies}
                  </V2TableCell>
                  <V2TableCell className="tabular-nums">
                    {cycle.profiles}
                  </V2TableCell>
                  <V2TableCell className="whitespace-nowrap tabular-nums">
                    {t("verdicts", cycle.verdicts)}
                  </V2TableCell>
                  <V2TableCell className="tabular-nums">
                    {t("cost", { cost: cycle.costUsd })}
                  </V2TableCell>
                  <V2TableCell className="whitespace-nowrap">
                    {t("started", {
                      date: new Date(
                        Date.UTC(
                          cycle.startedOn.year,
                          cycle.startedOn.month - 1,
                          cycle.startedOn.day,
                        ),
                      ),
                    })}
                  </V2TableCell>
                </V2TableRow>
              ))}
            </V2TableBody>
          </V2Table>
        )}
      </V2TableCard>
    </div>
  );
}
