"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import {
  CheckCircle2Icon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  SequencePreview,
  type CampaignPreviewStep,
} from "@/features/outreach/components/sequence-preview";
import {
  RedraftDialog,
  RedraftTrigger,
} from "@/features/outreach/components/sequence-draft-controls";
import {
  SequenceStepFields,
  sequenceStepFieldInputId,
  type SequenceStepField,
} from "@/features/outreach/components/sequence-step-fields";
import { resumeCampaignAction } from "@/features/outreach/campaign-review-actions";
import { RetickReviewDialog } from "@/features/outreach/components/retick-review-dialog";
import {
  useSequenceDraftStore,
  useSequenceDraftUnavailable,
  type SequenceBodyDraft,
  type SequenceDraft,
} from "@/features/outreach/sequence-drafts";
import { UnsavedSequenceNavigation } from "@/features/outreach/components/unsaved-sequence-navigation";
import { idleCampaignReviewState } from "@/features/outreach/campaign-review-action-state";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability";
import type { CampaignPreviewContext } from "@/features/outreach/sequence-preview-model";
import {
  idleSequenceMutationState,
  type SequenceMutationState,
} from "@/features/outreach/sequence-action-state";
import { saveCampaignSequenceAction } from "@/features/outreach/sequence-actions";
import type { CampaignSequenceView } from "@/features/outreach/sequence-view-model";
import {
  normalizeCampaignBody,
  serializeEditorMarkup,
  toSourceNodes,
} from "@/lib/campaign-copy/normalise";
import { sanitizeCampaignBodyTree } from "@provena/domain";
import type {
  CampaignBodyModel,
  CampaignCopyRefusal,
  CampaignSequenceRefusal,
  CampaignSequenceDiffStep,
} from "@provena/domain";
import {
  campaignBodyMaximumCharacters,
  campaignMaximumDayOffset,
  campaignMaximumStepCount,
  campaignMinimumStepCount,
  campaignSubjectMaximumCharacters,
} from "@provena/domain";

/**
 * `screens.md` SC4 and SC7-SC12. Where a CPL writes the two or three emails.
 *
 * The whole sequence carries one subject, because only the first email does and
 * the follow-ups reply on its thread: holding it per step would let a CPL move
 * a day offset and silently lose the subject to a step that may not have one.
 *
 * Nothing here decides whether copy may be stored. The bodies are posted as the
 * markup the editor's document serialises to and the server sanitises them, so
 * the refusals a CPL reads are the ones the database would have enforced rather
 * than a second opinion that could drift from it.
 */

const dayOffsetPattern = /^\d{1,3}$/u;

type EditorStep = Readonly<{
  /**
   * Created with the step rather than looked up while rendering, because the
   * document it points at is mounted once and never reconciled again: the ref
   * has to be the same object for the life of the step.
   */
  bodyRef: RefObject<HTMLDivElement | null>;
  /** Read once, at mount; after that the browser owns the document. */
  initialBody: CampaignBodyModel;
  restoredBody?: SequenceBodyDraft | undefined;
  /** Stable for the life of a step, so its document is never re-rendered. */
  key: string;
}>;

function newEditorStep(
  key: string,
  initialBody: CampaignBodyModel,
  restoredBody?: SequenceBodyDraft,
): EditorStep {
  return Object.freeze({
    bodyRef: { current: null },
    initialBody,
    key,
    restoredBody,
  });
}

/** One step as the form posts it, before the server sanitises anything. */
type PostedStep = Readonly<{
  body: string;
  dayOffset: number;
  subject: string;
}>;

function parsePostedSteps(
  value: FormDataEntryValue | null,
): readonly PostedStep[] | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    const steps: PostedStep[] = [];
    for (const entry of parsed) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        !("body" in entry) ||
        !("dayOffset" in entry) ||
        !("subject" in entry) ||
        typeof entry.body !== "string" ||
        typeof entry.dayOffset !== "number" ||
        typeof entry.subject !== "string"
      ) {
        return null;
      }
      steps.push({
        body: entry.body,
        dayOffset: entry.dayOffset,
        subject: entry.subject,
      });
    }
    return steps;
  } catch {
    return null;
  }
}

type ResumeReview = Readonly<{
  fields: Readonly<Record<string, string>>;
  currentSteps: readonly CampaignSequenceDiffStep[] | null;
  reviewedSteps: readonly CampaignSequenceDiffStep[] | null;
}>;

type PositionedEditorStep = Readonly<{
  dayOffset: string;
  position: number;
  step: EditorStep;
}>;

/**
 * Rank by day offset, ties broken by the order the CPL added them. This is
 * `deriveCampaignStepPositions`, which the refusals are numbered against; the
 * cards must be numbered the same way or a refusal naming step 2 would point
 * at a different card than the one the server refused.
 */
function positionSteps(
  steps: readonly EditorStep[],
  dayOffsets: Readonly<Record<string, string>>,
): readonly PositionedEditorStep[] {
  return steps
    .map((step, index) => ({
      day: Number.parseInt(dayOffsets[step.key] ?? "", 10),
      index,
      step,
    }))
    .sort(
      (left, right) =>
        (Number.isNaN(left.day) ? Number.MAX_SAFE_INTEGER : left.day) -
          (Number.isNaN(right.day) ? Number.MAX_SAFE_INTEGER : right.day) ||
        left.index - right.index,
    )
    .map(({ step }, rank) =>
      Object.freeze({
        dayOffset: dayOffsets[step.key] ?? "",
        position: rank + 1,
        step,
      }),
    );
}

