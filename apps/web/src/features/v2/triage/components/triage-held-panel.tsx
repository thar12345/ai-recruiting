import type { Ref } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "../../kit/v2-pill-button";
import { V2Tag } from "../../kit/v2-tag";
import type { TriageItem } from "../triage-model";
import { TriageReplyField } from "./triage-reply-field";

type Held = NonNullable<TriageItem["held"]>;

const inertClassName = "aria-disabled:cursor-progress aria-disabled:opacity-75";

export function TriageHeldPanel({
  asked,
  held,
  onAsk,
  onCancelWrite,
  onOwnChange,
  onSendDraft,
  onSendOwn,
  onWrite,
  ownError,
  ownText,
  pending,
  sendFailed,
  textareaRef,
  writeButtonRef,
  writing,
}: Readonly<{
  asked: boolean;
  held: Held;
  onAsk: () => void;
  onCancelWrite: () => void;
  onOwnChange: (text: string) => void;
  onSendDraft: () => void;
  onSendOwn: () => void;
  onWrite: () => void;
  ownError: boolean;
  ownText: string;
  pending: "draft" | "own" | null;
  sendFailed: boolean;
  textareaRef: Ref<HTMLTextAreaElement>;
  writeButtonRef: Ref<HTMLButtonElement>;
  writing: boolean;
}>) {
  const t = useTranslations("V2.Triage.held");
  const busy = pending !== null;

  return (
    <div className="flex flex-col gap-4 rounded-[0.875rem] border border-v2-input bg-v2-table-header p-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <V2Tag tone="warning">{t("tag")}</V2Tag>
          <h3 className="font-semibold">{t("heading")}</h3>
        </div>
        <p className="min-w-0 break-words">{held.holdReason}</p>
        <div className="flex flex-wrap items-center gap-1.5 type-v2-small text-v2-muted-foreground">
          <span>{t("missing")}</span>
          {held.missingFacts.map((fact) => (
            <V2Tag key={fact} tone="warning">
              {fact}
            </V2Tag>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <h3 className="font-semibold">{t("draft")}</h3>
        <p className="min-w-0 rounded-[0.625rem] border border-v2-border bg-v2-surface px-3.5 py-3 leading-relaxed break-words whitespace-pre-wrap">
          {held.draft}
        </p>
      </div>
      {writing ? (
        <TriageReplyField
          error={ownError}
          pending={pending === "own"}
          textareaRef={textareaRef}
          value={ownText}
          onCancel={onCancelWrite}
          onChange={onOwnChange}
          onSend={onSendOwn}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <V2PillButton
            type="button"
            aria-disabled={busy ? true : undefined}
            onClick={onSendDraft}
            className={inertClassName}
          >
            {pending === "draft" ? t("sending") : t("sendDraft")}
          </V2PillButton>
          <V2PillButton
            ref={writeButtonRef}
            type="button"
            variant="secondary"
            aria-disabled={busy ? true : undefined}
            onClick={onWrite}
            className={inertClassName}
          >
            {t("writeOwn")}
          </V2PillButton>
          <V2PillButton
            type="button"
            variant="secondary"
            aria-disabled={busy || asked ? true : undefined}
            onClick={onAsk}
            className={inertClassName}
          >
            {asked ? t("asked") : t("askClient")}
          </V2PillButton>
        </div>
      )}
      {sendFailed ? (
        <p role="alert" className="type-v2-small text-v2-error">
          {t("sendFailed")}
        </p>
      ) : null}
    </div>
  );
}
