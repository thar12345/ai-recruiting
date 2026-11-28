import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Ref } from "react";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartActions } from "../actions";
import type { V2ConfirmationState } from "../script";
import { V2ChatTargetLink } from "../target-link";

export type ConfirmationSettledState = Extract<
  V2ConfirmationState,
  { status: "done" | "failed" | "cancelled" }
>;

/**
 * What a confirmation became: the result note, which takes focus when the card
 * settles, the link to the screen it changed, and Try again after a failure.
 * Colour only backs up the words, which say done, failed or cancelled.
 */
export function ConfirmationResult({
  actions,
  noteRef,
  proposalId,
  state,
}: Readonly<{
  actions: V2ChatPartActions;
  noteRef: Ref<HTMLParagraphElement>;
  proposalId: string;
  state: ConfirmationSettledState;
}>) {
  const t = useTranslations("V2.Chat.parts.confirmation");

  return (
    <div
      data-state={state.status}
      className="flex flex-wrap items-start gap-3 rounded-lg p-3 data-[state=cancelled]:bg-v2-track data-[state=cancelled]:text-v2-track-foreground data-[state=done]:bg-v2-accent-tint data-[state=failed]:bg-v2-error/10"
    >
      {state.status === "done" ? (
        <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : null}
      <p
        ref={noteRef}
        tabIndex={-1}
        role="status"
        data-slot="chat-result"
        className="min-w-0 flex-1 basis-56 rounded-sm type-v2-body break-words focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent data-[state=failed]:text-v2-error"
        data-state={state.status}
      >
        {state.status === "done" ? (
          <>
            <span className="sr-only">{t("done")}</span> {state.summary}
          </>
        ) : null}
        {state.status === "failed" ? (
          <>
            <span className="font-semibold">{t("failed")}</span> {state.reason}
          </>
        ) : null}
        {state.status === "cancelled" ? t("cancelled") : null}
      </p>
      {state.status === "done" && state.openIn !== undefined ? (
        <V2ChatTargetLink actions={actions} target={state.openIn} withPrefix />
      ) : null}
      {state.status === "failed" ? (
        <V2PillButton
          size="compact"
          variant="secondary"
          className="border-v2-error text-v2-error"
          onClick={() => actions.confirm(proposalId)}
        >
          {t("tryAgain")}
        </V2PillButton>
      ) : null}
    </div>
  );
}
