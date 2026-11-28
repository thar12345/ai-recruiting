import { useTranslations } from "next-intl";
import { useId, type Ref } from "react";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2Card } from "@/features/v2/kit/v2-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";

import type { OutreachHeldMessage } from "../../sample-data/outreach";
import type { HeldResolution } from "../outreach-state";

/** Messages the AI held back for a person to check; nothing sends until one is chosen. */
export function HeldMessages({
  failedIds,
  headingRef,
  messages,
  onResolve,
  pendingIds,
}: Readonly<{
  failedIds: readonly string[];
  headingRef: Ref<HTMLHeadingElement>;
  messages: readonly OutreachHeldMessage[];
  onResolve: (message: OutreachHeldMessage, resolution: HeldResolution) => void;
  pendingIds: readonly string[];
}>) {
  const t = useTranslations("V2.Outreach.held");
  const headingId = useId();

  return (
    <V2Card role="region" aria-labelledby={headingId} className="min-w-0">
      <div className="flex flex-col gap-1 px-5 pt-4.5 pb-3.5">
        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="type-v2-section-title outline-none"
        >
          {t("title")}
        </h2>
        <p className="text-v2-muted-foreground">{t("description")}</p>
      </div>
      {messages.length === 0 ? (
        <p className="border-t border-v2-border px-5 py-6 text-center text-v2-muted-foreground">
          {t("empty")}
        </p>
      ) : null}
      {messages.map((message) => {
        const pending = pendingIds.includes(message.id);

        return (
          <article
            key={message.id}
            aria-busy={pending}
            className="flex flex-col gap-2.5 border-t border-v2-border px-5 py-4"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <span className="flex min-w-0 flex-wrap gap-x-1.5 break-words">
                <strong className="font-semibold">{message.name}</strong>
                <span className="text-v2-muted-foreground">
                  {t("meta", {
                    title: message.title,
                    company: message.company,
                    step: message.step,
                  })}
                </span>
              </span>
              <V2Tag tone="warning">{t("tag")}</V2Tag>
            </div>
            <p>
              {t.rich("reason", {
                emphasis: (chunks) => (
                  <strong className="font-semibold">{chunks}</strong>
                ),
                reason: message.reason,
              })}
            </p>
            <p className="rounded-[0.625rem] bg-v2-subtle px-3 py-2.5 break-words italic">
              {t("quote", { line: message.line })}
            </p>
            {failedIds.includes(message.id) ? (
              <p role="alert" className="type-v2-small text-v2-error">
                {t("error")}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <V2PillButton
                size="compact"
                disabled={pending}
                onClick={() => onResolve(message, "sentAsWritten")}
              >
                {pending ? t("pending") : t("approveSend")}
              </V2PillButton>
              <V2PillButton
                variant="secondary"
                size="compact"
                disabled={pending}
                onClick={() => onResolve(message, "sentWithoutLine")}
              >
                {t("sendWithoutLine")}
              </V2PillButton>
              <V2PillButton
                variant="quiet"
                size="compact"
                disabled={pending}
                onClick={() => onResolve(message, "notSent")}
              >
                {t("dontSend")}
              </V2PillButton>
            </div>
          </article>
        );
      })}
    </V2Card>
  );
}
