"use client";

import {
  type RefObject,
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Clock3Icon,
  LoaderCircleIcon,
  RefreshCwIcon,
  SparklesIcon,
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
  DialogTrigger,
} from "@/components/ui/dialog";
import type {
  StrategyGenerationActionErrorCode,
  StrategyGenerationActionState,
} from "@/features/roles/strategy/strategy-generation-action-state";
import { idleStrategyGenerationActionState } from "@/features/roles/strategy/strategy-generation-action-state";
import {
  requestStrategyGenerationAction,
  retryStrategyGenerationAction,
} from "@/features/roles/strategy/strategy-generation-actions";

// Both generation actions revalidate this route, so their Server Action
// response already commits the queued state. Next runs router work one action
// at a time, so a further router.refresh() on success would render the page
// again and delay the Member's next mutation; only polling and reload refresh.
const pollingIntervalMs = 2_000;
const maximumVisiblePolls = 60;

type ExactGenerationBase = Readonly<{
  expectedCompanyBrainVersionId: string;
  expectedRoleBrainVersionId: string;
  expectedStrategyLockVersion: number;
  roleId: string;
}>;

export type StrategyGenerationIntent =
  | (ExactGenerationBase &
      Readonly<{
        expectedStrategyVersionId: string | null;
        kind: "generate" | "regenerate";
      }>)
  | (ExactGenerationBase &
      Readonly<{
        expectedStrategyVersionId: string;
        kind: "regenerate_latest_prompt";
      }>)
  | (ExactGenerationBase &
      (
        | Readonly<{
            expectedStrategySnapshotChecksum: null;
            expectedStrategyVersionId: null;
          }>
        | Readonly<{
            expectedStrategySnapshotChecksum: string;
            expectedStrategyVersionId: string;
          }>
      ) &
      Readonly<{
        kind: "retry";
        terminalJobId: string;
      }>)
  | Readonly<{ jobId: string; kind: "processing" }>
  | Readonly<{ jobId: string; kind: "queued" }>
  | Readonly<{ jobId: string; kind: "retrying" }>
  | Readonly<{ kind: "none" }>;

type ActionableIntent = Extract<
  StrategyGenerationIntent,
  { kind: "generate" | "regenerate" | "regenerate_latest_prompt" | "retry" }
>;

type StrategyGenerationControlsProps = Readonly<{
  contextDescriptionId?: string | undefined;
  currentVersionId: string | null;
  initialIdempotencyKey: string;
  intent: StrategyGenerationIntent;
  versionHeadingId: string;
}>;

const actionErrorMessageKeys = Object.freeze({
  active: "active",
  brain_schema_unavailable: "brainSchemaUnavailable",
  company_brain_unavailable: "companyBrainUnavailable",
  conflict: "conflict",
  not_found: "notFound",
  not_retryable: "notRetryable",
  prompt_unavailable: "promptUnavailable",
  rate_limited: "rateLimited",
  retry_exhausted: "retryExhausted",
  retry_required: "retryRequired",
  role_brain_not_approved: "roleBrainNotApproved",
  stale: "stale",
  strategy_current: "strategyCurrent",
  strategy_root_missing: "strategyRootMissing",
  unavailable: "unavailable",
} as const satisfies Record<StrategyGenerationActionErrorCode, string>);

function formFingerprint(intent: ActionableIntent): string {
  return [
    intent.kind,
    intent.roleId,
    intent.expectedRoleBrainVersionId,
    intent.expectedCompanyBrainVersionId,
    intent.expectedStrategyVersionId ?? "none",
    String(intent.expectedStrategyLockVersion),
    intent.kind === "retry" ? intent.terminalJobId : "none",
    intent.kind === "retry"
      ? (intent.expectedStrategySnapshotChecksum ?? "none")
      : "none",
  ].join(":");
}

