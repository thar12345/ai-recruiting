"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { unmatchedLinkCandidateQueryMaxLength } from "@provena/application";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type {
  LinkUnmatchedReplyActionState,
  LinkUnmatchedReplyInput,
  SearchUnmatchedLinkCandidatesActionState,
  UnmatchedLinkCandidate,
} from "../triage-action-state";
import {
  linkUnmatchedReplyAction,
  searchUnmatchedLinkCandidatesAction,
} from "../triage-unmatched-actions";
import {
  triageCandidateFirstName,
  type TriageActionButton,
  type TriageThreadConflict,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionReasonLine } from "./action-row";
import { triageMutationAttribute } from "./triage-page-props";

/** What the pane draws once the reply has moved: §K's confirmation line. */
export type UnmatchedLinkOutcome = Readonly<{
  candidateName: string;
  /** The thread the reply now belongs to; the unmatched one may be gone. */
  conversationId: string;
}>;

export type UnmatchedLinkCardProps = Readonly<{
  /** The unmatched footer's `linking`: the card is off with its reason. */
  linking: TriageActionButton;
  model: TriageThreadViewModel;
  /** A link refused because another Member moved the reply first. */
  onConflict: (conflict: TriageThreadConflict) => void;
  /** Linked: the reply now lives on the candidate's thread. */
  onLinked: (outcome: UnmatchedLinkOutcome) => void;
  onReload: () => void;
  /** The reason line's id, so Not a candidate below can be described by it. */
  reasonId: string;
}>;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type Results =
  | Readonly<{ kind: "loading" }>
  | Readonly<{
      candidates: readonly UnmatchedLinkCandidate[];
      kind: "loaded";
      query: string;
      /** The reply the server searched for; a link names the same one. */
      replyMessageId: string;
    }>
  | Readonly<{ kind: "role_unresolved" }>
  | Readonly<{ kind: "unavailable" }>;

type InlineError =
  | Readonly<{ kind: "conflict"; name: string | null }>
  | Readonly<{ kind: "message"; text: string }>;

/** Long enough that a typed name sends one search, short enough to feel live. */
export const unmatchedLinkSearchDebounceMs = 300;

