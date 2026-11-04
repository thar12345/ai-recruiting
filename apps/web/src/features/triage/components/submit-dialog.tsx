"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";

import { triageDraftComplaintTextMaxLength } from "@provena/domain";
import { LoaderCircleIcon, SparklesIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import {
  submitNoteMaxLength,
  type RequestSubmitNoteDraftActionState,
  type SubmitFromTriageActionState,
  type SubmitNoteDraft,
  type SubmitNoteDraftFailureReason,
  type SubmitNoteDraftView,
  type SubmitNoteIncluded,
} from "../triage-action-state";
import {
  loadSubmitCardPreviewAction,
  loadSubmitNoteDraftStateAction,
  requestSubmitNoteDraftAction,
  submitFromTriageAction,
} from "../triage-submit-actions";
import { triageCandidateFirstName } from "../view-model";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";
import {
  SubmitCardPreview,
  type SubmitCardPreviewState,
} from "./submit-card-preview";
import { SubmitIncluded } from "./submit-included";
import {
  SubmitRegeneratePanel,
  type SubmitRegenerateComplaint,
} from "./submit-regenerate-panel";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

/** Decision 8: the draft read is polled this often while a job is live. */
export const submitNoteDraftPollIntervalMs = 3_000;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type Intent = { discriminator: string; key: string };

type InlineError =
  | Readonly<{ kind: "conflict"; name: string | null }>
  | Readonly<{ kind: "message"; text: string }>;

/**
 * The note and where it came from. `base` is the draft the text started from:
 * the text is edited once it differs from that draft (or from empty), and a
 * later draft replaces only unedited text. `hand` is Write it myself: no draft
 * fills the note until the Member asks for one again.
 */
type Composer = Readonly<{
  base: SubmitNoteDraft | null;
  mode: "draft" | "hand";
  note: string;
}>;

type Loaded = Readonly<{
  draft: SubmitNoteDraftView;
  included: SubmitNoteIncluded;
}>;

const unavailable = Object.freeze({
  code: "unavailable",
  status: "error",
} as const);

/**
 * One idempotency key per intent: the same press retried after `unavailable`
 * reuses it; the caller clears it after any other answer.
 */
function intentKey(
  intent: RefObject<Intent | null>,
  discriminator: string,
): string {
  if (intent.current?.discriminator !== discriminator) {
    intent.current = { discriminator, key: crypto.randomUUID() };
  }
  return intent.current.key;
}

function isEdited(composer: Composer): boolean {
  return composer.note !== (composer.base?.text ?? "");
}

async function safely<State>(
  call: () => Promise<State>,
  onThrow: State,
): Promise<State> {
  try {
    return await call();
  } catch {
    return onThrow;
  }
}

function failureText(
  reason: SubmitNoteDraftFailureReason,
  t: Translate,
): string {
  switch (reason) {
    case "grounding_refused":
      return t("submit.groundingRefused");
    // Nothing in V1 produces a profile snapshot, so this is not a draft that
    // failed and could be asked for again: it is a note that is written by hand.
    case "no_profile":
      return t("submit.noProfile");
    // The catch-all reason is the one member of the set that reads as a
    // tautology in the lead-in's slot, so it gets a sentence of its own.
    case "could_not_finish":
      return t("submit.failedNoReason");
    default:
      return t("submit.failed", {
        reason: t(`banners.failedReason.${reason}`),
      });
  }
}

function submitRefusalText(
  code: Extract<SubmitFromTriageActionState, { status: "error" }>["code"],
  t: Translate,
  company: string,
  first: string,
): string {
  switch (code) {
    case "client_passed_for_role":
      return t("submit.clientPassedForRole", { company, first });
    case "submission_in_flight":
      return t("actions.reason.submission_in_flight");
    case "intro_already_sent":
      return t("actions.reason.intro_already_sent");
    case "role_brain_unapproved":
      return t("submit.roleBrainUnapproved");
    case "draft_not_usable":
      return t("submit.draftNotUsable");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "invalid":
      return t("errors.invalid");
    case "idempotency_conflict":
    case "unavailable":
      return t("errors.unavailable");
  }
}

function regenerateRefusalText(
  code: Extract<RequestSubmitNoteDraftActionState, { status: "error" }>["code"],
  t: Translate,
): string {
  switch (code) {
    case "reason_required":
      return t("decisions.reasonRequired");
    case "text_too_long":
      return t("decisions.textTooLong", {
        max: triageDraftComplaintTextMaxLength,
      });
    case "invalid":
      return t("errors.invalid");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "idempotency_conflict":
    case "unavailable":
      return t("errors.unavailable");
  }
}

function SubmitForm({
  model,
  onConflict,
  onOpenChange,
  onPendingChange,
  onReload,
  onSettled,
  pending,
}: Omit<TriageDecisionDialogProps, "open" | "returnFocusRef"> & {
  onPendingChange: (pending: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations("Product.Triage");
  const common = useTranslations("Product.Common");
  const noteId = useId();
  const footnoteId = useId();
  const tooLongId = useId();
  const { thread } = model;
  const { conversationId } = thread;
  const candidateName = thread.candidate?.name ?? t("people.theCandidate");
  const first =
    triageCandidateFirstName(thread.candidate?.name ?? null) ??
    t("people.theCandidate");
  const company = thread.companyName ?? t("people.thisCompany");

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadCount, setLoadCount] = useState(0);
  const [requestFailure, setRequestFailure] =
    useState<SubmitNoteDraftFailureReason | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [composer, setComposer] = useState<Composer>({
    base: null,
    mode: "draft",
    note: "",
  });
  const [cardPreview, setCardPreview] = useState<SubmitCardPreviewState>({
    status: "loading",
  });
  const [employerLogoRemoved, setEmployerLogoRemoved] = useState(false);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  const [error, setError] = useState<InlineError | null>(null);
  // The version a refused press held. Reload clears the line at once, but
  // Submit waits for the read to carry a newer version, or it would conflict
  // again against the same one.
  const [conflictedVersion, setConflictedVersion] = useState<number | null>(
    null,
  );
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const loadSequence = useRef(0);
  const loadInFlight = useRef(false);
  const firstDraftRequested = useRef(false);
  const requestIntent = useRef<Intent | null>(null);
  const submitIntent = useRef<Intent | null>(null);
  const regenerateRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"note" | "regenerate" | null>(null);
  const mounted = useRef(false);
  const onSettledRef = useRef(onSettled);

  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A read or request that answers after the dialog closed settles nothing.
  const settle = useCallback((result: "done" | "stale") => {
    if (mounted.current) onSettledRef.current(result);
  }, []);

  // Focus follows a control that is about to disappear once the render that
  // removes it has committed, so it never falls to the page.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const element =
      target === "regenerate"
        ? (regenerateRef.current ?? noteRef.current)
        : noteRef.current;
    element?.focus();
  });

  const requestDraft = useCallback(
    async (
      complaint: SubmitRegenerateComplaint | null,
      previousDraftId: string | null,
    ): Promise<RequestSubmitNoteDraftActionState> => {
      setRequesting(true);
      setRequestFailure(null);
      const idempotencyKey = intentKey(
        requestIntent,
        JSON.stringify([previousDraftId, complaint]),
      );
      const state = await safely(
        () =>
          requestSubmitNoteDraftAction({
            complaint,
            conversationId,
            idempotencyKey,
            previousDraftId,
          }),
        unavailable,
      );
      if (!mounted.current) return state;
      setRequesting(false);
      // Every answer but `unavailable` settles this intent: a Try again after
      // a failed job must queue a new job, not replay the old request.
      if (!(state.status === "error" && state.code === "unavailable")) {
        requestIntent.current = null;
      }
      loadSequence.current += 1;
      switch (state.status) {
        case "drafting":
          setComposer((current) => ({ ...current, mode: "draft" }));
          setLoaded((current) =>
            current === null
              ? current
              : {
                  ...current,
                  draft: { draft: current.draft.draft, kind: "drafting" },
                },
          );
          break;
        case "failed":
          setRequestFailure(state.reason);
          break;
        case "stale":
          settle("stale");
          break;
        case "error":
          if (state.code === "not_found") settle("stale");
          break;
      }
      return state;
    },
    [conversationId, settle],
  );

  const requestFirstDraft = useCallback(async () => {
    const state = await requestDraft(null, null);
    if (state.status === "error" && state.code !== "not_found") {
      setRequestFailure("could_not_finish");
    }
  }, [requestDraft]);

  const load = useCallback(async () => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    const sequence = ++loadSequence.current;
    const state = await safely(
      () => loadSubmitNoteDraftStateAction(conversationId),
      unavailable,
    );
    loadInFlight.current = false;
    if (!mounted.current) return;
    setLoadCount((count) => count + 1);
    // A draft request answered after this read began; its state is newer.
    if (sequence !== loadSequence.current) return;
    if (state.status === "stale") {
      settle("stale");
      return;
    }
    if (state.status === "error") {
      if (state.code === "not_found") settle("stale");
      else setLoadFailed(true);
      return;
    }
    setLoaded({ draft: state.draft, included: state.included });
    setLoadFailed(false);
    const incoming = state.draft.draft;
    if (
      state.draft.kind === "idle" &&
      incoming === null &&
      !firstDraftRequested.current
    ) {
      // Decision 1: with no stored profile nothing is requested at all.
      if (state.included.profileSnapshotAvailable) {
        firstDraftRequested.current = true;
        void requestFirstDraft();
      }
      return;
    }
    // A live job may be replacing the draft it names; wait for its answer.
    if (incoming === null || state.draft.kind === "drafting") return;
    setComposer((current) => {
      if (
        current.mode !== "draft" ||
        incoming.draftId === current.base?.draftId
      ) {
        return current;
      }
      if (!isEdited(current) || current.note === incoming.text) {
        return { ...current, base: incoming, note: incoming.text };
      }
      // An edited note is kept, but it no longer descends from the draft it
      // started from once a newer one exists, so that lineage is dropped.
      return current.base === null ? current : { ...current, base: null };
    });
  }, [conversationId, requestFirstDraft, settle]);

  // The preview starts loading; only a retry sets it back before reading.
  const loadCardPreview = useCallback(async () => {
    const state = await safely(
      () => loadSubmitCardPreviewAction(conversationId),
      unavailable,
    );
    if (!mounted.current) return;
    if (state.status === "loaded") {
      setCardPreview({
        card: state.card,
        imageChecks: state.imageChecks,
        status: "loaded",
        transcript: state.transcript,
      });
    } else if (
      state.status === "stale" ||
      (state.status === "error" && state.code === "not_found")
    ) {
      settle("stale");
    } else {
      setCardPreview({ status: "failed" });
    }
  }, [conversationId, settle]);

  useEffect(() => {
    const timer = setTimeout(() => void loadCardPreview(), 0);
    return () => clearTimeout(timer);
  }, [loadCardPreview]);

  const view = loaded?.draft ?? null;
  const live = view?.kind === "drafting";

  // The first read runs at once; later ones only while a job is live.
  useEffect(() => {
    if (loadCount > 0 && !live) return;
    const timer = setTimeout(
      () => void load(),
      loadCount === 0 ? 0 : submitNoteDraftPollIntervalMs,
    );
    return () => clearTimeout(timer);
  }, [live, load, loadCount]);

  const noProfile =
    loaded !== null &&
    loaded.draft.kind === "idle" &&
    loaded.draft.draft === null &&
    !loaded.included.profileSnapshotAvailable;

  const failure: SubmitNoteDraftFailureReason | null = loadFailed
    ? "could_not_finish"
    : (requestFailure ??
      (view?.kind === "failed"
        ? view.reason
        : noProfile
          ? "no_profile"
          : null));
  const drafting =
    loaded === null ? !loadFailed : requesting || view?.kind === "drafting";
  const edited = isEdited(composer);
  const waiting = composer.mode === "draft" && drafting && !edited;
  const trimmedLength = composer.note.trim().length;
  const tooLong = trimmedLength > submitNoteMaxLength;
  const conflicted =
    error?.kind === "conflict" ||
    conflictedVersion === thread.triageLockVersion;
  const confirmOff =
    pending || waiting || trimmedLength === 0 || tooLong || conflicted;
  const groundedSources =
    composer.base !== null && !edited && !drafting && failure === null
      ? composer.base.sources
      : null;
  const latestDraftId = view?.draft?.draftId ?? composer.base?.draftId ?? null;
  const regenerateOffered =
    latestDraftId !== null && !drafting && !regenerateOpen && failure === null;
  const writeItMyselfOffered = composer.mode === "draft";
  // A removal means something only for a card that has a logo to remove.
  const removeEmployerLogo =
    employerLogoRemoved &&
    cardPreview.status === "loaded" &&
    cardPreview.card.presentation.employerLogoUrl !== null;

  function writeItMyself() {
    setComposer({ base: null, mode: "hand", note: "" });
    setRegenerateOpen(false);
    pendingFocus.current = "note";
  }

  function tryAgain() {
    // The failure line and its button give way to the drafting note.
    pendingFocus.current = "note";
    if (loaded === null) void load();
    else void requestFirstDraft();
  }

  function cancelRegenerate() {
    setRegenerateOpen(false);
    pendingFocus.current = "regenerate";
  }

  async function regenerate(complaint: SubmitRegenerateComplaint) {
    if (latestDraftId === null) return;
    setRegenerateError(null);
    const state = await requestDraft(complaint, latestDraftId);
    if (!mounted.current) return;
    if (state.status !== "error") {
      setRegenerateOpen(false);
      pendingFocus.current = "note";
    } else if (state.code !== "not_found") {
      setRegenerateError(regenerateRefusalText(state.code, t));
    }
  }

  async function confirm() {
    if (confirmOff) return;
    setError(null);
    // The draft the note started from is lineage even when edited.
    const sourceDraftId = composer.base?.draftId ?? null;
    const idempotencyKey = intentKey(
      submitIntent,
      JSON.stringify([
        composer.note.trim(),
        sourceDraftId,
        thread.triageLockVersion,
        removeEmployerLogo,
      ]),
    );
    onPendingChange(true);
    const state = await safely(
      () =>
        submitFromTriageAction({
          conversationId,
          expectedLockVersion: thread.triageLockVersion,
          idempotencyKey,
          noteText: composer.note,
          removeEmployerLogo,
          sourceDraftId,
        }),
      unavailable,
    );
    if (!mounted.current) return;
    onPendingChange(false);
    switch (state.status) {
      case "submitted":
        submitIntent.current = null;
        settle("done");
        return;
      case "conflict":
        submitIntent.current = null;
        setConflictedVersion(thread.triageLockVersion);
        setError({ kind: "conflict", name: state.lastActorDisplayName });
        onConflict({ changedByDisplayName: state.lastActorDisplayName });
        return;
      case "stale":
        settle("stale");
        return;
      default:
        break;
    }
    if (state.code !== "unavailable") submitIntent.current = null;
    if (state.code === "not_found") {
      settle("stale");
      return;
    }
    if (state.code === "draft_not_usable") {
      // The note stays as typed and goes again without the spent draft.
      setComposer((current) => ({ ...current, base: null }));
    }
    setError({
      kind: "message",
      text: submitRefusalText(state.code, t, company, first),
    });
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
      {...{ [triageDirtyAttribute]: edited ? "true" : undefined }}
    >
      <DialogHeader className="min-w-0 pr-8 md:pr-0">
        <DialogTitle className="type-overlay-title break-words">
          {t("submit.title", { candidate: candidateName, company })}
        </DialogTitle>
        <DialogDescription className="break-words">
          {t("submit.description", { first })}
        </DialogDescription>
      </DialogHeader>
      <DialogClose
        aria-label={common("close")}
        disabled={pending}
        render={
          <Button
            className="absolute top-2 right-2 md:hidden"
            size="icon-sm"
            type="button"
            variant="ghost"
          />
        }
      >
        <XIcon aria-hidden="true" />
      </DialogClose>

      <div className="flex min-w-0 flex-col gap-2">
        <SubmitCardPreview
          disabled={pending}
          employerLogoRemoved={employerLogoRemoved}
          note={waiting ? "" : composer.note}
          onEmployerLogoRemovedChange={setEmployerLogoRemoved}
          onRetry={() => {
            setCardPreview({ status: "loading" });
            void loadCardPreview();
          }}
          state={cardPreview}
        />
        <label className="type-label" htmlFor={noteId}>
          {t("submit.noteLabel")}
        </label>
        <Textarea
          aria-busy={waiting ? true : undefined}
          aria-describedby={tooLong ? tooLongId : undefined}
          aria-invalid={tooLong ? true : undefined}
          className={cn(waiting && "animate-pulse motion-reduce:animate-none")}
          disabled={pending}
          id={noteId}
          onChange={(event) => {
            const note = event.target.value;
            setComposer((current) => ({ ...current, note }));
          }}
          placeholder={
            waiting ? t("submit.notePlaceholder", { first }) : undefined
          }
          readOnly={waiting}
          ref={noteRef}
          rows={5}
          value={waiting ? "" : composer.note}
        />
        {tooLong ? (
          <p className="type-caption text-destructive" id={tooLongId}>
            {t("submit.noteTooLong", { max: submitNoteMaxLength })}
          </p>
        ) : null}

        {groundedSources === null ? null : (
          <p className="flex flex-wrap items-center gap-1.5 type-caption text-success">
            <span>{t("submit.groundedIn")}</span>
            {groundedSources.map((source) => (
              <Badge key={source} variant="success">
                {t(`submit.sources.${source}`)}
              </Badge>
            ))}
          </p>
        )}

        {failure === null ? null : (
          <Alert variant="warning">
            <AlertDescription className="flex flex-col gap-2">
              <span>{failureText(failure, t)}</span>
              <span className="flex flex-wrap gap-2">
                {writeItMyselfOffered ? (
                  <Button
                    disabled={pending}
                    onClick={writeItMyself}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("submit.writeItMyself")}
                  </Button>
                ) : null}
                {failure === "no_profile" ? null : (
                  <Button
                    disabled={pending || requesting}
                    onClick={tryAgain}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("submit.tryAgain")}
                  </Button>
                )}
              </span>
            </AlertDescription>
          </Alert>
        )}

        {failure !== null ||
        (!regenerateOffered && !writeItMyselfOffered) ? null : (
          <div className="flex flex-wrap gap-2">
            {regenerateOffered ? (
              <Button
                disabled={pending}
                onClick={() => {
                  setRegenerateError(null);
                  setRegenerateOpen(true);
                }}
                ref={regenerateRef}
                size="sm"
                type="button"
                variant="outline"
              >
                <SparklesIcon aria-hidden="true" data-icon="inline-start" />
                {t("submit.regenerate")}
              </Button>
            ) : null}
            {writeItMyselfOffered ? (
              <Button
                disabled={pending}
                onClick={writeItMyself}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("submit.writeItMyself")}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {regenerateOpen ? (
        <SubmitRegeneratePanel
          disabled={pending || requesting}
          error={regenerateError}
          onCancel={cancelRegenerate}
          onConfirm={(complaint) => void regenerate(complaint)}
        />
      ) : null}

      <SubmitIncluded
        included={loaded?.included ?? null}
        mailboxAddress={thread.receivingMailboxAddress}
        messages={thread.messages}
      />

      {error === null ? null : (
        <p
          className="flex flex-wrap items-center gap-x-2 type-caption text-destructive"
          role="alert"
        >
          <span>
            {error.kind === "message"
              ? error.text
              : error.name === null
                ? t("decisions.conflictUnnamed")
                : t("decisions.conflict", { name: error.name })}
          </span>
          {error.kind === "conflict" ? (
            <Button
              className="h-auto px-0"
              onClick={() => {
                setError(null);
                onReload();
              }}
              size="sm"
              type="button"
              variant="underlined-link"
            >
              {t("actions.reload")}
            </Button>
          ) : null}
        </p>
      )}

      <DialogFooter>
        <p
          className="type-caption text-muted-foreground sm:mr-auto sm:self-center"
          id={footnoteId}
        >
          {waiting ? t("submit.waiting") : t("submit.recordedNow")}
        </p>
        <Button
          disabled={pending}
          onClick={() => onOpenChange(false)}
          type="button"
          variant="outline"
        >
          {t("decisions.cancel")}
        </Button>
        <Button
          aria-busy={pending ? true : undefined}
          aria-describedby={footnoteId}
          disabled={confirmOff}
          type="submit"
          {...{ [triageMutationAttribute]: "" }}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : null}
          {pending ? t("submit.pending") : t("submit.confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * §I: a dialog on desktop and a full-screen sheet below 768px, with a close
 * control at the top there. The note is drafted from the stored profile and
 * the reply while the dialog is open, and the draft read is polled only while
 * a job is live; closing the dialog unmounts the form and stops it. The press
 * resolves inside the dialog (TS34), so it closes only when the server
 * answers, and a refusal keeps the note as typed.
 */
export function SubmitDialog({
  open,
  returnFocusRef,
  ...props
}: TriageDecisionDialogProps) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      disablePointerDismissal={pending}
      onOpenChange={(next, event) => {
        if (pending) event.cancel();
        else props.onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent
        aria-busy={pending ? true : undefined}
        className="min-w-0 max-md:top-0 max-md:left-0 max-md:h-svh max-md:max-h-svh max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none md:max-w-xl"
        finalFocus={returnFocusRef}
        showCloseButton={false}
      >
        {open ? (
          <SubmitForm
            {...props}
            onPendingChange={setPending}
            pending={pending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