function ExactRequestInputs({
  idempotencyKey,
  intent,
}: Readonly<{ idempotencyKey: string; intent: ActionableIntent }>) {
  return (
    <>
      <input name="roleId" type="hidden" value={intent.roleId} />
      <input
        name="expectedRoleBrainVersionId"
        type="hidden"
        value={intent.expectedRoleBrainVersionId}
      />
      <input
        name="expectedCompanyBrainVersionId"
        type="hidden"
        value={intent.expectedCompanyBrainVersionId}
      />
      <input
        name="expectedStrategyVersionId"
        type="hidden"
        value={intent.expectedStrategyVersionId ?? ""}
      />
      <input
        name="expectedStrategyLockVersion"
        type="hidden"
        value={intent.expectedStrategyLockVersion}
      />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      {intent.kind === "retry" ? (
        <>
          <input
            name="terminalJobId"
            type="hidden"
            value={intent.terminalJobId}
          />
          <input
            name="expectedStrategySnapshotChecksum"
            type="hidden"
            value={intent.expectedStrategySnapshotChecksum ?? ""}
          />
        </>
      ) : null}
    </>
  );
}

function ActionErrorAlert({
  feedbackId,
  feedbackRef,
  state,
}: Readonly<{
  feedbackId: string;
  feedbackRef: RefObject<HTMLDivElement | null>;
  state: Extract<StrategyGenerationActionState, { status: "error" }>;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  return (
    <Alert
      id={feedbackId}
      ref={feedbackRef}
      tabIndex={-1}
      variant="destructive"
    >
      <AlertTitle>{t("actionResult.errorTitle")}</AlertTitle>
      <AlertDescription>
        <span className="flex flex-col gap-1">
          <span>
            {t(
              `actionResult.errors.${actionErrorMessageKeys[state.code]}` as const,
            )}
          </span>
          <span className="font-mono type-caption break-all">
            {t("failureCorrelation", { id: state.correlationId })}
          </span>
        </span>
      </AlertDescription>
    </Alert>
  );
}

function GenerationForm({
  contextDescriptionId,
  idempotencyKey,
  intent,
  onReload,
  onReloadFocus,
}: Readonly<{
  intent: Extract<
    StrategyGenerationIntent,
    { kind: "generate" | "regenerate" | "retry" }
  >;
  contextDescriptionId?: string | undefined;
  idempotencyKey: string;
  onReload: () => void;
  onReloadFocus: () => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const feedbackId = useId();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const action =
    intent.kind === "retry"
      ? retryStrategyGenerationAction
      : requestStrategyGenerationAction;
  const [state, formAction, pending] = useActionState(
    action,
    idleStrategyGenerationActionState,
  );

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
  }, [state]);

  const buttonLabel = pending
    ? intent.kind === "retry"
      ? t("actions.retrying")
      : t("actions.generating")
    : state.status === "success"
      ? t("actions.queued")
      : intent.kind === "generate"
        ? t("actions.generate")
        : intent.kind === "regenerate"
          ? t("actions.regenerate")
          : t("actions.retry");
  const buttonDescriptionId =
    state.status === "idle"
      ? contextDescriptionId
      : contextDescriptionId === undefined
        ? feedbackId
        : `${contextDescriptionId} ${feedbackId}`;

  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <ExactRequestInputs idempotencyKey={idempotencyKey} intent={intent} />

      {state.status === "error" ? (
        <ActionErrorAlert
          feedbackId={feedbackId}
          feedbackRef={feedbackRef}
          state={state}
        />
      ) : null}
      {state.status === "success" ? (
        <p
          id={feedbackId}
          aria-live="polite"
          className="type-caption text-muted-foreground"
          role="status"
        >
          {t("actionResult.queued")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          aria-describedby={buttonDescriptionId}
          disabled={pending || state.status !== "idle"}
          type="submit"
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : intent.kind === "generate" ? (
            <SparklesIcon aria-hidden="true" data-icon="inline-start" />
          ) : (
            <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {buttonLabel}
        </Button>
        {state.status === "error" ? (
          <Button
            onClick={() => {
              onReloadFocus();
              onReload();
            }}
            type="button"
            variant="outline"
          >
            <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
            {t("actions.reload")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Regenerating an upstream-current Strategy replaces a version a Member may
 * already have approved or edited, so the request is sent only from an
 * explicit confirmation that names those consequences.
 */
function LatestPromptRegenerationForm({
  contextDescriptionId,
  idempotencyKey,
  intent,
  onReload,
  onReloadFocus,
}: Readonly<{
  contextDescriptionId?: string | undefined;
  idempotencyKey: string;
  intent: Extract<
    StrategyGenerationIntent,
    { kind: "regenerate_latest_prompt" }
  >;
  onReload: () => void;
  onReloadFocus: () => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const feedbackId = useId();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(
    requestStrategyGenerationAction,
    idleStrategyGenerationActionState,
  );

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
  }, [state]);

  const queued = state.status === "success";

  return (
    <div className="flex flex-col items-start gap-2">
      {queued ? (
        <p
          id={feedbackId}
          aria-live="polite"
          className="type-caption text-muted-foreground"
          role="status"
        >
          {t("actionResult.queued")}
        </p>
      ) : null}
      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pending) return;
          setOpen(nextOpen);
        }}
        open={open && !queued}
      >
        <DialogTrigger
          render={
            <Button
              aria-describedby={queued ? feedbackId : contextDescriptionId}
              disabled={queued}
              type="button"
              variant="outline"
            />
          }
        >
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          {queued ? t("actions.queued") : t("latestPrompt.action")}
        </DialogTrigger>
        <DialogContent
          closeDisabled={pending}
          closeLabel={t("latestPrompt.dialog.close")}
        >
          <DialogHeader>
            <DialogTitle>{t("latestPrompt.dialog.title")}</DialogTitle>
            <DialogDescription>
              {t("latestPrompt.dialog.description")}
            </DialogDescription>
          </DialogHeader>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li>{t("latestPrompt.dialog.newVersion")}</li>
            <li>{t("latestPrompt.dialog.relock")}</li>
            <li>{t("latestPrompt.dialog.history")}</li>
          </ul>
          <form action={formAction} className="flex flex-col gap-4">
            <ExactRequestInputs
              idempotencyKey={idempotencyKey}
              intent={intent}
            />
            {state.status === "error" ? (
              <ActionErrorAlert
                feedbackId={feedbackId}
                feedbackRef={feedbackRef}
                state={state}
              />
            ) : null}
            <DialogFooter>
              <DialogClose
                render={
                  <Button disabled={pending} type="button" variant="outline" />
                }
              >
                {t("latestPrompt.dialog.cancel")}
              </DialogClose>
              {state.status === "error" ? (
                <Button
                  onClick={() => {
                    onReloadFocus();
                    onReload();
                  }}
                  type="button"
                  variant="outline"
                >
                  <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
                  {t("actions.reload")}
                </Button>
              ) : null}
              <Button
                aria-describedby={
                  state.status === "error" ? feedbackId : undefined
                }
                disabled={pending || state.status !== "idle"}
                type="submit"
              >
                {pending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                    data-icon="inline-start"
                  />
                ) : (
                  <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
                )}
                {pending
                  ? t("actions.generating")
                  : t("latestPrompt.dialog.confirm")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WaitingControl({
  kind,
  onRefresh,
  pollingPaused,
}: Readonly<{
  kind: "processing" | "queued" | "retrying";
  onRefresh: () => void;
  pollingPaused: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const descriptionId = useId();
  const label =
    kind === "queued"
      ? t("actions.queued")
      : kind === "processing"
        ? t("actions.generating")
        : t("actions.retrying");

  return (
    <div className="flex flex-col items-start gap-2">
      <Button aria-describedby={descriptionId} disabled type="button">
        {kind === "queued" ? (
          <Clock3Icon aria-hidden="true" data-icon="inline-start" />
        ) : (
          <LoaderCircleIcon
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
            data-icon="inline-start"
          />
        )}
        {label}
      </Button>
      <span id={descriptionId} className="type-caption text-muted-foreground">
        {pollingPaused
          ? t("polling.pausedDescription")
          : t(`states.${kind}.description`)}
      </span>
      {pollingPaused ? (
        <Button onClick={onRefresh} type="button" variant="outline">
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          {t("polling.refresh")}
        </Button>
      ) : null}
    </div>
  );
}

export function StrategyGenerationControls({
  contextDescriptionId,
  currentVersionId,
  initialIdempotencyKey,
  intent,
  versionHeadingId,
}: StrategyGenerationControlsProps) {
  const router = useRouter();
  const previousVersionId = useRef(currentVersionId);
  const focusAfterReload = useRef(false);
  const pollingJobIdRef = useRef<string | null>(null);
  const visiblePollsRef = useRef(0);
  const [refreshing, startRefresh] = useTransition();
  const [pausedJobId, setPausedJobId] = useState<string | null>(null);
  const [formRevision, setFormRevision] = useState(0);
  const [rotatedIdempotency, setRotatedIdempotency] = useState<Readonly<{
    fingerprint: string;
    value: string;
  }> | null>(null);
  const pollingJobId =
    intent.kind === "queued" ||
    intent.kind === "processing" ||
    intent.kind === "retrying"
      ? intent.jobId
      : null;
  const actionableFingerprint =
    intent.kind === "generate" ||
    intent.kind === "regenerate" ||
    intent.kind === "regenerate_latest_prompt" ||
    intent.kind === "retry"
      ? formFingerprint(intent)
      : null;

  useEffect(() => {
    const previous = previousVersionId.current;
    previousVersionId.current = currentVersionId;
    if (currentVersionId === null || previous === currentVersionId) return;
    document.getElementById(versionHeadingId)?.focus();
  }, [currentVersionId, versionHeadingId]);

  useEffect(() => {
    if (!focusAfterReload.current) return;
    focusAfterReload.current = false;
    document.getElementById(versionHeadingId)?.focus();
  }, [formRevision, versionHeadingId]);

  useEffect(() => {
    if (pollingJobId === null) return;
    if (pollingJobIdRef.current !== pollingJobId) {
      pollingJobIdRef.current = pollingJobId;
      visiblePollsRef.current = 0;
    }

    const poll = () => {
      if (
        document.visibilityState !== "visible" ||
        refreshing ||
        visiblePollsRef.current >= maximumVisiblePolls
      ) {
        return;
      }
      visiblePollsRef.current += 1;
      startRefresh(() => router.refresh());
      if (visiblePollsRef.current >= maximumVisiblePolls) {
        clearInterval(timer);
        setPausedJobId(pollingJobId);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") poll();
    };

    const timer = setInterval(poll, pollingIntervalMs);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pollingJobId, refreshing, router, startRefresh]);

  const reload = useCallback(() => {
    if (actionableFingerprint !== null) {
      setRotatedIdempotency({
        fingerprint: actionableFingerprint,
        value: crypto.randomUUID(),
      });
    }
    setFormRevision((revision) => revision + 1);
    router.refresh();
  }, [actionableFingerprint, router]);
  const requestReloadFocus = useCallback(() => {
    focusAfterReload.current = true;
  }, []);

  if (
    intent.kind === "queued" ||
    intent.kind === "processing" ||
    intent.kind === "retrying"
  ) {
    return (
      <WaitingControl
        kind={intent.kind}
        onRefresh={() => router.refresh()}
        pollingPaused={pausedJobId === intent.jobId}
      />
    );
  }
  if (intent.kind === "none") return null;

  const idempotencyKey =
    rotatedIdempotency?.fingerprint === actionableFingerprint
      ? rotatedIdempotency.value
      : initialIdempotencyKey;
  const formKey = `${actionableFingerprint}:${formRevision}`;

  if (intent.kind === "regenerate_latest_prompt") {
    return (
      <LatestPromptRegenerationForm
        contextDescriptionId={contextDescriptionId}
        idempotencyKey={idempotencyKey}
        intent={intent}
        key={formKey}
        onReload={reload}
        onReloadFocus={requestReloadFocus}
      />
    );
  }

  return (
    <GenerationForm
      contextDescriptionId={contextDescriptionId}
      idempotencyKey={idempotencyKey}
      intent={intent}
      key={formKey}
      onReload={reload}
      onReloadFocus={requestReloadFocus}
    />
  );
}
