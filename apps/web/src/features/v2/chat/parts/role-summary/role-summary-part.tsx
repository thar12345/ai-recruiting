import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { v2PillVariants } from "../../../kit/v2-pill-button";
import { V2Progress } from "../../../kit/v2-progress";
import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import type {
  RoleSummaryData,
  RoleSummaryDraftData,
  RoleSummaryLiveData,
} from "./schema";

const statusTones = {
  active: "positive",
  draft: "neutral",
  paused: "warning",
} as const;

function Tile({ label, value }: Readonly<{ label: string; value: number }>) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-v2-subtle p-3">
      <dt className="type-v2-small text-v2-muted-foreground">{label}</dt>
      <dd className="type-v2-figure-compact text-v2-foreground">{value}</dd>
    </div>
  );
}

function StatusLine({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <p className="flex gap-1 type-v2-small text-v2-foreground">
      <span className="shrink-0 font-semibold">{label}</span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function LiveBody({ data }: Readonly<{ data: RoleSummaryLiveData }>) {
  const t = useTranslations("V2.Chat.parts.roleSummary");
  const { counts, next, sourcing } = data;

  function sourcingText(): string {
    if (sourcing.state === "running") return t("sourcing.running");

    const { pause } = sourcing;

    switch (pause.reason) {
      case "queue_full":
        return t("sourcing.paused.queue_full", {
          count: pause.count,
          limit: pause.limit,
        });
      case "monthly_cap_reached":
        return t("sourcing.paused.monthly_cap_reached", { date: pause.date });
      case "low_approval":
        return t("sourcing.paused.low_approval", { cycles: pause.cycles });
      case "targets_exhausted":
        return t("sourcing.paused.targets_exhausted");
      case "role_inactive":
        return t("sourcing.paused.role_inactive");
      case "role_brain_not_approved":
        return t("sourcing.paused.role_brain_not_approved");
    }
  }

  function nextText(): string {
    switch (next.kind) {
      case "cycleReviewed":
        return t("next.cycleReviewed", {
          cycle: next.cycle,
          percent: next.percent,
        });
      case "checkBrief":
        return t("next.checkBrief");
      case "addCompanies":
        return t("next.addCompanies");
      case "approveTemplate":
        return t("next.approveTemplate");
    }
  }

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile
          label={t("counts.awaitingReview")}
          value={counts.awaitingReview}
        />
        <Tile label={t("counts.contacted")} value={counts.contacted} />
        <Tile label={t("counts.replied")} value={counts.replied} />
        <Tile label={t("counts.withClient")} value={counts.withClient} />
      </dl>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 type-v2-small">
          <span className="text-v2-muted-foreground">
            {t("approvals.label")}
          </span>
          <span className="font-semibold text-v2-foreground">
            {t("approvals.count", {
              approved: data.approvedThisWeek,
              target: data.weeklyTarget,
            })}
          </span>
        </div>
        <V2Progress
          label={t("approvals.label")}
          value={Math.min(data.approvedThisWeek, data.weeklyTarget)}
          max={data.weeklyTarget}
        />
      </div>
      <div className="flex flex-col gap-1">
        <StatusLine label={t("sourcing.label")}>{sourcingText()}</StatusLine>
        <StatusLine label={t("next.label")}>{nextText()}</StatusLine>
      </div>
    </>
  );
}

function DraftBody({ data }: Readonly<{ data: RoleSummaryDraftData }>) {
  const t = useTranslations("V2.Chat.parts.roleSummary");
  const format = useFormatter();
  const items = format.list(
    data.missing.map((item) => t(`missing.${item}`)),
    { type: "conjunction" },
  );

  return (
    <div className="flex flex-col gap-1">
      <StatusLine label={t("sourcing.label")}>
        {t("sourcing.notStarted")}
      </StatusLine>
      <StatusLine label={t("next.label")}>
        {t("next.completeDraft", { items })}
      </StatusLine>
    </div>
  );
}

export function RoleSummaryPart({
  actions,
  data,
}: V2ChatPartProps<RoleSummaryData>) {
  const t = useTranslations("V2.Chat.parts.roleSummary");
  const headingId = useId();
  const detail =
    data.status === "draft"
      ? t(`draftSetup.${data.setup}`)
      : t("cycle", { number: data.cycle.number, state: data.cycle.state });
  const href =
    data.status === "draft"
      ? actions.linkTo({ screen: "clients", view: "draft" })
      : actions.linkTo({
          screen: "clients",
          company: data.companyId,
          role: data.roleId,
        });

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="type-v2-label text-v2-muted-foreground">
            {t("eyebrow")}
          </span>
          <h3
            id={headingId}
            className="type-v2-section-title break-words text-v2-foreground"
          >
            {data.title}
          </h3>
          <p className="type-v2-small break-words text-v2-muted-foreground">
            {t("subtitle", { company: data.companyName, detail })}
          </p>
        </div>
        <V2Tag tone={statusTones[data.status]} className="shrink-0">
          {t(`status.${data.status}`)}
        </V2Tag>
      </div>
      {data.status === "draft" ? (
        <DraftBody data={data} />
      ) : (
        <LiveBody data={data} />
      )}
      <Link
        href={href}
        aria-describedby={headingId}
        className={cn(
          v2PillVariants({ variant: "secondary", size: "compact" }),
          "self-start",
        )}
      >
        {t("openRole")}
      </Link>
    </V2ChatCard>
  );
}
