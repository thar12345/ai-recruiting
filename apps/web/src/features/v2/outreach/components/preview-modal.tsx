import { MailIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { V2Modal } from "@/features/v2/kit/v2-modal";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type {
  OutreachPreviewCandidate,
  OutreachStep,
  OutreachVariable,
} from "../../sample-data/outreach";
import { sampleAccount } from "../../sample-data/shared";
import type { TestSendState } from "../outreach-state";
import { fillTemplate } from "../template-segments";
import { CandidatePicker } from "./candidate-picker";

/** Step text as one candidate would receive it, with a simulated test send. */
export function PreviewModal({
  candidate,
  candidates,
  companyName,
  mailbox,
  onOpenChange,
  onSelectCandidate,
  onSendTest,
  open,
  roleTitle,
  step,
  stepNumber,
  test,
}: Readonly<{
  candidate: OutreachPreviewCandidate;
  candidates: readonly OutreachPreviewCandidate[];
  companyName: string;
  mailbox: string;
  onOpenChange: (open: boolean) => void;
  onSelectCandidate: (id: string) => void;
  onSendTest: () => void;
  open: boolean;
  roleTitle: string;
  step: OutreachStep;
  stepNumber: number;
  test: TestSendState;
}>) {
  const t = useTranslations("V2.Outreach.preview");
  const tPicker = useTranslations("V2.Outreach.picker");
  const tEditor = useTranslations("V2.Outreach.editor");
  const values: Record<OutreachVariable, string> = {
    first: candidate.firstName,
    full: candidate.name,
    candidateCompany: candidate.company,
    role: roleTitle,
    company: companyName,
    sender: sampleAccount.name,
    ai: candidate.personalisedLine,
  };
  const pending = test === "pending";
  const statusText = {
    idle: t("hint", { step: stepNumber }),
    pending: t("sending"),
    sent: t("sent", { email: sampleAccount.email }),
    failed: t("failed"),
  }[test];

  return (
    <V2Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      closeLabel={t("close")}
      footer={
        <V2PillButton size="compact" disabled={pending} onClick={onSendTest}>
          <MailIcon aria-hidden="true" />
          {pending ? t("sending") : t("send")}
        </V2PillButton>
      }
    >
      <dl className="flex flex-col gap-1">
        <dt className="font-semibold">{t("role")}</dt>
        <dd className="rounded-[0.625rem] border border-v2-border px-3 py-2.5">
          {tPicker("option", { role: roleTitle, company: companyName })}
        </dd>
      </dl>
      <CandidatePicker
        candidates={candidates}
        selectedId={candidate.id}
        onSelect={onSelectCandidate}
      />
      <div className="flex flex-col rounded-xl border border-v2-border">
        <dl className="flex flex-col gap-1 px-3.5 py-3 type-v2-small">
          <div className="flex flex-wrap gap-x-1.5 break-all">
            <dt className="text-v2-muted-foreground">{t("sentFrom")}</dt>
            <dd>{tEditor("sender", { name: sampleAccount.name, mailbox })}</dd>
          </div>
          <div className="flex flex-wrap gap-x-1.5 break-all">
            <dt className="text-v2-muted-foreground">{t("to")}</dt>
            <dd>
              {t("recipient", {
                name: candidate.name,
                email: candidate.maskedEmail,
              })}
            </dd>
          </div>
        </dl>
        <p className="border-y border-v2-border px-3.5 py-2.5 font-semibold break-words">
          {fillTemplate(step.subject, values)}
        </p>
        <div className="flex flex-col gap-3 px-3.5 py-3.5 leading-relaxed break-words">
          {step.body.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-wrap">
              {fillTemplate(paragraph, values)}
            </p>
          ))}
        </div>
      </div>
      <p
        role="status"
        className={cn(
          "type-v2-small",
          test === "failed" ? "text-v2-error" : "text-v2-muted-foreground",
        )}
      >
        {statusText}
      </p>
    </V2Modal>
  );
}