function SaveButton({ disabled }: Readonly<{ disabled: boolean }>) {
  const t = useTranslations("Product.Outreach.sequence");
  const { pending } = useFormStatus();

  return (
    <Button disabled={disabled || pending} type="submit">
      {pending ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
          data-icon="inline-start"
        />
      ) : (
        <SaveIcon aria-hidden="true" data-icon="inline-start" />
      )}
      {pending ? t("editor.savePending") : t("editor.save")}
    </Button>
  );
}

/**
 * `screens.md`'s paused card. Resume lives here so that finishing the edit
 * finishes the job, and the primary action is two commands rather than one:
 * the ordinary save, then the resume that carries the attestation. Saving
 * while paused is already legal on its own -- it moves the current version and
 * leaves the launched one alone -- which is why no third command exists.
 */
function ResumeButtons({
  resumeDisabled,
  saveDisabled,
  onResume,
  onSaveOnly,
  buttonRef,
}: Readonly<{
  resumeDisabled: boolean;
  saveDisabled: boolean;
  onResume: () => void;
  onSaveOnly: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const { pending } = useFormStatus();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={resumeDisabled || pending}
        onClick={onResume}
        ref={buttonRef}
        type="button"
      >
        {pending ? (
          <LoaderCircleIcon
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
            data-icon="inline-start"
          />
        ) : (
          <PlayIcon aria-hidden="true" data-icon="inline-start" />
        )}
        {pending ? t("resume.pending") : t("resume.saveAndResume")}
      </Button>
      <Button
        disabled={saveDisabled || pending}
        onClick={onSaveOnly}
        type="submit"
        variant="outline"
      >
        <SaveIcon aria-hidden="true" data-icon="inline-start" />
        {t("resume.saveOnly")}
      </Button>
    </div>
  );
}

/**
 * The refusals with nowhere to point, plus the two outcomes a save can succeed
 * with. Everything that names a step is shown on that step's field instead,
 * because SC10 exists so a CPL does not have to hunt through three emails.
 */
function SequenceFeedback({
  id,
  state,
}: Readonly<{ id: string; state: SequenceMutationState }>) {
  const t = useTranslations("Product.Outreach.sequence");

  if (state.status === "success" || state.status === "resumed") {
    return (
      <Alert aria-live="polite" id={id} role="status" variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertDescription>
          {state.status === "resumed"
            ? t("resume.feedback.resumed", { version: state.versionNumber })
            : state.code === "unchanged"
              ? t("editor.feedback.unchanged")
              : t("editor.feedback.saved", { version: state.versionNumber })}
        </AlertDescription>
      </Alert>
    );
  }
  if (state.status === "resume-error") {
    return (
      <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("resume.feedback.refusedTitle")}</AlertTitle>
        <AlertDescription>
          {t(`review.feedback.${state.code}` as const)}
        </AlertDescription>
      </Alert>
    );
  }
  if (state.status !== "error") return null;

  let message: string;
  switch (state.code) {
    case "conflict":
      message =
        state.authorName === null
          ? t("refusals.conflictUnattributed")
          : t("refusals.conflict", { author: state.authorName });
      break;
    case "campaign-locked":
      message = t("editor.feedback.campaignLocked");
      break;
    case "role-brain-not-approved":
      message = t("editor.feedback.roleBrainNotApproved");
      break;
    case "not-found":
      message = t("editor.feedback.notFound");
      break;
    case "unavailable":
      message = t("editor.feedback.unavailable");
      break;
    case "refused": {
      const stepCount = state.shapeRefusals.find(
        (refusal) => refusal.code === "step_count_refused",
      );
      if (stepCount === undefined) return null;
      message = t("refusals.stepCount", {
        count: stepCount.stepCount,
        maximum: campaignMaximumStepCount,
        minimum: campaignMinimumStepCount,
      });
      break;
    }
    default:
      message = t("editor.feedback.invalidRequest");
      break;
  }

  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("editor.feedback.refusedTitle")}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

/**
 * Put the caret at the end of a node, so a toolbar action a CPL takes mid-word
 * leaves them somewhere sensible to keep typing.
 */
