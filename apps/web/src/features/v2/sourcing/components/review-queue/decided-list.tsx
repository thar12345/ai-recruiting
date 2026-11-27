"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type { SampleSourcingResult } from "../../../sample-data/sourcing";
import type { SourcingDecision } from "../../sourcing-state";

export type DecidedEntry = {
  decision: SourcingDecision;
  result: SampleSourcingResult;
};

/** Everything decided in this visit, newest first, each one undoable. */
export function DecidedList({
  entries,
  onUndo,
}: Readonly<{
  entries: readonly DecidedEntry[];
  onUndo: (resultId: string) => void;
}>) {
  const t = useTranslations("V2.Sourcing.queue");
  const tDecision = useTranslations(
    "Product.AutonomousSourcing.role.review.decision",
  );
  const format = useFormatter();
  const headingId = useId();

  if (entries.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="type-v2-section-title">
        {t("decided.title")}
      </h3>
      <V2Card>
        <ul>
          {entries.map(({ decision, result }) => (
            <li
              key={result.id}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-v2-border px-5 py-3 first:border-t-0"
            >
              <span className="flex min-w-0 flex-col">
                <span>
                  <strong>{result.name}</strong>{" "}
                  {t("decided.detail", {
                    title: result.title,
                    company: result.company,
                  })}
                </span>
                <span className="flex flex-wrap gap-x-2 type-v2-small text-v2-muted-foreground">
                  <span>
                    {decision.outcome === "approved"
                      ? t("decided.approved")
                      : t("decided.rejected", {
                          reasons: format.list(
                            decision.quickPicks.map((reason) =>
                              tDecision(`picks.${reason}`).toLowerCase(),
                            ),
                          ),
                        })}
                  </span>
                  {decision.note === "" ? null : (
                    <span>{t("decided.note", { note: decision.note })}</span>
                  )}
                </span>
              </span>
              <V2PillButton
                variant="quiet"
                size="compact"
                aria-label={t("decided.undoLabel", { name: result.name })}
                onClick={() => onUndo(result.id)}
              >
                {t("decided.undo")}
              </V2PillButton>
            </li>
          ))}
        </ul>
      </V2Card>
    </section>
  );
}
