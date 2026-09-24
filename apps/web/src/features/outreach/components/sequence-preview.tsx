"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { CircleAlertIcon, PenLineIcon } from "lucide-react";

import { campaignBodyClassName } from "./campaign-body-content";

import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  resolveCampaignBodyModel,
  resolveCampaignText,
  type CampaignPreviewContext,
  type CampaignPreviewSender,
  type CampaignPreviewVariableValues,
} from "@/features/outreach/sequence-preview-model";
import {
  composeSenderClosing,
  type CampaignBodyInline,
  type CampaignBodyModel,
  type CampaignBodyPhrase,
} from "@provena/domain";

/**
 * `screens.md` SC13-SC16. One step exactly as it will be received, for a
 * chosen mailbox.
 *
 * Three things about it are load-bearing.
 *
 * **Nothing here injects markup.** The body arrives as the document model —
 * parsed on the server for stored copy, read out of the editor's own document
 * for copy nobody has saved — and is mapped to elements here. There is no
 * `dangerouslySetInnerHTML` in this deployable and the colour policy reports
 * one as a violation, which is why the sanitiser returns a model beside its
 * canonical HTML in the first place.
 *
 * **The closing is composed, not typed.** It comes from `composeSenderClosing`
 * — the same function the send path will call — as plain text with a newline
 * in it, and is rendered as two greyed lines under a label saying Provena
 * added them. That labelling is what makes B12 self-enforcing: a CPL who
 * signed off by hand sees the duplicate immediately rather than being told a
 * rule.
 *
 * **Switching mailbox changes three things and no more:** the From line,
 * `{sender_first_name}`, and the closing. One body serves every mailbox
 * (B13, V1-OUT-37), so the picker exists to catch a sentence that is only true
 * from one seat — which is the check a CPL otherwise performs by hand.
 */

export type CampaignPreviewStep = Readonly<{
  /** The document model, already sanitised by whoever produced it. */
  body: CampaignBodyModel;
  /** Null while the day field holds something that is not a whole number. */
  dayOffset: number | null;
  key: string;
  position: number;
  /**
   * False when the editor's current document does not satisfy the policy, so
   * `body` is the last copy that did. The save is where a CPL is told why.
   */
  renderable: boolean;
  /** The whole sequence's subject; the follow-ups show it as a reply. */
  subject: string;
}>;

function PreviewPhrases({
  nodes,
}: Readonly<{ nodes: readonly CampaignBodyPhrase[] }>): ReactNode {
  return nodes.map((node, index) =>
    node.kind === "break" ? <br key={index} /> : node.text,
  );
}

function PreviewInlines({
  nodes,
}: Readonly<{ nodes: readonly CampaignBodyInline[] }>): ReactNode {
  return nodes.map((node, index) => {
    if (node.kind === "break") return <br key={index} />;
    if (node.kind === "text") return node.text;
    return (
      // Live, because SC13 is the state in which a CPL checks that the link
      // they wrote goes where they meant. Opening in a new tab keeps the
      // editor, and its unsaved copy, where it was.
      <a
        className="underline underline-offset-2"
        href={node.href}
        key={index}
        rel="noreferrer"
        target="_blank"
      >
        <PreviewPhrases nodes={node.children} />
      </a>
    );
  });
}

/** The body as elements. The one mapping from model to DOM in the preview. */
function PreviewBody({
  model,
}: Readonly<{ model: CampaignBodyModel }>): ReactNode {
  return model.map((block, index) =>
    block.kind === "list" ? (
      <ul key={index}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>
            <PreviewInlines nodes={item.children} />
          </li>
        ))}
      </ul>
    ) : (
      <p key={index}>
        <PreviewInlines nodes={block.children} />
      </p>
    ),
  );
}

function PreviewHeaderRow({
  label,
  value,
}: Readonly<{ label: string; value: string }>) {
  return (
    <>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm wrap-anywhere">{value}</dd>
    </>
  );
}