async function search(
  conversationId: string,
  query: string,
): Promise<SearchUnmatchedLinkCandidatesActionState> {
  const trimmed = query.trim();
  try {
    return await searchUnmatchedLinkCandidatesAction({
      conversationId,
      query: trimmed === "" ? null : trimmed,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  }
}

async function link(
  input: LinkUnmatchedReplyInput,
): Promise<LinkUnmatchedReplyActionState> {
  try {
    return await linkUnmatchedReplyAction(input);
  } catch {
    return { code: "unavailable", status: "error" };
  }
}

function refusalText(
  code: Extract<LinkUnmatchedReplyActionState, { status: "error" }>["code"],
  candidate: UnmatchedLinkCandidate,
  role: string,
  t: Translate,
): string {
  switch (code) {
    case "candidate_not_on_role":
      return t("unmatched.link.notOnRole", { name: candidate.name });
    case "candidate_not_published":
      return t("unmatched.link.notPublished", { name: candidate.name, role });
    case "provider_connection_mismatch":
      return t("unmatched.link.connectionMismatch", { name: candidate.name });
    case "linkedin_control_incomplete":
      return t("errors.linkedinControlIncomplete");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "idempotency_conflict":
    case "invalid":
    case "unavailable":
      return t("errors.unavailable");
  }
}

function CandidateRow({
  candidate,
  disabled,
  onLink,
}: {
  candidate: UnmatchedLinkCandidate;
  disabled: boolean;
  onLink: (candidate: UnmatchedLinkCandidate, trigger: HTMLElement) => void;
}) {
  const t = useTranslations("Product.Triage");
  const detail = [
    candidate.currentTitle,
    candidate.address ?? t("unmatched.link.noAddress"),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="type-body font-medium break-words">
            {candidate.name}
          </span>
          {candidate.sameAddress ? (
            <Badge variant="info">{t("unmatched.link.sameAddress")}</Badge>
          ) : null}
        </div>
        <span className="type-caption break-words text-muted-foreground">
          {detail}
        </span>
      </div>
      <Button
        aria-label={t("unmatched.link.linkCandidate", { name: candidate.name })}
        disabled={disabled}
        onClick={(event) => onLink(candidate, event.currentTarget)}
        size="sm"
        type="button"
        variant="outline"
      >
        {t("unmatched.link.confirm")}
      </Button>
    </li>
  );
}

export type HistoricalLinkConfirmation = Readonly<{
  enrollmentId: string;
  expectedLockVersion: number;
  description: string;
  submit: (
    input: LinkUnmatchedReplyInput,
  ) => Promise<LinkUnmatchedReplyActionState>;
}>;

function LinkConfirmForm({
  candidate,
  model,
  onClose,
  onConflict,
  onLinked,
  onPendingChange,
  onReload,
  pending,
  replyMessageId,
  historical,
}: {
  candidate: UnmatchedLinkCandidate;
  model: TriageThreadViewModel;
  onClose: () => void;
  onConflict: (conflict: TriageThreadConflict) => void;
  onLinked: (outcome: UnmatchedLinkOutcome) => void;
  onPendingChange: (pending: boolean) => void;
  onReload: () => void;
  pending: boolean;
  replyMessageId: string;
  historical?: HistoricalLinkConfirmation;
}) {
  const t = useTranslations("Product.Triage");
  const [error, setError] = useState<InlineError | null>(null);
  const intent = useRef<{ discriminator: string; key: string } | null>(null);
  const { thread } = model;
  const lockVersion =
    historical?.expectedLockVersion ?? thread.triageLockVersion;
  const role = thread.roleTitle ?? t("people.thisRole");
  const first =
    triageCandidateFirstName(candidate.name) ?? t("people.theCandidate");
  const conflicted = error?.kind === "conflict";

  /**
   * One key per intent: retrying `unavailable` reuses it; a newer version, a
   * conflict or `idempotency_conflict` takes a fresh one. The form is mounted
   * per candidate, so another candidate is always another intent.
   */
  function intentKey(): string {
    const discriminator = JSON.stringify([
      replyMessageId,
      historical?.enrollmentId ?? candidate.candidacyId,
      lockVersion,
    ]);
    if (intent.current?.discriminator !== discriminator) {
      intent.current = { discriminator, key: crypto.randomUUID() };
    }
    return intent.current.key;
  }

  async function confirm() {
    if (pending || conflicted) return;
    setError(null);
    onPendingChange(true);
    const state = await (historical?.submit ?? link)({
      candidacyId: candidate.candidacyId,
      expectedLockVersion: lockVersion,
      idempotencyKey: intentKey(),
      replyMessageId,
    });
    onPendingChange(false);
    switch (state.status) {
      case "linked":
        intent.current = null;
        onLinked({
          candidateName: candidate.name,
          conversationId: state.conversationId,
        });
        return;
      case "conflict":
        intent.current = null;
        setError({ kind: "conflict", name: state.lastActorDisplayName });
        onConflict({ changedByDisplayName: state.lastActorDisplayName });
        return;
      case "stale":
        onReload();
        return;
      default:
        break;
    }
    if (state.code === "idempotency_conflict") intent.current = null;
    if (state.code === "not_found") {
      onReload();
      return;
    }
    setError({
      kind: "message",
      text: refusalText(state.code, candidate, role, t),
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
    >
      <DialogHeader className="min-w-0">
        <DialogTitle className="type-overlay-title break-words">
          {t("unmatched.link.confirmTitle", { name: candidate.name })}
        </DialogTitle>
        <DialogDescription className="break-words">
          {historical?.description ??
            t("unmatched.link.confirmDescription", { first })}
        </DialogDescription>
      </DialogHeader>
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
              onClick={onReload}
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
        <Button
          disabled={pending}
          onClick={onClose}
          type="button"
          variant="outline"
        >
          {t("decisions.cancel")}
        </Button>
        <Button
          aria-busy={pending ? true : undefined}
          disabled={pending || conflicted}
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
          {pending ? t("unmatched.link.pending") : t("unmatched.link.confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LinkConfirmDialog({
  candidate,
  onClose,
  returnFocusRef,
  ...props
}: Omit<
  Parameters<typeof LinkConfirmForm>[0],
  "candidate" | "pending" | "onPendingChange" | "replyMessageId"
> & {
  candidate: Readonly<{
    candidate: UnmatchedLinkCandidate;
    replyMessageId: string;
  }> | null;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      disablePointerDismissal={pending}
      onOpenChange={(next, event) => {
        if (pending) event.cancel();
        else if (!next) onClose();
      }}
      open={candidate !== null}
    >
      <DialogContent
        aria-busy={pending ? true : undefined}
        className="min-w-0 sm:max-w-md"
        // Null after a link: the pane's confirmation line takes focus, and the
        // row's Link button must not take it back.
        finalFocus={() => returnFocusRef.current ?? false}
        showCloseButton={false}
      >
        {candidate === null ? null : (
          <LinkConfirmForm
            {...props}
            candidate={candidate.candidate}
            key={JSON.stringify([
              candidate.replyMessageId,
              props.historical?.enrollmentId ?? candidate.candidate.candidacyId,
            ])}
            replyMessageId={candidate.replyMessageId}
            onClose={onClose}
            onPendingChange={setPending}
            pending={pending}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * §K's link card (TS45, TS46). It lists the published candidates on the Role
 * the receiving mailbox belongs to, same address first, narrows them as the
 * Member types, and links the reply to one after a confirm. The press resolves
 * inside the confirm: it closes only when the server answers, and a refusal is
 * named there.
 */
export function UnmatchedLinkCard({
  linking,
  model,
  onConflict,
  onLinked,
  onReload,
  reasonId,
}: UnmatchedLinkCardProps) {
  const t = useTranslations("Product.Triage");
  const searchId = useId();
  const resultsId = useId();
  const { thread } = model;
  const enabled = linking.enabled;
  const reason = linking.enabled ? null : linking.reason;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results>({ kind: "loading" });
  const [chosen, setChosen] = useState<Readonly<{
    candidate: UnmatchedLinkCandidate;
    replyMessageId: string;
  }> | null>(null);
  const [generation, setGeneration] = useState(0);
  const latestRequest = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  // The pane's reload is redrawn on every render; the search must not rerun.
  const reloadRef = useRef(onReload);
  useEffect(() => {
    reloadRef.current = onReload;
  }, [onReload]);
  // The search resolves the conversation's newest reply itself; keying it on
  // the view's reply means a newer reply searches again before any link.
  const { conversationId, latestReplyMessageId } = thread;

  useEffect(() => {
    if (!enabled) return;
    const request = ++latestRequest.current;
    const timer = setTimeout(
      () => {
        setResults({ kind: "loading" });
        void search(conversationId, query).then((state) => {
          if (request !== latestRequest.current) return;
          switch (state.status) {
            case "loaded":
              setResults({
                candidates: state.candidates,
                kind: "loaded",
                query: query.trim(),
                replyMessageId: latestReplyMessageId,
              });
              return;
            case "role_unresolved":
              setResults({ kind: "role_unresolved" });
              return;
            default:
              if (state.code === "not_found") reloadRef.current();
              setResults({ kind: "unavailable" });
          }
        });
      },
      query.trim() === "" ? 0 : unmatchedLinkSearchDebounceMs,
    );
    return () => clearTimeout(timer);
  }, [conversationId, enabled, generation, latestReplyMessageId, query]);

  const roleUnresolved = results.kind === "role_unresolved";

  function closeConfirm() {
    setChosen(null);
    // A refusal can mean the list changed under the Member; read it again.
    setGeneration((current) => current + 1);
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("unmatched.link.title")}</CardTitle>
        <CardDescription>
          {thread.roleTitle !== null && thread.companyName !== null
            ? t("unmatched.link.description", {
                company: thread.companyName,
                role: thread.roleTitle,
              })
            : t("unmatched.link.descriptionNoRole")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-2">
        <Label className="type-label" htmlFor={searchId}>
          {t("unmatched.link.searchLabel")}
        </Label>
        <Input
          aria-controls={enabled ? resultsId : undefined}
          aria-describedby={
            reason !== null ? reasonId : roleUnresolved ? resultsId : undefined
          }
          disabled={!enabled || roleUnresolved}
          id={searchId}
          maxLength={unmatchedLinkCandidateQueryMaxLength}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("unmatched.link.searchPlaceholder")}
          type="search"
          value={query}
        />
        {reason === null ? null : reason.kind === "not_available_yet" ? (
          <p className="type-caption text-muted-foreground" id={reasonId}>
            {t("unmatched.linkingNotAvailable")}
          </p>
        ) : (
          <ActionReasonLine id={reasonId} onReload={onReload} reason={reason} />
        )}
        {enabled ? (
          <div
            aria-busy={results.kind === "loading" ? true : undefined}
            className="flex min-w-0 flex-col"
            id={resultsId}
          >
            {results.kind === "loading" ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="size-4 animate-spin self-center text-muted-foreground motion-reduce:animate-none"
              />
            ) : results.kind === "role_unresolved" ? (
              <p className="type-caption text-muted-foreground" role="status">
                {t("unmatched.link.roleUnresolved")}
              </p>
            ) : results.kind === "unavailable" ? (
              <p
                className="flex flex-wrap items-center gap-x-2 type-caption text-destructive"
                role="alert"
              >
                <span>{t("unmatched.link.searchUnavailable")}</span>
                <Button
                  className="h-auto px-0"
                  onClick={() => setGeneration((current) => current + 1)}
                  size="sm"
                  type="button"
                  variant="underlined-link"
                >
                  {t("states.tryAgain")}
                </Button>
              </p>
            ) : results.candidates.length === 0 ? (
              <p className="type-caption text-muted-foreground" role="status">
                {results.query === ""
                  ? t("unmatched.link.noCandidates")
                  : t("unmatched.link.noResults", { query: results.query })}
              </p>
            ) : (
              <ul
                aria-label={t("unmatched.link.resultsLabel")}
                className="flex min-w-0 flex-col divide-y divide-border"
              >
                {results.candidates.map((candidate) => (
                  <CandidateRow
                    candidate={candidate}
                    disabled={chosen !== null}
                    key={candidate.candidacyId}
                    onLink={(picked, trigger) => {
                      returnFocus.current = trigger;
                      setChosen({
                        candidate: picked,
                        replyMessageId: results.replyMessageId,
                      });
                    }}
                  />
                ))}
              </ul>
            )}
            {/* Always mounted, so each new count is announced politely. */}
            <p className="sr-only" role="status">
              {results.kind === "loaded" && results.candidates.length > 0
                ? t("unmatched.link.resultCount", {
                    count: results.candidates.length,
                  })
                : null}
            </p>
          </div>
        ) : null}
      </CardContent>
      <LinkConfirmDialog
        candidate={chosen}
        model={model}
        onClose={closeConfirm}
        onConflict={onConflict}
        onLinked={(outcome) => {
          returnFocus.current = null;
          setChosen(null);
          onLinked(outcome);
        }}
        onReload={() => {
          setChosen(null);
          onReload();
        }}
        returnFocusRef={returnFocus}
      />
    </Card>
  );
}
