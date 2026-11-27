import { useTranslations } from "next-intl";
import type { Ref } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { OutreachTemplateStatus } from "../../sample-data/outreach";

const tagTones = {
  awaiting: "warning",
  approved: "positive",
  changesRequested: "neutral",
} as const;

const statKeys = ["contacted", "replied", "held"] as const;

/** The template's status and version, with approval while it still awaits it. */
export function ApprovalBar({
  changesOpen,
  failed,
  onApprove,
  onRequestChanges,
  pending,
  requestChangesRef,
  stats,
  status,
  version,
}: Readonly<{
  changesOpen: boolean;
  failed: boolean;
  onApprove: () => void;
  onRequestChanges: () => void;
  pending: boolean;
  requestChangesRef: Ref<HTMLButtonElement>;
  stats: { contacted: number; replied: number; held: number };
  status: OutreachTemplateStatus;
  version: number;
}>) {
  const t = useTranslations("V2.Outreach.approval");
  const tStatus = useTranslations("V2.Outreach.status");

  return (
    <V2Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-2">
        <V2Tag tone={tagTones[status]}>{tStatus(status)}</V2Tag>
        <span className="font-semibold">{t("version", { version })}</span>
      </div>
      {status === "awaiting" ? (
        <div className="flex flex-wrap gap-2">
          <V2PillButton
            variant="primary"
            disabled={pending}
            onClick={onApprove}
          >
            {pending ? t("approving") : t("approve")}
          </V2PillButton>
          <V2PillButton
            ref={requestChangesRef}
            variant="secondary"
            disabled={pending}
            aria-expanded={changesOpen}
            onClick={onRequestChanges}
          >
            {t("requestChanges")}
          </V2PillButton>
        </div>
      ) : null}
      {status === "approved" ? (
        <div role="group" aria-label={t("statsLabel")}>
          <dl className="flex flex-wrap gap-5">
            {statKeys.map((key) => (
              <div key={key} className="flex flex-col-reverse">
                <dt className="type-v2-small text-v2-muted-foreground">
                  {t(`stats.${key}`)}
                </dt>
                <dd className="type-v2-section-title tabular-nums">
                  {stats[key]}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="basis-full type-v2-small text-v2-error">
          {t("error")}
        </p>
      ) : null}
    </V2Card>
  );
}