function PreviewEmail({
  closing,
  sender,
  step,
  values,
}: Readonly<{
  closing: string;
  sender: CampaignPreviewSender;
  step: CampaignPreviewStep;
  values: CampaignPreviewVariableValues;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const trimmedSubject = step.subject.trim();
  const resolvedSubject =
    trimmedSubject === "" ? null : resolveCampaignText(trimmedSubject, values);

  let subjectValue: string;
  if (step.position === 1) {
    subjectValue = resolvedSubject ?? t("preview.subjectPending");
  } else {
    subjectValue =
      resolvedSubject === null
        ? t("preview.replySubjectPending")
        : t("preview.replySubject", { subject: resolvedSubject });
  }

  const model = resolveCampaignBodyModel(step.body, values);

  return (
    <article
      aria-label={t("preview.emailLabel", { step: step.position })}
      className="flex flex-col gap-3 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-medium">
          {t("steps.stepLabel", { step: step.position })}
        </span>
        {step.dayOffset === null ? null : (
          <span className="text-xs text-muted-foreground">
            {t("preview.day", { day: step.dayOffset })}
          </span>
        )}
      </div>

      <dl className="grid grid-cols-1 items-baseline gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        <PreviewHeaderRow
          label={t("preview.from")}
          value={t("preview.senderLine", {
            address: sender.email,
            name: `${sender.firstName} ${sender.lastName}`,
          })}
        />
        <PreviewHeaderRow
          label={t("preview.to")}
          value={t("preview.sampleRecipient")}
        />
        <PreviewHeaderRow label={t("preview.subject")} value={subjectValue} />
      </dl>

      {step.renderable ? null : (
        <p className="text-xs text-muted-foreground">
          {t("preview.unrenderable")}
        </p>
      )}

      {/* Named, so the message itself is one thing to jump to past the
          headers — and so "the body did not change" is assertable against the
          words alone rather than against the composed closing beneath them. */}
      <section
        aria-label={t("preview.bodyLabel", { step: step.position })}
        className={`text-sm ${campaignBodyClassName}`}
      >
        {model.length === 0 ? (
          <p className="text-muted-foreground">{t("preview.emptyBody")}</p>
        ) : (
          <PreviewBody model={model} />
        )}
      </section>

      {/* Greyed and labelled, because it is composed rather than typed. */}
      <div className="flex flex-col gap-1 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          {t("preview.closingLabel")}
        </p>
        {closing.split("\n").map((line, index) => (
          <p className="text-sm text-muted-foreground" key={index}>
            {line}
          </p>
        ))}
      </div>
    </article>
  );
}

export function SequencePreview({
  context,
  steps,
  unsaved,
}: Readonly<{
  context: CampaignPreviewContext;
  steps: readonly CampaignPreviewStep[];
  /** SC16: the editor is dirty, so this is copy nobody has stored. */
  unsaved: boolean;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const titleId = useId();
  const senderFieldId = useId();
  const [selectedSenderId, setSelectedSenderId] = useState<string | null>(null);

  // F2. With no mailbox yet a placeholder stands in, so warm-up is not a
  // period in which the copy cannot be read. Its names are obviously not a
  // person's, and the note beside it says so rather than relying on that.
  const placeholder = context.senders.length === 0;
  const placeholderSender: CampaignPreviewSender = Object.freeze({
    email: t("preview.placeholderAddress"),
    firstName: t("preview.placeholderFirstName"),
    id: "placeholder",
    lastName: t("preview.placeholderLastName"),
    title: t("preview.placeholderTitle"),
  });

  const sender =
    context.senders.find((entry) => entry.id === selectedSenderId) ??
    context.senders[0] ??
    placeholderSender;

  const values: CampaignPreviewVariableValues = Object.freeze({
    "{company_name}": context.companyName,
    // F1. A fixed, obviously-sample value: every candidate receives their own,
    // and a preview that showed a plausible name would read as a real one.
    "{first_name}": t("preview.sampleFirstName"),
    "{role_title}": context.roleTitle,
    "{sender_first_name}": sender.firstName,
    "{sender_title}": sender.title,
  });

  const closing = composeSenderClosing({
    companyName: context.companyName,
    firstName: sender.firstName,
    lastName: sender.lastName,
    title: sender.title,
  });

  const hasFollowUp = steps.some((step) => step.position > 1);

  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-3 rounded-md border bg-muted/30 p-3 wrap-anywhere"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium" id={titleId}>
          {t("preview.title")}
        </h3>
        {unsaved ? (
          <Badge
            className="h-auto min-h-5 max-w-full whitespace-normal"
            variant="warning"
          >
            <PenLineIcon aria-hidden="true" data-icon="inline-start" />
            {t("preview.unsavedMarker")}
          </Badge>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground">
        {t("preview.description")}
      </p>

      {placeholder ? (
        <div className="flex flex-col gap-1">
          <Badge
            className="h-auto min-h-5 max-w-full whitespace-normal"
            variant="warning"
          >
            <CircleAlertIcon aria-hidden="true" data-icon="inline-start" />
            {t("preview.placeholderBadge")}
          </Badge>
          <p className="text-xs text-muted-foreground">
            {t("preview.placeholderNote")}
          </p>
        </div>
      ) : (
        // SC14. A picker across the Role's up-to-three mailboxes, and one that
        // shows them all at once: switching is how a CPL catches a sentence
        // that is only true from one seat, so the cost of a switch is the
        // control's whole value. A combined strip is the thing that stays
        // rejected — per-sender copy later would make it the wrong control.
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground" id={senderFieldId}>
            {t("preview.senderLabel")}
          </p>
          <ToggleGroup
            aria-labelledby={senderFieldId}
            className="flex-wrap"
            onValueChange={(value) => {
              // Pressing the pressed item would otherwise empty the group, and
              // an email has to be from someone.
              const [next] = value;
              if (next !== undefined) setSelectedSenderId(next);
            }}
            size="sm"
            value={[sender.id]}
            variant="outline"
          >
            {context.senders.map((entry) => (
              <ToggleGroupItem
                className="h-auto min-h-7 max-w-full whitespace-normal"
                key={entry.id}
                value={entry.id}
              >
                {t("preview.senderOption", {
                  name: `${entry.firstName} ${entry.lastName}`,
                  title: entry.title,
                })}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}

      {steps.map((step) => (
        <PreviewEmail
          closing={closing}
          key={step.key}
          sender={sender}
          step={step}
          values={values}
        />
      ))}

      <p className="text-xs text-muted-foreground">
        {t("preview.closingNote")}
      </p>

      {hasFollowUp ? (
        <p className="text-xs text-muted-foreground">
          {t("preview.replyNote")}
        </p>
      ) : null}
    </section>
  );
}
