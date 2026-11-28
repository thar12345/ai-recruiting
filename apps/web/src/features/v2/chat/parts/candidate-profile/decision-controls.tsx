"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import {
  sourcingRejectReasons,
  type SourcingRejectReason,
} from "@/features/v2/sample-data/sourcing";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartActions } from "../actions";
import type { CandidateProfileData } from "./schema";

type AwaitingDecision = Extract<
  CandidateProfileData["decision"],
  { state: "awaiting" }
>;
type ChatRejectReason = Exclude<SourcingRejectReason, "other">;

/** "Other" needs a free-text note, which the chat has no field for. */
const rejectReasons = sourcingRejectReasons.filter(
  (reason): reason is ChatRejectReason => reason !== "other",
);

const busyClass = "data-[disabled]:cursor-progress data-[disabled]:opacity-75";

/**
 * Approve and Reject for a candidate still waiting on a decision. Neither
 * writes anything: each asks the chat to open the proposal's confirmation, and
 * the card then says so in place of the buttons. A second press does nothing.
 */
export function DecisionControls({
  actions,
  decision,
  idPrefix,
  name,
}: Readonly<{
  actions: V2ChatPartActions;
  decision: AwaitingDecision;
  idPrefix: string;
  name: string;
}>) {
  const t = useTranslations("V2.Chat.parts.candidateProfile");
  const [requested, setRequested] = useState<"approve" | "reject" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const firstReasonRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const restoreRejectFocus = useRef(false);
  const reasonsLabelId = `${idPrefix}-reasons-label`;
  const reasonsId = `${idPrefix}-reasons`;

  useEffect(() => {
    if (rejecting) {
      firstReasonRef.current?.focus();
    } else if (restoreRejectFocus.current) {
      restoreRejectFocus.current = false;
      rejectRef.current?.focus();
    }
  }, [rejecting]);

  useEffect(() => {
    if (requested !== null) noteRef.current?.focus({ preventScroll: true });
  }, [requested]);

  function closeReasons() {
    restoreRejectFocus.current = true;
    setRejecting(false);
  }

  function approve() {
    if (actions.busy || requested !== null) return;
    setRequested("approve");
    actions.openConfirmation(decision.approveProposalId);
  }

  function reject(reason: ChatRejectReason) {
    if (actions.busy || requested !== null) return;
    setRejecting(false);
    setRequested("reject");
    actions.openConfirmation(decision.rejectProposalId, {
      changes: [
        t("rejectChange", { name }),
        t("rejectReasonChange", { reason: t(`reasons.${reason}`) }),
      ],
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    closeReasons();
  }

  if (requested !== null) {
    return (
      <p
        ref={noteRef}
        tabIndex={-1}
        role="status"
        className="rounded-sm type-v2-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
      >
        {t(`requested.${requested}`, { name })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <V2PillButton
          size="compact"
          aria-label={t("approveLabel", { name })}
          disabled={actions.busy}
          focusableWhenDisabled
          className={busyClass}
          onClick={approve}
        >
          {t("approve")}
        </V2PillButton>
        <V2PillButton
          ref={rejectRef}
          size="compact"
          variant="secondary"
          aria-label={t("rejectLabel", { name })}
          aria-expanded={rejecting}
          aria-controls={rejecting ? reasonsId : undefined}
          disabled={actions.busy}
          focusableWhenDisabled
          className={busyClass}
          onClick={() => {
            if (actions.busy) return;
            if (rejecting) closeReasons();
            else setRejecting(true);
          }}
        >
          {t("reject")}
        </V2PillButton>
      </div>
      {rejecting ? (
        <div
          id={reasonsId}
          role="group"
          aria-labelledby={reasonsLabelId}
          onKeyDown={handleKeyDown}
          className="flex flex-col gap-2"
        >
          <p id={reasonsLabelId} className="type-v2-body font-semibold">
            {t("reasons.label", { name })}
          </p>
          <div className="flex flex-wrap gap-2">
            {rejectReasons.map((reason, index) => (
              <V2PillButton
                key={reason}
                ref={index === 0 ? firstReasonRef : undefined}
                size="compact"
                variant="secondary"
                disabled={actions.busy}
                focusableWhenDisabled
                className={busyClass}
                onClick={() => reject(reason)}
              >
                {t(`reasons.${reason}`)}
              </V2PillButton>
            ))}
            <V2PillButton size="compact" variant="quiet" onClick={closeReasons}>
              {t("reasons.cancel")}
            </V2PillButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
