"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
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
import type { StrategyGenerationActionErrorCode } from "@/features/roles/strategy/strategy-generation-action-state";
import { idleStrategyGenerationActionState } from "@/features/roles/strategy/strategy-generation-action-state";
import {
  requestStrategyGenerationAction,
  retryStrategyGenerationAction,
} from "@/features/roles/strategy/strategy-generation-actions";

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

function formFingerprint(
  intent: Extract<
    StrategyGenerationIntent,
    { kind: "generate" | "regenerate" | "retry" }
  >,
): string {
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
  const router = useRouter();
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
    if (state.status === "success") router.refresh();
    if (state.status === "error") feedbackRef.current?.focus();
  }, [router, state]);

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

      {state.status === "error" ? (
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
    let visiblePolls = 0;

    const poll = () => {
      if (
        document.visibilityState !== "visible" ||
        visiblePolls >= maximumVisiblePolls
      ) {
        return;
      }
      visiblePolls += 1;
      router.refresh();
      if (visiblePolls >= maximumVisiblePolls) {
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
  }, [pollingJobId, router]);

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

  return (
    <GenerationForm
      contextDescriptionId={contextDescriptionId}
      idempotencyKey={
        rotatedIdempotency?.fingerprint === actionableFingerprint
          ? rotatedIdempotency.value
          : initialIdempotencyKey
      }
      intent={intent}
      key={`${actionableFingerprint}:${formRevision}`}
      onReload={reload}
      onReloadFocus={requestReloadFocus}
    />
  );
}
