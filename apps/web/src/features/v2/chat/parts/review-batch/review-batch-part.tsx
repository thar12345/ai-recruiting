"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { reviewBatchProposalId, type ReviewBatchDecision } from "./proposal-id";
import { ReviewBatchRow } from "./review-batch-row";
import type { ReviewBatchData } from "./schema";

const buttonClassName =
  "data-[disabled]:cursor-default data-[disabled]:opacity-75";

export function ReviewBatchPart({
  actions,
  data,
}: V2ChatPartProps<ReviewBatchData>) {
  const t = useTranslations("V2.Chat.parts.reviewBatch");
  const statusId = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const lastRequest = useRef<string | null>(null);
  const chosen = data.candidates.filter(({ id }) => selected.has(id));
  const unavailable = chosen.length === 0 || actions.busy;

  function toggle(id: string, checked: boolean) {
    lastRequest.current = null;
    setSelected((current) => {
      const next = new Set(current);

      if (checked) next.add(id);
      else next.delete(id);

      return next;
    });
  }

  function decide(decision: ReviewBatchDecision) {
    if (unavailable) return;

    const proposalId = reviewBatchProposalId(
      data.roleId,
      decision,
      chosen.map(({ id }) => id),
    );

    // The same decision on the same selection opens one card, so a double
    // click cannot stack two. Changing the selection allows it again.
    if (lastRequest.current === proposalId) return;
    lastRequest.current = proposalId;
    actions.openConfirmation(proposalId);
  }

  return (
    <V2ChatCard>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <V2ChatCardHeading className="min-w-0 break-words">
          {v2ChatRoleLabel(data.roleId)}
        </V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {t("waiting", { count: data.candidates.length })}
        </p>
      </div>
      {data.candidates.length === 0 ? (
        <p className="type-v2-body text-v2-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          <ul aria-label={t("label")} className="flex flex-col">
            {data.candidates.map((candidate) => (
              <ReviewBatchRow
                key={candidate.id}
                candidate={candidate}
                checked={selected.has(candidate.id)}
                idPrefix={statusId}
                onCheckedChange={(checked) => toggle(candidate.id, checked)}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-v2-border pt-3">
            <p
              id={statusId}
              aria-live="polite"
              className="type-v2-small text-v2-muted-foreground"
            >
              {chosen.length === 0
                ? t("hint")
                : t("selected", { count: chosen.length })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <V2PillButton
                size="compact"
                disabled={unavailable}
                focusableWhenDisabled
                aria-describedby={statusId}
                className={buttonClassName}
                onClick={() => decide("approve")}
              >
                {t("approveSelected")}
              </V2PillButton>
              <V2PillButton
                size="compact"
                variant="secondary"
                disabled={unavailable}
                focusableWhenDisabled
                aria-describedby={statusId}
                className={buttonClassName}
                onClick={() => decide("reject")}
              >
                {t("rejectSelected")}
              </V2PillButton>
            </div>
          </div>
        </>
      )}
    </V2ChatCard>
  );
}
