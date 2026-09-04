"use client";

import { memo, useId, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { LinkIcon, ListIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type {
  CampaignBodyInline,
  CampaignBodyModel,
  CampaignBodyPhrase,
} from "@provena/domain";

/**
 * One step of the sequence: when it goes out, what it says, and — on the first
 * step alone — the subject the whole thread carries. `screens.md` SC7.
 *
 * The body is a `contenteditable` rather than a rich-text library, decided for
 * the slice and not reopened here. The server sanitiser is the safety net, so
 * this only has to be convenient: two buttons, a document made of the five tags
 * the policy keeps, and whatever a paste leaves behind normalised on the way
 * out rather than fought on the way in.
 */

/** The day field, the subject, and the body: where a refusal can land. */
export type SequenceStepField = "body" | "dayOffset" | "subject";

const fieldInputSuffixes: Readonly<Record<SequenceStepField, string>> =
  Object.freeze({
    body: "body",
    dayOffset: "day",
    subject: "subject",
  });

/**
 * The id of one field's input. Exported so a caller moving focus to a refused
 * field asks this module for the id rather than rebuilding it, which would let
 * the two drift apart silently.
 */
export function sequenceStepFieldInputId(
  idPrefix: string,
  field: SequenceStepField,
): string {
  return `${idPrefix}-${fieldInputSuffixes[field]}`;
}

function renderPhrases(nodes: readonly CampaignBodyPhrase[]): ReactNode {
  return nodes.map((node, index) =>
    node.kind === "break" ? (
      <br key={index} />
    ) : (
      <span key={index}>{node.text}</span>
    ),
  );
}

function renderInline(nodes: readonly CampaignBodyInline[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.kind === "break") return <br key={index} />;
    if (node.kind === "text") return <span key={index}>{node.text}</span>;
    return (
      <a key={index} href={node.href}>
        {renderPhrases(node.children)}
      </a>
    );
  });
}

/**
 * The stored copy, as elements. Nothing here assigns markup: the document model
 * crosses from the loader and becomes React children, which is what lets this
 * deployable keep the repository's ban on a runtime HTML parse.
 *
 * An empty body still renders one paragraph, because a browser told to edit an
 * empty element invents its own block and Chromium's is a `div`. Seeding a `p`
 * is what makes the blocks a CPL creates by pressing Enter paragraphs too.
 */
function renderBody(model: CampaignBodyModel): ReactNode {
  if (model.length === 0) {
    return (
      <p>
        <br />
      </p>
    );
  }

  return model.map((block, index) =>
    block.kind === "list" ? (
      <ul key={index}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{renderInline(item.children)}</li>
        ))}
      </ul>
    ) : (
      <p key={index}>{renderInline(block.children)}</p>
    ),
  );
}

/**
 * The editable document itself, rendered exactly once.
 *
 * React owns this subtree until the browser takes it over, and after that the
 * two must not both write to it: a re-render would reconcile React's memory of
 * the initial copy against a DOM the CPL has since typed into, and delete the
 * difference. The comparator therefore always reports the props equal, which is
 * the contract this component is for — everything that changes about a step
 * lives outside it.
 */
const SequenceBodyDocument = memo(
  function SequenceBodyDocument({
    bodyRef,
    id,
    initialBody,
    labelId,
    onInput,
  }: Readonly<{
    bodyRef: RefObject<HTMLDivElement | null>;
    id: string;
    initialBody: CampaignBodyModel;
    labelId: string;
    onInput: () => void;
  }>) {
    return (
      <div
        aria-labelledby={labelId}
        aria-multiline="true"
        className="min-h-32 rounded-md border bg-background px-3 py-2 text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none [&_a]:underline [&_li]:ml-4 [&_p]:my-1 [&_ul]:my-1 [&_ul]:list-disc"
        contentEditable
        id={id}
        onInput={onInput}
        ref={bodyRef}
        role="textbox"
        suppressContentEditableWarning
        tabIndex={0}
      >
        {renderBody(initialBody)}
      </div>
    );
  },
  () => true,
);