function placeCaretAtEnd(node: Node): void {
  const selection = window.getSelection();
  if (selection === null) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** The block the caret is in: the editor's own child, not a nested element. */
function blockContaining(editor: HTMLElement, node: Node): HTMLElement | null {
  let candidate: Node | null = node;
  while (candidate !== null && candidate.parentNode !== editor) {
    candidate = candidate.parentNode;
  }
  return candidate instanceof HTMLElement ? candidate : null;
}

function toggleBulletList(editor: HTMLElement): void {
  const selection = window.getSelection();
  const anchor = selection?.anchorNode ?? null;
  if (anchor === null || !editor.contains(anchor)) return;
  const block = blockContaining(editor, anchor);
  if (block === null) return;

  if (block.localName === "ul") {
    const paragraphs = Array.from(block.children, (item) => {
      const paragraph = document.createElement("p");
      paragraph.append(...item.childNodes);
      return paragraph;
    });
    if (paragraphs.length === 0) return;
    block.replaceWith(...paragraphs);
    placeCaretAtEnd(paragraphs[paragraphs.length - 1]!);
    return;
  }

  const list = document.createElement("ul");
  const item = document.createElement("li");
  item.append(...block.childNodes);
  list.append(item);
  block.replaceWith(list);
  placeCaretAtEnd(item);
}

function insertLink(range: Range, href: string): void {
  const anchor = document.createElement("a");
  anchor.setAttribute("href", href);
  if (range.collapsed) {
    anchor.append(document.createTextNode(href));
  } else {
    anchor.append(range.extractContents());
  }
  range.insertNode(anchor);
  placeCaretAtEnd(anchor);
}

/**
 * One step's copy as the preview can render it. The model is kept beside the
 * markup rather than derived from it, because deriving it would mean a second
 * parse and this deployable has no parser; `normalizeCampaignBody` already
 * produces both from the one walk of the editor's document.
 */
type BodyPreview = Readonly<{
  model: CampaignBodyModel;
  /** False when the document does not satisfy the policy, so `model` is stale. */
  renderable: boolean;
}>;

export function SequenceEditor({
  onDirtyChange,
  preview,
  runtimeAvailable = campaignReleaseRuntimeAvailable,
  view,
}: Readonly<{
  onDirtyChange?: (dirty: boolean) => void;
  preview: CampaignPreviewContext;
  /** Test seam until the reviewed release runtime is deployed. */
  runtimeAvailable?: boolean;
  view: CampaignSequenceView;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const fieldId = useId();
  const feedbackId = useId();
  const draftStore = useSequenceDraftStore();
  const draftUnavailable = useSequenceDraftUnavailable(view.campaignId);
  const [restoredDraft] = useState(
    () => draftStore?.read(view.campaignId) ?? null,
  );
  const editedBodies = useRef(new Set<string>());
  const storedSteps = view.currentVersion?.steps ?? [];
  // What a redraft is measured against: the stored version's shape, not the
  // one on screen. The agent rewrites what is saved.
  const storedStepCount = storedSteps.length;
  const storedDayOffsets = storedSteps.map((step) => step.dayOffset);
  const defaultDayOffsets = [0, 3, 7] as const;
  const defaultStepKey = (index: number) => `${fieldId}-new-step-${index + 1}`;

  const [steps, setSteps] = useState<readonly EditorStep[]>(() =>
    restoredDraft !== null
      ? restoredDraft.steps.map((step) =>
          newEditorStep(
            step.key,
            step.initialBody,
            restoredDraft.bodies[step.key],
          ),
        )
      : storedSteps.length >= campaignMinimumStepCount
        ? storedSteps.map((step) => newEditorStep(step.id, step.body))
        : defaultDayOffsets.map((_, index) =>
            newEditorStep(defaultStepKey(index), Object.freeze([])),
          ),
  );
  const [dayOffsets, setDayOffsets] = useState<
    Readonly<Record<string, string>>
  >(
    () =>
      restoredDraft?.dayOffsets ??
      (storedSteps.length >= campaignMinimumStepCount
        ? Object.fromEntries(
            storedSteps.map((step) => [step.id, String(step.dayOffset)]),
          )
        : Object.fromEntries(
            defaultDayOffsets.map((offset, index) => [
              defaultStepKey(index),
              String(offset),
            ]),
          )),
  );
  const [subject, setSubject] = useState<string>(
    () =>
      restoredDraft?.subject ??
      storedSteps.find((step) => step.position === 1)?.subject ??
      "",
  );
  const [bodyMarkup, setBodyMarkup] = useState<
    Readonly<Record<string, string>>
  >(() =>
    Object.fromEntries(
      Object.entries(restoredDraft?.bodies ?? {}).map(([key, body]) => [
        key,
        body.markup,
      ]),
    ),
  );
  const [bodyDrafts, setBodyDrafts] = useState<
    Readonly<Record<string, SequenceBodyDraft>>
  >(restoredDraft?.bodies ?? {});
  // Keyed by step, and absent until a CPL types: a body nobody has touched
  // previews from the copy it was mounted with, which is what was stored.
  const [bodyPreviews, setBodyPreviews] = useState<
    Readonly<Record<string, BodyPreview>>
  >(restoredDraft?.previews ?? {});
  // The server's refusals describe one exact submission. Keeping that payload
  // lets an edited field retire only its own stale refusal while unrelated
  // errors remain visible.
  const [submittedSteps, setSubmittedSteps] = useState<
    readonly PostedStep[] | null
  >(null);
  const [dirty, setDirty] = useState(restoredDraft !== null);
  // The route can receive a new immutable version while this Client Component
  // stays mounted. Keep the optimistic-concurrency operands paired with the
  // copy actually in the editor; a dirty editor must conflict rather than
  // silently submitting old copy against a newly refreshed pointer.
  const [loadedVersionId, setLoadedVersionId] = useState(
    restoredDraft === null ? view.currentVersionId : restoredDraft.versionId,
  );
  const [loadedCampaignLockVersion, setLoadedCampaignLockVersion] = useState(
    restoredDraft === null
      ? view.campaignLockVersion
      : restoredDraft.lockVersion,
  );
  const [linkStepKey, setLinkStepKey] = useState<string | null>(null);
  // One dialog for the whole editor rather than one per step: a mounted dialog
  // is a focus trap, and three of them fight the editor for the focus it moves
  // to the step a refusal names.
  const [redraftStepPosition, setRedraftStepPosition] = useState<number | null>(
    null,
  );
  const [linkHref, setLinkHref] = useState("");
  const savedRange = useRef<Range | null>(null);
  const resumeButtonRef = useRef<HTMLButtonElement>(null);
  const [resumeReview, setResumeReview] = useState<ResumeReview | null>(null);
  // One key per submission. A save that refused never claims it, and a save
  // that landed answers a repeat with the version it wrote rather than a
  // second one, so the key is replaced once each attempt has come back.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => {
      if (dirty) onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange]);

  useLayoutEffect(() => {
    editedBodies.current.clear();
  }, [loadedVersionId]);

  const draftSnapshot = useRef<SequenceDraft | null>(null);
  useLayoutEffect(() => {
    draftSnapshot.current = {
      steps: steps.map(({ key, initialBody }) => ({ key, initialBody })),
      subject,
      dayOffsets,
      bodies: bodyDrafts,
      previews: bodyPreviews,
      versionId: loadedVersionId,
      lockVersion: loadedCampaignLockVersion,
    };
  }, [
    draftStore,
    view.campaignId,
    dirty,
    steps,
    subject,
    dayOffsets,
    bodyDrafts,
    bodyPreviews,
    loadedVersionId,
    loadedCampaignLockVersion,
  ]);

  const retainDraft = useCallback(
    (update: (current: SequenceDraft) => SequenceDraft) => {
      const current = draftSnapshot.current;
      if (current === null) return;
      const next = update(current);
      draftSnapshot.current = next;
      draftStore?.write(view.campaignId, next);
    },
    [draftStore, view.campaignId],
  );

  // A restore, agent completion, or another clean save changes the immutable
  // current-version pointer. Next's route refresh deliberately preserves
  // Client Component state, so adjust a clean editor before committing this
  // render. A dirty editor stays pinned to its original version and lock.
  if (!dirty && view.currentVersionId !== loadedVersionId) {
    const refreshedSteps = view.currentVersion?.steps ?? [];
    const refreshedDefaults = defaultDayOffsets.map(
      (_, index) => `${fieldId}-new-step-${index + 1}`,
    );
    setSteps(
      refreshedSteps.length >= campaignMinimumStepCount
        ? refreshedSteps.map((step) => newEditorStep(step.id, step.body))
        : refreshedDefaults.map((key) => newEditorStep(key, Object.freeze([]))),
    );
    setDayOffsets(
      refreshedSteps.length >= campaignMinimumStepCount
        ? Object.fromEntries(
            refreshedSteps.map((step) => [step.id, String(step.dayOffset)]),
          )
        : Object.fromEntries(
            defaultDayOffsets.map((offset, index) => [
              refreshedDefaults[index]!,
              String(offset),
            ]),
          ),
    );
    setSubject(
      refreshedSteps.find((step) => step.position === 1)?.subject ?? "",
    );
    setBodyMarkup({});
    setBodyDrafts({});
    setBodyPreviews({});
    setSubmittedSteps(null);
    setLoadedVersionId(view.currentVersionId);
    setLoadedCampaignLockVersion(view.campaignLockVersion);
  } else if (
    !dirty &&
    view.currentVersionId === loadedVersionId &&
    view.campaignLockVersion !== loadedCampaignLockVersion
  ) {
    // Client review moves the campaign lock without creating a copy version.
    // A clean editor can safely adopt that lock; otherwise its next save would
    // conflict with the review action performed from this same card.
    setLoadedCampaignLockVersion(view.campaignLockVersion);
  }

  /**
   * Read one step's document. The canonical form is posted when the browser
   * can produce one and the document's own markup when it cannot, because a
   * body the policy refuses has no canonical form and the refusal a CPL reads
   * has to be the server's rather than this one.
   */
  const readBody = useCallback((step: EditorStep): string => {
    if (step.restoredBody !== undefined && !editedBodies.current.has(step.key))
      return step.restoredBody.markup;
    const element = step.bodyRef.current;
    if (element === null) return "";
    const normalized = normalizeCampaignBody(element);
    return normalized.ok ? normalized.html : serializeEditorMarkup(element);
  }, []);

  /**
   * Take one step's copy for the form and for the preview in the same walk.
   *
   * A document the policy refuses has no canonical form and no model, so the
   * preview keeps the last copy that had one and says so; the refusal itself
   * is the server's to phrase, on save, against the field at fault.
   */
  const captureBody = useCallback(
    (step: EditorStep): void => {
      const element = step.bodyRef.current;
      if (element === null) return;
      const normalized = normalizeCampaignBody(element);
      editedBodies.current.add(step.key);
      retainDraft((current) => ({
        ...current,
        bodies: {
          ...current.bodies,
          [step.key]: {
            source: toSourceNodes(element.childNodes),
            markup: normalized.ok
              ? normalized.html
              : serializeEditorMarkup(element),
          },
        },
        previews: {
          ...current.previews,
          [step.key]: {
            model: normalized.ok
              ? normalized.model
              : (current.previews[step.key]?.model ?? step.initialBody),
            renderable: normalized.ok,
          },
        },
      }));
      setBodyDrafts((current) => ({
        ...current,
        [step.key]: {
          source: toSourceNodes(element.childNodes),
          markup: normalized.ok
            ? normalized.html
            : serializeEditorMarkup(element),
        },
      }));

      setBodyMarkup((current) => ({
        ...current,
        [step.key]: normalized.ok
          ? normalized.html
          : serializeEditorMarkup(element),
      }));
      setBodyPreviews((current) => ({
        ...current,
        [step.key]: Object.freeze({
          model: normalized.ok
            ? normalized.model
            : (current[step.key]?.model ?? step.initialBody),
          renderable: normalized.ok,
        }),
      }));
      setDirty(true);
    },
    [retainDraft],
  );

  const positioned = positionSteps(steps, dayOffsets);
  const dayOffsetsValid = positioned.every((entry) =>
    dayOffsetPattern.test(entry.dayOffset.trim()),
  );

  function stepPayloadFrom(
    body: (step: EditorStep) => string,
  ): readonly PostedStep[] {
    return positioned.map((entry) => ({
      body: body(entry.step),
      dayOffset: Number.parseInt(entry.dayOffset.trim(), 10),
      subject: entry.position === 1 ? subject : "",
    }));
  }

  function readStepPayload(): readonly PostedStep[] {
    return stepPayloadFrom(readBody);
  }

  function reviewBeforeResume(): void {
    const captured = positioned.map((entry) => {
      const element = entry.step.bodyRef.current;
      const normalized =
        entry.step.restoredBody !== undefined &&
        !editedBodies.current.has(entry.step.key)
          ? sanitizeCampaignBodyTree(entry.step.restoredBody.source)
          : element === null
            ? null
            : normalizeCampaignBody(element);
      return {
        body: readBody(entry.step),
        model: normalized?.ok ? normalized.model : null,
        dayOffset: Number.parseInt(entry.dayOffset.trim(), 10),
        subject: entry.position === 1 ? subject : "",
      };
    });
    const proposed: CampaignSequenceDiffStep[] = [];
    for (const step of captured) {
      if (step.model === null) break;
      proposed.push({
        body: step.model,
        dayOffset: step.dayOffset,
        subject: step.subject || null,
      });
    }
    const review = view.clientReview;
    setResumeReview({
      fields: {
        roleId: view.roleId,
        currentVersionId: loadedVersionId ?? "",
        lockVersion: loadedCampaignLockVersion ?? "",
        idempotencyKey,
        intent: "resume",
        steps: JSON.stringify(
          captured.map(({ body, dayOffset, subject: stepSubject }) => ({
            body,
            dayOffset,
            subject: stepSubject,
          })),
        ),
      },
      currentSteps: proposed.length === captured.length ? proposed : null,
      reviewedSteps:
        review.kind === "current"
          ? (view.currentVersion?.steps ?? null)
          : review.kind === "stale"
            ? (review.reviewedVersion?.steps ?? null)
            : null,
    });
  }

  const stepPayload = stepPayloadFrom((step) => bodyMarkup[step.key] ?? "");

  // The preview reads the copy in front of the CPL, not the copy on disk: F3
  // is why the browser sanitiser exists, and SC16's marker is what keeps the
  // difference honest while the editor is dirty.
  const previewSteps: readonly CampaignPreviewStep[] = positioned.map(
    (entry) => {
      const day = Number.parseInt(entry.dayOffset.trim(), 10);
      const captured = bodyPreviews[entry.step.key];
      return {
        body: captured?.model ?? entry.step.initialBody,
        dayOffset: Number.isNaN(day) ? null : day,
        key: entry.step.key,
        position: entry.position,
        renderable: captured?.renderable ?? true,
        subject,
      };
    },
  );

  const [state, action, pending] = useActionState(
    async (previous: SequenceMutationState, formData: FormData) => {
      const resume = formData.get("intent") === "resume";
      // Intent is local orchestration state, outside the strict save contract.
      formData.delete("intent");
      const roleId = formData.get("roleId");
      if (typeof roleId !== "string")
        return { status: "error", code: "invalid-request" } as const;
      // The combined control is client orchestration over two Server Actions.
      // Refuse before Save as well as disabling the button so a crafted form
      // cannot persist half of "Save, mark reviewed & resume".
      if (resume && !runtimeAvailable) {
        return {
          code: "unavailable",
          status: "resume-error",
        } as const;
      }
      // The documents are read here rather than remembered: a body nobody has
      // typed into since the page loaded has no captured markup, and reading
      // the DOM during render or in an effect is neither allowed nor honest
      // about when the copy was taken. The hidden field carries the last value
      // the editor saw so the form is complete without this; what is posted is
      // what the documents hold at the moment Save was pressed.
      // A confirmed Resume posts the captured dialog payload, even if the
      // editor or its props changed while confirmation was open.
      if (!resume) formData.set("steps", JSON.stringify(readStepPayload()));
      const submission = parsePostedSteps(formData.get("steps"));
      setSubmittedSteps(submission);
      if (submission !== null) {
        setBodyMarkup(
          Object.fromEntries(
            positioned.map((entry, index) => [
              entry.step.key,
              submission[index]?.body ?? "",
            ]),
          ),
        );
      }
      const savedDraft = draftStore?.snapshot(view.campaignId) ?? null;
      const result = await saveCampaignSequenceAction(previous, formData);
      setIdempotencyKey(crypto.randomUUID());
      setResumeReview(null);
      if (result.status === "success") {
        const cleared = draftStore?.remove(view.campaignId, savedDraft) ?? true;
        if (cleared) setDirty(false);
      }

      if (!resume || result.status !== "success") return result;

      // The resume is fenced against the pointers the save just wrote rather
      // than the ones the page was rendered with, because the save moved them.
      const resumeData = new FormData();
      resumeData.set("campaignId", result.campaignId);
      resumeData.set("clientReviewed", "true");
      resumeData.set("lockVersion", result.lockVersion);
      resumeData.set("roleId", roleId);
      resumeData.set("versionId", result.versionId);
      const resumed = await resumeCampaignAction(
        idleCampaignReviewState,
        resumeData,
      );
      return resumed.status === "success"
        ? Object.freeze({
            status: "resumed" as const,
            versionNumber: result.versionNumber,
          })
        : Object.freeze({
            code:
              resumed.status === "error"
                ? resumed.code
                : ("unavailable" as const),
            status: "resume-error" as const,
          });
    },
    idleSequenceMutationState,
  );

  function stepIssue(
    position: number,
    field: SequenceStepField,
  ): string | null {
    if (state.status !== "error" || state.code !== "refused") return null;
    const submitted = submittedSteps?.[position - 1];
    const current = stepPayload[position - 1];
    if (submitted === undefined || current === undefined) return null;
    if (
      (field === "body" && current.body !== submitted.body) ||
      (field === "dayOffset" && current.dayOffset !== submitted.dayOffset) ||
      (field === "subject" && current.subject !== submitted.subject)
    ) {
      return null;
    }

    for (const entry of state.bodyRefusals) {
      if (entry.stepNumber !== position || field !== "body") continue;
      return bodyRefusalMessage(entry.stepNumber, entry.refusal);
    }
    for (const refusal of state.shapeRefusals) {
      const message = shapeRefusalMessage(position, field, refusal);
      if (message !== null) return message;
    }
    return null;
  }

  function bodyRefusalMessage(
    step: number,
    refusal: CampaignCopyRefusal,
  ): string {
    switch (refusal.code) {
      case "body_empty":
        return t("refusals.bodyEmpty", { step });
      case "body_too_long":
        return t("refusals.bodyTooLong", {
          characters: refusal.characterCount,
          maximum: refusal.maximumCharacters,
          step,
        });
      case "body_too_complex":
        return t("refusals.bodyTooComplex", { step });
      case "link_contains_variable":
        return t("refusals.linkContainsVariable", { href: refusal.href, step });
      case "link_malformed":
        return t("refusals.malformedLink", { href: refusal.href, step });
      case "link_scheme_refused":
        return t("refusals.insecureLink", { href: refusal.href, step });
      case "variable_unregistered":
        return t("refusals.unregisteredVariable", {
          // The registry reads as a list of tokens rather than a sentence, so
          // it is joined rather than run through the locale's list format.
          available: refusal.registeredVariables.join(", "),
          step,
          token: refusal.token,
        });
    }
  }

  function shapeRefusalMessage(
    position: number,
    field: SequenceStepField,
    refusal: CampaignSequenceRefusal,
  ): string | null {
    if (refusal.code === "step_count_refused") return null;
    if (refusal.stepNumber !== position) return null;
    switch (refusal.code) {
      case "day_offset_refused":
        return field === "dayOffset"
          ? t("refusals.dayOutOfRange", {
              day: refusal.dayOffset,
              maximum: campaignMaximumDayOffset,
              step: position,
            })
          : null;
      case "day_offset_not_after_previous":
        return field === "dayOffset"
          ? // The positions are ranked by day offset, so the step this collides
            // with is always the one immediately before it.
            t("refusals.dayCollision", {
              day: refusal.dayOffset,
              maximum: campaignMaximumDayOffset,
              previousStep: position - 1,
              step: position,
            })
          : null;
      case "subject_missing":
        return field === "subject"
          ? t("refusals.missingSubject", { step: position })
          : null;
      case "subject_too_long":
        return field === "subject"
          ? t("refusals.subjectTooLong", {
              characters: refusal.characterCount,
              maximum: refusal.maximumCharacters,
              step: position,
            })
          : null;
      case "follow_up_has_subject":
        return field === "subject"
          ? t("refusals.followUpHasSubject", { step: position })
          : null;
    }
  }

  // A refusal shown only on its field would never be announced: a description
  // is read when its input takes focus, not when a form comes back. Moving
  // focus both announces the reason and puts the cursor where the fix is.
  // `state` is in the dependencies because it is a fresh object per submission,
  // so the same refusal twice running still moves focus the second time.
  const refusedTarget = positioned.flatMap((entry) =>
    (["dayOffset", "subject", "body"] as const)
      .filter((field) => stepIssue(entry.position, field) !== null)
      .map((field) => ({ field, key: entry.step.key })),
  )[0];
  const refusedInputId =
    refusedTarget === undefined
      ? null
      : sequenceStepFieldInputId(
          `${fieldId}-${refusedTarget.key}`,
          refusedTarget.field,
        );

  useEffect(() => {
    if (refusedInputId === null) return;
    document
      .querySelector<HTMLElement>(`#${CSS.escape(refusedInputId)}`)
      ?.focus();
  }, [refusedInputId, state]);

  function addStep(): void {
    const key = crypto.randomUUID();
    const lastDay = positioned.at(-1)?.dayOffset ?? "0";
    const parsed = Number.parseInt(lastDay, 10);
    retainDraft((current) => ({
      ...current,
      steps: [...current.steps, { key, initialBody: [] }],
      dayOffsets: {
        ...current.dayOffsets,
        [key]: String(
          Number.isNaN(parsed)
            ? campaignMaximumDayOffset
            : Math.min(parsed + 3, campaignMaximumDayOffset),
        ),
      },
    }));
    setSteps((current) => [...current, newEditorStep(key, Object.freeze([]))]);
    setDayOffsets((current) => ({
      ...current,
      [key]: String(
        Number.isNaN(parsed)
          ? campaignMaximumDayOffset
          : Math.min(parsed + 3, campaignMaximumDayOffset),
      ),
    }));
    setDirty(true);
  }

  function removeStep(key: string): void {
    retainDraft((current) => ({
      ...current,
      steps: current.steps.filter((step) => step.key !== key),
    }));
    setSteps((current) => current.filter((step) => step.key !== key));
    setDirty(true);
  }

  function openLinkDialog(step: EditorStep): void {
    const selection = window.getSelection();
    const element = step.bodyRef.current;
    savedRange.current =
      selection !== null &&
      selection.rangeCount > 0 &&
      element !== null &&
      element.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0).cloneRange()
        : null;
    setLinkHref("");
    setLinkStepKey(step.key);
  }

  /**
   * SC9. Put one of the toolbar's own addresses in, without a dialog: the CPL
   * chose the address by choosing the button, so there is nothing to type.
   *
   * The caret is read here rather than saved on the way in, the way the manual
   * dialog saves it: pressing a button does not clear the selection inside the
   * document, and with none the address lands at the end of the body.
   */
  function insertToolbarHref(step: EditorStep, href: string): void {
    const element = step.bodyRef.current;
    if (element === null) return;
    const selection = window.getSelection();
    const selected =
      selection !== null &&
      selection.rangeCount > 0 &&
      element.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0).cloneRange()
        : null;
    const range = selected ?? document.createRange();
    if (selected === null) {
      range.selectNodeContents(element);
      range.collapse(false);
    }
    insertLink(range, href);
    captureBody(step);
  }

  function confirmLink(): void {
    const step = steps.find((entry) => entry.key === linkStepKey);
    const element = step?.bodyRef.current ?? null;
    const href = linkHref.trim();
    if (step === undefined || element === null || href === "") return;

    const range = savedRange.current ?? document.createRange();
    if (savedRange.current === null) {
      range.selectNodeContents(element);
      range.collapse(false);
    }
    insertLink(range, href);
    captureBody(step);
    setLinkStepKey(null);
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <form
        action={action}
        aria-busy={pending}
        aria-describedby={feedbackId}
        data-outreach-dirty={dirty}
        data-outreach-mutation
        // A named form is a landmark, so the editor is one thing to jump to
        // rather than a run of fields inside the card's disclosure.
        aria-label={t("editor.formLabel")}
        className="flex min-w-0 flex-col gap-4"
      >
        <input name="roleId" type="hidden" value={view.roleId} />
        <input
          name="currentVersionId"
          type="hidden"
          value={loadedVersionId ?? ""}
        />
        <input
          name="lockVersion"
          type="hidden"
          value={loadedCampaignLockVersion ?? ""}
        />
        <input
          name="idempotencyKey"
          readOnly
          type="hidden"
          value={idempotencyKey}
        />
        <input name="steps" type="hidden" value={JSON.stringify(stepPayload)} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {dirty ? t("editor.unsaved") : t("editor.saved")}
          </p>
          {view.summaryLine.kind === "paused_for_editing" ? (
            <ResumeButtons
              buttonRef={resumeButtonRef}
              onResume={reviewBeforeResume}
              onSaveOnly={() => {
                setResumeReview(null);
              }}
              resumeDisabled={!runtimeAvailable || !dayOffsetsValid || pending}
              saveDisabled={!dayOffsetsValid || pending}
            />
          ) : (
            <SaveButton disabled={!dayOffsetsValid} />
          )}
        </div>

        {view.summaryLine.kind === "paused_for_editing" && !runtimeAvailable ? (
          <p className="text-xs text-muted-foreground">
            {t("resume.runtimeUnavailable")}
          </p>
        ) : null}

        {dirty && draftUnavailable ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("editor.historyDraftUnavailable")}
          </p>
        ) : null}

        {dayOffsetsValid ? null : (
          <p className="text-xs text-muted-foreground">
            {t("editor.dayOffsetIncomplete")}
          </p>
        )}

        <div className="flex flex-col gap-3">
          {positioned.map((entry) => (
            <SequenceStepFields
              bodyIssue={stepIssue(entry.position, "body")}
              bodyRef={entry.step.bodyRef}
              dayIssue={stepIssue(entry.position, "dayOffset")}
              dayOffset={entry.dayOffset}
              idPrefix={`${fieldId}-${entry.step.key}`}
              initialBody={entry.step.initialBody}
              initialSource={entry.step.restoredBody?.source}
              key={entry.step.key}
              linkInserts={view.linkInserts}
              onBodyInput={() => captureBody(entry.step)}
              onDayOffsetChange={(value) => {
                retainDraft((current) => ({
                  ...current,
                  dayOffsets: {
                    ...current.dayOffsets,
                    [entry.step.key]: value,
                  },
                }));
                setDayOffsets((current) => ({
                  ...current,
                  [entry.step.key]: value,
                }));
                setDirty(true);
              }}
              onInsertHref={(href) => insertToolbarHref(entry.step, href)}
              onInsertLink={() => openLinkDialog(entry.step)}
              onRemove={() => removeStep(entry.step.key)}
              onSubjectChange={(value) => {
                retainDraft((current) => ({ ...current, subject: value }));
                setSubject(value);
                setDirty(true);
              }}
              onToggleBulletList={() => {
                const element = entry.step.bodyRef.current;
                if (element === null) return;
                toggleBulletList(element);
                captureBody(entry.step);
              }}
              position={entry.position}
              redraft={
                // A step can only be redrafted against the version that is
                // stored. With unsaved edits on screen the agent would rewrite
                // copy the CPL is no longer looking at, so the action waits
                // until the edit is saved or abandoned.
                !dirty &&
                view.currentVersionId !== null &&
                entry.position <= storedStepCount ? (
                  <RedraftTrigger
                    label={t("redraft.step")}
                    onClick={() => setRedraftStepPosition(entry.position)}
                  />
                ) : null
              }
              removable={steps.length > campaignMinimumStepCount}
              subject={subject}
              subjectIssue={stepIssue(entry.position, "subject")}
            />
          ))}
        </div>

        <div className="flex flex-col gap-1">
          <Button
            disabled={steps.length >= campaignMaximumStepCount || pending}
            onClick={addStep}
            size="sm"
            type="button"
            variant="outline"
          >
            <PlusIcon aria-hidden="true" data-icon="inline-start" />
            {t("editor.addStep")}
          </Button>
          {steps.length >= campaignMaximumStepCount ? (
            <p className="text-xs text-muted-foreground">
              {t("editor.addStepDisabled", {
                maximum: campaignMaximumStepCount,
              })}
            </p>
          ) : null}
        </div>

        <SequenceFeedback id={feedbackId} state={state} />

        {view.currentVersionId === null ? null : (
          <RedraftDialog
            dayOffsets={storedDayOffsets}
            key={redraftStepPosition ?? 0}
            onOpenChange={(open) => {
              if (!open) setRedraftStepPosition(null);
            }}
            open={redraftStepPosition !== null}
            roleId={view.roleId}
            stepPosition={redraftStepPosition}
            versionId={view.currentVersionId}
          />
        )}

        <Dialog
          onOpenChange={(open) => {
            if (!open) setLinkStepKey(null);
          }}
          open={linkStepKey !== null}
        >
          <DialogContent
            className="sm:max-w-md"
            closeLabel={t("editor.link.close")}
          >
            <DialogHeader>
              <DialogTitle>{t("editor.link.title")}</DialogTitle>
              <DialogDescription>
                {t("editor.link.description")}
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor={`${fieldId}-link`}>
                {t("editor.link.urlLabel")}
              </FieldLabel>
              <Input
                id={`${fieldId}-link`}
                maxLength={2_000}
                onChange={(event) => setLinkHref(event.target.value)}
                type="text"
                value={linkHref}
              />
              <FieldDescription>{t("editor.link.urlHint")}</FieldDescription>
            </Field>
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                {t("editor.link.cancel")}
              </DialogClose>
              <Button
                disabled={linkHref.trim() === ""}
                onClick={confirmLink}
                type="button"
              >
                {t("editor.link.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <p className="text-xs text-muted-foreground">
          {t("editor.limits", {
            bodyMaximum: campaignBodyMaximumCharacters,
            subjectMaximum: campaignSubjectMaximumCharacters,
          })}
        </p>
      </form>

      <RetickReviewDialog
        action={action}
        currentSteps={resumeReview?.currentSteps ?? null}
        formFields={Object.entries(resumeReview?.fields ?? {}).map(
          ([name, value]) => (
            <input key={name} name={name} type="hidden" value={value} />
          ),
        )}
        mode="resume"
        onOpenChange={(open) => {
          if (!open && !pending) setResumeReview(null);
        }}
        open={resumeReview !== null}
        pending={pending}
        returnFocus={resumeButtonRef}
        reviewedSteps={resumeReview?.reviewedSteps ?? null}
      />

      {/* Outside the form, because nothing in it is editable: the preview is
          a second landmark beside the fields rather than more of them. */}
      <SequencePreview context={preview} steps={previewSteps} unsaved={dirty} />
      {dirty ? (
        <UnsavedSequenceNavigation
          onDiscard={() => draftStore?.remove(view.campaignId)}
        />
      ) : null}
    </div>
  );
}
