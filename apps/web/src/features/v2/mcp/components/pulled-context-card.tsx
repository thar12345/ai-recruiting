"use client";

import { useTranslations } from "next-intl";

import { V2SectionCard } from "@/features/v2/kit/v2-section-card";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";
import { cn } from "@/lib/utils";

import type { McpBrain, McpPulledSource } from "../../sample-data/mcp";
import { usedInCount } from "../mcp-state";
import type { McpFormat } from "../use-mcp-format";

const wideOnly = "hidden md:table-cell";

/**
 * Every raw item the connector pulled for the focus: its title, where it came
 * from, when, and how many Brain items cite it. Only titles and origins are
 * shown, never the content. Below `md` the type, day and count fold into a
 * line under the title.
 */
export function PulledContextCard({
  brain,
  format,
  newSourceIds,
  sources,
}: Readonly<{
  brain: McpBrain | null;
  format: McpFormat;
  newSourceIds: readonly string[];
  sources: readonly McpPulledSource[];
}>) {
  const t = useTranslations("V2.Mcp.pulled");

  return (
    <V2SectionCard title={t("title")}>
      <V2Table>
        <V2TableHeader>
          <tr>
            <V2TableHead>{t("source")}</V2TableHead>
            <V2TableHead className={wideOnly}>{t("type")}</V2TableHead>
            <V2TableHead className={wideOnly}>{t("pulled")}</V2TableHead>
            <V2TableHead className={wideOnly}>{t("usedInHeading")}</V2TableHead>
          </tr>
        </V2TableHeader>
        <V2TableBody>
          {sources.map((source) => {
            const type = t(`kind.${source.kind}`);
            const pulled = format.pulled(
              source.pulledOn,
              newSourceIds.includes(source.id),
            );
            const used = t("usedIn", {
              count: usedInCount(brain, source.id),
            });

            return (
              <V2TableRow key={source.id}>
                <V2TableCell className="min-w-0">
                  <div className="font-medium wrap-anywhere">
                    {source.title}
                  </div>
                  <div className="type-v2-small wrap-anywhere text-v2-muted-foreground">
                    {source.origin}
                  </div>
                  <div className="mt-1 type-v2-small text-v2-muted-foreground md:hidden">
                    {t("summary", { type, pulled, used })}
                  </div>
                </V2TableCell>
                <V2TableCell className={cn(wideOnly, "whitespace-nowrap")}>
                  {type}
                </V2TableCell>
                <V2TableCell className={cn(wideOnly, "whitespace-nowrap")}>
                  {pulled}
                </V2TableCell>
                <V2TableCell className={cn(wideOnly, "whitespace-nowrap")}>
                  {used}
                </V2TableCell>
              </V2TableRow>
            );
          })}
        </V2TableBody>
      </V2Table>
    </V2SectionCard>
  );
}
