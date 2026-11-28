"use client";

import { PinIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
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
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import type { SampleTarget } from "../../../sample-data/sourcing";
import { useModalSession } from "../use-modal-session";
import { AddTargetModal } from "./add-target-modal";

const statusTone = {
  searching: "positive",
  queued: "neutral",
  exhausted: "outline",
  droppedAboveClient: "warning",
} as const satisfies Record<
  SampleTarget["status"],
  "positive" | "neutral" | "outline" | "warning"
>;

/** The companies this role sources from, in rank order. */
export function TargetsView({
  hasCompany,
  onAdd,
  onPin,
  onRemove,
  targets,
}: Readonly<{
  hasCompany: (company: string) => boolean;
  onAdd: (company: string, reason: string) => void;
  onPin: (targetId: string) => void;
  onRemove: (targetId: string) => void;
  targets: readonly SampleTarget[];
}>) {
  const t = useTranslations("V2.Sourcing.targets");
  const { showToast } = useV2Shell();
  const modal = useModalSession();

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-v2-muted-foreground">{t("description")}</p>
      <V2TableCard
        title={t("title")}
        count={targets.length}
        action={
          <V2PillButton variant="secondary" size="compact" onClick={modal.show}>
            <PlusIcon aria-hidden="true" />
            {t("add")}
          </V2PillButton>
        }
      >
        {targets.length === 0 ? (
          <p className="px-5 py-8 text-center text-v2-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <V2Table>
            <V2TableHeader>
              <V2TableRow className="border-t-0">
                <V2TableHead>{t("columns.rank")}</V2TableHead>
                <V2TableHead>{t("columns.company")}</V2TableHead>
                <V2TableHead>{t("columns.source")}</V2TableHead>
                <V2TableHead>{t("columns.reason")}</V2TableHead>
                <V2TableHead>{t("columns.status")}</V2TableHead>
                <V2TableHead>{t("columns.decisions")}</V2TableHead>
                <V2TableHead>{t("columns.actions")}</V2TableHead>
              </V2TableRow>
            </V2TableHeader>
            <V2TableBody>
              {targets.map((target) => (
                <V2TableRow key={target.id}>
                  <V2TableCell className="tabular-nums">
                    {target.rank ?? t("unranked")}
                  </V2TableCell>
                  <V2TableCell className="font-semibold">
                    <span className="flex flex-wrap items-center gap-2">
                      {target.company}
                      {target.pinned ? (
                        <V2Tag tone="positive">{t("pinned")}</V2Tag>
                      ) : null}
                    </span>
                  </V2TableCell>
                  <V2TableCell>{t(`source.${target.source}`)}</V2TableCell>
                  <V2TableCell className="min-w-56">
                    {target.reason}
                  </V2TableCell>
                  <V2TableCell>
                    <V2Tag tone={statusTone[target.status]}>
                      {t(`status.${target.status}`)}
                    </V2Tag>
                  </V2TableCell>
                  <V2TableCell className="whitespace-nowrap tabular-nums">
                    {target.approved === null || target.rejected === null
                      ? t("none")
                      : t("decisions", {
                          approved: target.approved,
                          rejected: target.rejected,
                        })}
                  </V2TableCell>
                  <V2TableCell>
                    <span className="flex gap-1">
                      <V2PillButton
                        variant="quiet"
                        size="compact"
                        aria-pressed={target.pinned}
                        aria-label={t("pinLabel", { company: target.company })}
                        onClick={() => onPin(target.id)}
                      >
                        <PinIcon aria-hidden="true" />
                        {t("pin")}
                      </V2PillButton>
                      <V2PillButton
                        variant="quiet"
                        size="compact"
                        aria-label={t("removeLabel", {
                          company: target.company,
                        })}
                        onClick={() => {
                          onRemove(target.id);
                          showToast(t("removed", { company: target.company }));
                        }}
                      >
                        <Trash2Icon aria-hidden="true" />
                        {t("remove")}
                      </V2PillButton>
                    </span>
                  </V2TableCell>
                </V2TableRow>
              ))}
            </V2TableBody>
          </V2Table>
        )}
      </V2TableCard>
      <AddTargetModal
        key={modal.session}
        open={modal.open}
        hasCompany={hasCompany}
        onAdd={(company, reason) => {
          onAdd(company, reason);
          showToast(t("added", { company: company.trim() }));
        }}
        onClose={modal.hide}
      />
    </div>
  );
}