export function SequenceStepFields({
  bodyIssue,
  bodyRef,
  dayIssue,
  dayOffset,
  idPrefix,
  initialBody,
  onBodyInput,
  onDayOffsetChange,
  onInsertLink,
  onRemove,
  onSubjectChange,
  onToggleBulletList,
  position,
  removable,
  subject,
  subjectIssue,
}: Readonly<{
  bodyIssue: string | null;
  bodyRef: RefObject<HTMLDivElement | null>;
  dayIssue: string | null;
  dayOffset: string;
  idPrefix: string;
  /** Read once: after mount the browser owns the document, not React. */
  initialBody: CampaignBodyModel;
  onBodyInput: () => void;
  onDayOffsetChange: (value: string) => void;
  onInsertLink: () => void;
  onRemove: () => void;
  onSubjectChange: (value: string) => void;
  onToggleBulletList: () => void;
  /** The derived position, so the card is numbered the way a refusal is. */
  position: number;
  removable: boolean;
  /** The whole sequence's subject; only the first step may carry one. */
  subject: string;
  subjectIssue: string | null;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const labelId = useId();
  const dayId = sequenceStepFieldInputId(idPrefix, "dayOffset");
  const subjectId = sequenceStepFieldInputId(idPrefix, "subject");
  const bodyId = sequenceStepFieldInputId(idPrefix, "body");
  const isFirst = position === 1;

  return (
    <section
      aria-label={t("steps.stepLabel", { step: position })}
      className="flex flex-col gap-3 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldTitle>{t("steps.stepLabel", { step: position })}</FieldTitle>
        {removable ? (
          <Button onClick={onRemove} size="sm" type="button" variant="ghost">
            <Trash2Icon data-icon="inline-start" aria-hidden="true" />
            {t("editor.removeStep")}
          </Button>
        ) : null}
      </div>

      <Field>
        <FieldLabel htmlFor={dayId}>{t("editor.dayLabel")}</FieldLabel>
        <Input
          aria-describedby={`${dayId}-description`}
          aria-invalid={dayIssue !== null}
          className="max-w-32"
          id={dayId}
          inputMode="numeric"
          max={14}
          min={0}
          onChange={(event) => onDayOffsetChange(event.target.value)}
          step={1}
          type="number"
          value={dayOffset}
        />
        <FieldDescription id={`${dayId}-description`}>
          {dayIssue ?? t("editor.dayDescription")}
        </FieldDescription>
      </Field>

      {isFirst ? (
        <Field>
          <FieldLabel htmlFor={subjectId}>
            {t("editor.subjectLabel")}
          </FieldLabel>
          <Input
            aria-describedby={`${subjectId}-description`}
            aria-invalid={subjectIssue !== null}
            id={subjectId}
            maxLength={200}
            onChange={(event) => onSubjectChange(event.target.value)}
            type="text"
            value={subject}
          />
          <FieldDescription id={`${subjectId}-description`}>
            {subjectIssue ?? t("editor.subjectDescription")}
          </FieldDescription>
        </Field>
      ) : (
        <Field>
          <FieldTitle>{t("editor.subjectLabel")}</FieldTitle>
          {/* SC7. Visible without being editable: a follow-up replies on the
              first email's thread, so there is nothing here to decide. */}
          <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            {subject.trim() === ""
              ? t("editor.inheritedSubjectPending")
              : t("editor.inheritedSubject", { subject: subject.trim() })}
          </p>
          <FieldDescription>
            {t("editor.inheritedSubjectDescription")}
          </FieldDescription>
        </Field>
      )}

      <Field>
        <FieldLabel htmlFor={bodyId} id={labelId}>
          {t("editor.bodyLabel")}
        </FieldLabel>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label={t("editor.toolbarLabel")}
        >
          <Button
            onClick={onInsertLink}
            size="sm"
            type="button"
            variant="outline"
          >
            <LinkIcon data-icon="inline-start" aria-hidden="true" />
            {t("editor.toolbar.link")}
          </Button>
          <Button
            onClick={onToggleBulletList}
            size="sm"
            type="button"
            variant="outline"
          >
            <ListIcon data-icon="inline-start" aria-hidden="true" />
            {t("editor.toolbar.bulletList")}
          </Button>
        </div>
        <SequenceBodyDocument
          bodyRef={bodyRef}
          id={bodyId}
          initialBody={initialBody}
          labelId={labelId}
          onInput={onBodyInput}
        />
        <FieldDescription id={`${bodyId}-description`}>
          {bodyIssue ?? t("editor.bodyDescription")}
        </FieldDescription>
      </Field>
    </section>
  );
}
