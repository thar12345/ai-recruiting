"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2TextField } from "@/features/v2/kit/v2-text-field";

import {
  sourcingRejectReasons,
  type SourcingRejectReason,
} from "../../../sample-data/sourcing";
import { isValidDecision } from "../../sourcing-state";

/**
 * The reason a rejection needs. A reason other than Other rejects at once;
 * Other asks for a note first, so no rejection is saved without a reason.
 * Focus lands on the first reason when this opens, and Escape or Cancel hands
 * control back to the caller.
 */
export function RejectReasons({
  onCancel,
  onReject,
}: Readonly<{
  onCancel: () => void;
  onReject: (reasons: readonly SourcingRejectReason[], note: string) => void;
}>) {
  const t = useTranslations("V2.Sourcing.queue");
  const tDecision = useTranslations(
    "Product.AutonomousSourcing.role.review.decision",
  );
  const promptId = useId();
  const firstReasonRef = useRef<HTMLButtonElement>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [note, setNote] = useState("");
  const [needNote, setNeedNote] = useState(false);

  useEffect(() => {
    firstReasonRef.current?.focus();
  }, []);

  function pick(reason: SourcingRejectReason) {
    if (reason === "other") {
      setOtherOpen(true);
      return;
    }
    onReject([reason], "");
  }

  function confirmOther() {
    if (!isValidDecision("rejected", ["other"], note)) {
      setNeedNote(true);
      return;
    }
    onReject(["other"], note);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onCancel();
  }

  return (
    <div
      role="group"
      aria-labelledby={promptId}
      onKeyDown={handleKeyDown}
      className="flex flex-col gap-3"
    >
      <p id={promptId} className="font-semibold">
        {t("rejectPrompt")}
      </p>
      <div className="flex flex-wrap gap-2">
        {sourcingRejectReasons.map((reason, index) => (
          <V2PillButton
            key={reason}
            ref={index === 0 ? firstReasonRef : undefined}
            variant="secondary"
            aria-pressed={reason === "other" ? otherOpen : undefined}
            onClick={() => pick(reason)}
          >
            {tDecision(`picks.${reason}`)}
          </V2PillButton>
        ))}
        <V2PillButton variant="quiet" onClick={onCancel}>
          {tDecision("cancel")}
        </V2PillButton>
      </div>
      {otherOpen ? (
        <div className="flex max-w-xl flex-col gap-3">
          <V2TextField
            autoFocus
            label={t("otherNoteLabel")}
            value={note}
            error={needNote ? tDecision("needNote") : undefined}
            onChange={(event) => {
              setNote(event.target.value);
              setNeedNote(false);
            }}
          />
          <div>
            <V2PillButton onClick={confirmOther}>
              {tDecision("confirmReject")}
            </V2PillButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
