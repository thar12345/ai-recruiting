"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { McpBrain } from "../../sample-data/mcp";
import type { McpFormat } from "../use-mcp-format";

/**
 * The Company Brain or Role Brain for the focus, by section, with the type
 * and exact source of every item. Items the latest pull added are tagged New.
 */
export function BrainCard({
  brain,
  format,
  inactive,
  newItemIds,
  title,
  withTime,
}: Readonly<{
  brain: McpBrain;
  format: McpFormat;
  /** The connector is inactive, so the Brain is the last one pulled. */
  inactive: boolean;
  newItemIds: readonly string[];
  title: string;
  /** The Company Brain shows the time of day, a Role Brain only the day. */
  withTime: boolean;
}>) {
  const t = useTranslations("V2.Mcp");
  const headingId = useId();

  function versionLine(): string {
    const version = brain.version;
    if (brain.updatedAt === null) return t("brain.updatedJustNow", { version });
    const when = format.updated(brain.updatedAt, withTime);
    if (brain.updatedVia === "kickoffCall") {
      return t("brain.updatedViaKickoff", { version, when });
    }

    return inactive
      ? t("brain.lastUpdated", { version, when })
      : t("brain.updated", { version, when });
  }

  return (
    <V2Card role="region" aria-labelledby={headingId} className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-4.5 pb-3">
        <h2 id={headingId} className="type-v2-section-title wrap-anywhere">
          {title}
        </h2>
        <span className="type-v2-small text-v2-muted-foreground">
          {versionLine()}
        </span>
      </div>
      <ul className="m-0 list-none p-0">
        {brain.sections.map((section) => (
          <li
            key={section.key}
            className="grid gap-2 border-t border-v2-border px-5 py-3.5 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-4"
          >
            <h3 className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
              {t(`sections.${section.key}`)}
            </h3>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {section.items.map((item) => (
                <li key={item.id} className="flex flex-col gap-1">
                  <p className="wrap-anywhere">{item.text}</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <V2Tag tone="neutral">
                      {t(`sourceType.${item.sourceType}`)}
                    </V2Tag>
                    <span className="type-v2-small wrap-anywhere text-v2-muted-foreground">
                      {item.citation}
                    </span>
                    {newItemIds.includes(item.id) ? (
                      <V2Tag tone="positive">{t("brain.new")}</V2Tag>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </V2Card>
  );
}
