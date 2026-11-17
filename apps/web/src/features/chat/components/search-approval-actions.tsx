"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { RequestChangesField } from "@/features/chat/components/request-changes-field";

/**
 * Approve and Request changes for a search prompt. Request changes opens a
 * field under the buttons, which stay where they are, and Escape closes it and
 * puts focus back on the button that opened it. Approve is the card's own
 * confirm path; the words typed go out through the chat's send.
 */
export function SearchApprovalActions({
  approving,
  busy,
  onApprove,
  requestChanges,
}: Readonly<{
  approving: boolean;
  /** A click is in flight, so neither button takes another. */
  busy: boolean;
  onApprove: () => void;
  /** Null when the chat has no composer to send the Member's words through. */
  requestChanges: Readonly<{
    maxLength: number;
    onSubmit: (text: string) => void;
    sendDisabled: boolean;
  }> | null;
}>) {
  const t = useTranslations("Product.Chat.proposal.sourcingSearch");
  const fieldId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      button.current?.focus();
    }
  }, [open]);

  return (
    <>
      <Button
        aria-busy={approving}
        disabled={busy}
        onClick={onApprove}
        type="button"
      >
        {approving ? t("approving") : t("approve")}
      </Button>
      {requestChanges === null ? null : (
        <Button
          aria-controls={open ? fieldId : undefined}
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            setOpen(true);
          }}
          ref={button}
          type="button"
          variant="outline"
        >
          {t("requestChanges.button")}
        </Button>
      )}
      {requestChanges !== null && open ? (
        <RequestChangesField
          disabled={requestChanges.sendDisabled}
          id={fieldId}
          maxLength={requestChanges.maxLength}
          onCancel={() => {
            restoreFocus.current = true;
            setOpen(false);
          }}
          onSubmit={(text) => {
            requestChanges.onSubmit(text);
            restoreFocus.current = true;
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
