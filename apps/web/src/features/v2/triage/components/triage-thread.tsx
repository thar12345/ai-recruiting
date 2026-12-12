import { useId, type ReactNode, type Ref } from "react";
import { LockIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2Card } from "../../kit/v2-card";
import { V2Segmented } from "../../kit/v2-segmented";
import { V2Tag } from "../../kit/v2-tag";
import { sampleAccount } from "../../sample-data/shared";
import type { SampleReplyLabel } from "../../sample-data/triage";
import { effectiveLabel, type TriageItem } from "../triage-model";
import { TriageHeldPanel } from "./triage-held-panel";
import { useTriageFormat } from "./use-triage-format";

const labelOptions: readonly SampleReplyLabel[] = [
  "interested",
  "notInterested",
  "other",
];

function Message({
  children,
  className,
  meta,
  who,
}: Readonly<{
  children: ReactNode;
  className: string;
  meta: string;
  who: string;
}>) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-[0.875rem] border px-4 py-3.5",
        className,
      )}
    >
      <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
        <strong className="font-semibold">{who}</strong>
        <span className="type-v2-small text-v2-muted-foreground">{meta}</span>
      </div>
      {children}
    </li>
  );
}

function MessageText({ children }: Readonly<{ children: string }>) {
  return (
    <p className="min-w-0 leading-relaxed break-words whitespace-pre-wrap">
      {children}
    </p>
  );
}

export function TriageThread({
  asked,
  item,
  labels,
  onAsk,
  onCancelWrite,
  onLabel,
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
  item: TriageItem;
  labels: Readonly<Record<string, SampleReplyLabel>>;
  onAsk: () => void;
  onCancelWrite: () => void;
  onLabel: (label: SampleReplyLabel) => void;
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
  const t = useTranslations("V2.Triage");
  const format = useTriageFormat();
  const headingId = useId();
  const label = effectiveLabel(item, labels);
  const { answer } = item;

  return (
    <V2Card className="min-w-0 xl:col-span-3">
      <section
        aria-labelledby={headingId}
        className="flex min-w-0 flex-col gap-4 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={headingId} className="type-v2-section-title">
              {item.candidate.name}
            </h2>
            <span>
              {t("thread.candidateLine", {
                title: item.candidate.title,
                company: item.candidate.company,
              })}
            </span>
            <span className="type-v2-small text-v2-muted-foreground">
              {format.roleLine(item.roleId)}
            </span>
          </div>
          <div className="flex flex-col gap-1 sm:items-end">
            <V2Segmented
              label={t("labels.group")}
              value={label}
              onValueChange={onLabel}
              options={labelOptions.map((option) => ({
                value: option,
                label: t(`labels.${option}`),
              }))}
            />
            <span className="type-v2-small text-v2-muted-foreground">
              {labels[item.id] === undefined
                ? t("labels.setByAi")
                : t("labels.setByYou")}
            </span>
          </div>
        </div>

        <ol
          aria-label={t("thread.conversation")}
          className="flex flex-col gap-3"
        >
          <Message
            who={sampleAccount.name}
            meta={t("thread.outboundMeta", {
              step: item.outbound.step,
              source: item.outbound.source,
              date: item.outbound.sentOn,
            })}
            className="border-v2-border bg-v2-subtle"
          >
            <MessageText>{item.outbound.body}</MessageText>
          </Message>
          <Message
            who={item.candidate.name}
            meta={t("thread.replyMeta", { at: format.at(item.replyTime) })}
            className="border-v2-input bg-v2-surface"
          >
            <MessageText>{item.reply}</MessageText>
          </Message>
          {answer === null ? null : (
            <Message
              who={sampleAccount.name}
              meta={
                answer.by === "ai"
                  ? t("thread.answerMetaAi", {
                      at: format.at(answer.answeredAt),
                    })
                  : t(`thread.answerMetaYou.${answer.kind}`)
              }
              className="border-v2-border bg-v2-accent-tint"
            >
              <MessageText>{answer.text}</MessageText>
              {answer.by === "ai" && answer.usedFacts.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 type-v2-small text-v2-muted-foreground">
                  <span>{t("thread.used")}</span>
                  {answer.usedFacts.map((used) => (
                    <V2Tag key={`${used.brain}:${used.fact}`} tone="outline">
                      {t("thread.usedFact", used)}
                    </V2Tag>
                  ))}
                </div>
              ) : null}
            </Message>
          )}
        </ol>

        {item.held === null ? (
          <p className="flex items-start gap-2 type-v2-small text-v2-muted-foreground">
            <LockIcon aria-hidden="true" className="mt-0.5" />
            <span>
              {answer?.by === "ai"
                ? t("thread.readOnlyAi", {
                    outcome: t(`thread.outcomeSentence.${answer.outcome}`),
                  })
                : t("thread.readOnlyYou")}
            </span>
          </p>
        ) : (
          <TriageHeldPanel
            asked={asked}
            held={item.held}
            pending={pending}
            sendFailed={sendFailed}
            writing={writing}
            ownError={ownError}
            ownText={ownText}
            textareaRef={textareaRef}
            writeButtonRef={writeButtonRef}
            onAsk={onAsk}
            onCancelWrite={onCancelWrite}
            onOwnChange={onOwnChange}
            onSendDraft={onSendDraft}
            onSendOwn={onSendOwn}
            onWrite={onWrite}
          />
        )}
      </section>
    </V2Card>
  );
}
