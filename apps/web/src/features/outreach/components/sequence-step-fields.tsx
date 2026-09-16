"use client";

import { memo, useEffect, useId, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

import {
  Building2Icon,
  FileTextIcon,
  LinkIcon,
  ListIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  campaignBodyClassName,
  campaignBodyContent,
  campaignDraftBodyContent,
} from "@/features/outreach/components/campaign-body-content";
import type { CampaignSequenceLinkInsertsView } from "@/features/outreach/sequence-view-model";
import type { CampaignBodyModel, CampaignSourceNode } from "@provena/domain";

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
    descriptionId,
    id,
    initialBody,
    initialSource,
    labelId,
    onInput,
  }: Readonly<{
    bodyRef: RefObject<HTMLDivElement | null>;
    descriptionId: string;
    id: string;
    initialBody: CampaignBodyModel;
    initialSource?: readonly CampaignSourceNode[] | undefined;
    labelId: string;
    onInput: () => void;
  }>) {
    return (
      <div
        aria-describedby={descriptionId}
        aria-labelledby={labelId}
        aria-multiline="true"
        className={`min-h-32 rounded-md border bg-background px-3 py-2 text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none ${campaignBodyClassName}`}
        contentEditable
        id={id}
        onInput={onInput}
        ref={bodyRef}
        role="textbox"
        suppressContentEditableWarning
        tabIndex={0}
      >
        {initialSource === undefined
          ? campaignBodyContent(initialBody)
          : campaignDraftBodyContent(initialSource)}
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
  initialSource,
  linkInserts,
  onBodyInput,
  onDayOffsetChange,
  onInsertHref,
  onInsertLink,
  onRemove,
  onSubjectChange,
  onToggleBulletList,
  position,
  redraft,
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
  initialSource?: readonly CampaignSourceNode[] | undefined;
  /**
   * SC9. Each address is already an `href` the copy policy accepts, so a null
   * is a control that is not rendered rather than one that inserts nothing.
   */
  linkInserts: CampaignSequenceLinkInsertsView;
  onBodyInput: () => void;
  onDayOffsetChange: (value: string) => void;
  onInsertHref: (href: string) => void;
  onInsertLink: () => void;
  onRemove: () => void;
  onSubjectChange: (value: string) => void;
  onToggleBulletList: () => void;
  /** The derived position, so the card is numbered the way a refusal is. */
  position: number;
  /**
   * `screens.md` SC7. The step's own redraft action, passed as a slot so these
   * fields stay presentational and never reach a Server Action themselves.
   */
  redraft: ReactNode;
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
  // Read out of the object so each stays narrowed inside the handler that
  // inserts it; a property access would widen back to `string | null` there.
  const { companyDomainHref, jobDescriptionHref } = linkInserts;

  // React never reconciles this browser-owned document after mount. Keep its
  // dynamic validation attributes in sync imperatively for the same reason,
  // so a server refusal is announced without risking the CPL's edited DOM.
  useEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;
    body.setAttribute("aria-describedby", `${bodyId}-description`);
    if (bodyIssue === null) body.removeAttribute("aria-invalid");
    else body.setAttribute("aria-invalid", "true");
  }, [bodyId, bodyIssue, bodyRef]);

  return (
    <section
      aria-label={t("steps.stepLabel", { step: position })}
      className="flex flex-col gap-3 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldTitle>{t("steps.stepLabel", { step: position })}</FieldTitle>
        <div className="flex flex-wrap items-center gap-2">
          {redraft}
          {removable ? (
            <Button onClick={onRemove} size="sm" type="button" variant="ghost">
              <Trash2Icon data-icon="inline-start" aria-hidden="true" />
              {t("editor.removeStep")}
            </Button>
          ) : null}
        </div>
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
          {/* SC9. The two addresses a CPL would otherwise leave the editor to
              find. Each is absent rather than disabled when the Role or the
              Company has no such address: there is nothing to explain, and a
              disabled control would imply there is. */}
          {jobDescriptionHref === null ? null : (
            <Button
              onClick={() => onInsertHref(jobDescriptionHref)}
              size="sm"
              type="button"
              variant="outline"
            >
              <FileTextIcon data-icon="inline-start" aria-hidden="true" />
              {t("editor.toolbar.jobDescription")}
            </Button>
          )}
          {companyDomainHref === null ? null : (
            <Button
              onClick={() => onInsertHref(companyDomainHref)}
              size="sm"
              type="button"
              variant="outline"
            >
              <Building2Icon data-icon="inline-start" aria-hidden="true" />
              {t("editor.toolbar.companyWebsite")}
            </Button>
          )}
        </div>
        <SequenceBodyDocument
          bodyRef={bodyRef}
          descriptionId={`${bodyId}-description`}
          id={bodyId}
          initialBody={initialBody}
          initialSource={initialSource}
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
