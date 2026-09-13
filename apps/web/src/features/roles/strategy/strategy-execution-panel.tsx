"use client";

import {
  type ReactNode,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { normalizeStrategyReason } from "@provena/domain";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CircleHelpIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkStrategyIndexedValuesAction } from "./strategy-indexed-preflight-actions";
import { StrategyPoolProbeForm } from "@/features/roles/strategy/strategy-pool-probe-form";
import { confirmStrategyCompatibilityAction } from "@/features/roles/strategy/strategy-compatibility-actions";
import {
  idleStrategyCompatibilityActionState,
  type StrategyCompatibilityActionErrorCode,
  type StrategyCompatibilityReviewView,
  type StrategyExecutionPanelState,
  type StrategyExecutionView,
} from "@/features/roles/strategy/strategy-execution-state";

function errorMessageKey(code: StrategyCompatibilityActionErrorCode) {
  const keys = {
    conflict: "conflict",
    inactive: "inactive",
    invalid: "invalid",
    not_found: "notFound",
    repair_required: "repairRequired",
    unavailable: "unavailable",
    unsupported: "unsupported",
    upstream_stale: "upstreamStale",
    warning_required: "warningRequired",
  } as const satisfies Record<StrategyCompatibilityActionErrorCode, string>;
  return keys[code];
}

function blockerText(
  code:
    | "account_denied"
    | "account_not_configured"
    | "account_stale"
    | "account_unavailable"
    | "indexed_value_mismatch"
    | "invalid_strategy"
    | "strategy_requires_compatibility_review"
    | "unsupported_strategy_contract_pair",
  t: ReturnType<
    typeof useTranslations<"Product.Role.sourcing.strategy.execution">
  >,
) {
  const keys = {
    account_denied: "blockers.accountDenied",
    account_not_configured: "blockers.accountNotConfigured",
    account_stale: "blockers.accountStale",
    account_unavailable: "blockers.accountUnavailable",
    indexed_value_mismatch: "blockers.indexedValueMismatch",
    invalid_strategy: "blockers.invalidStrategy",
    strategy_requires_compatibility_review:
      "blockers.strategyRequiresCompatibilityReview",
    unsupported_strategy_contract_pair: "blockers.unsupportedContract",
  } as const;
  return t(keys[code]);
}

function readinessCopy(
  readiness: StrategyExecutionView,
  t: ReturnType<
    typeof useTranslations<"Product.Role.sourcing.strategy.execution">
  >,
) {
  const copy = {
    account_unavailable: {
      description: t("states.accountUnavailable.description"),
      label: t("states.accountUnavailable.label"),
      variant: "warning" as const,
    },
    activation_required: {
      description: t("states.activationRequired.description"),
      label: t("states.activationRequired.label"),
      variant: "secondary" as const,
    },
    repair_required: {
      description: t("states.repairRequired.description"),
      label: t("states.repairRequired.label"),
      variant: "warning" as const,
    },
    strategy_missing: {
      description: t("states.strategyMissing.description"),
      label: t("states.strategyMissing.label"),
      variant: "secondary" as const,
    },
    supported: {
      description: t("states.supported.description"),
      label: t("states.supported.label"),
      variant: "success" as const,
    },
    unapproved: {
      description: t("states.unapproved.description"),
      label: t("states.unapproved.label"),
      variant: "secondary" as const,
    },
    upstream_stale: {
      description: t("states.upstreamStale.description"),
      label: t("states.upstreamStale.label"),
      variant: "warning" as const,
    },
    value_check_required: {
      description: t("states.valueCheckRequired.description"),
      label: t("states.valueCheckRequired.label"),
      variant: "info" as const,
    },
  };
  return copy[readiness.outcome];
}

function CompatibilityDialog({
  idempotencyKey,
  onOpenChange,
  open,
  review,
}: Readonly<{
  idempotencyKey: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  review: Extract<StrategyCompatibilityReviewView, { outcome: "proposed" }>;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.execution");
  const router = useRouter();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const successHandledRef = useRef(false);
  const reasonId = useId();
  const warningId = useId();
  const [reason, setReason] = useState("");
  const [warningAcknowledged, setWarningAcknowledged] = useState(
    review.warnings.length === 0,
  );
  const [state, action, pending] = useActionState(
    confirmStrategyCompatibilityAction,
    idleStrategyCompatibilityActionState,
  );
  const reasonValid = normalizeStrategyReason(reason) !== null;

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success" && !successHandledRef.current) {
      successHandledRef.current = true;
      onOpenChange(false);
      // confirmStrategyCompatibilityAction does not revalidate the route, so
      // this refresh is the only way the repaired version reaches the page.
      router.refresh();
      document.getElementById("strategy-execution-title")?.focus();
    }
  }, [onOpenChange, router, state]);

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen && pending) return;
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"
        closeDisabled={pending}
        closeLabel={t("repair.close")}
      >
        <DialogHeader>
          <DialogTitle>{t("repair.title")}</DialogTitle>
          <DialogDescription>{t("repair.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {review.changes.map((change) => (
            <section
              aria-labelledby={`strategy-compatibility-${change.block}-title`}
              className="flex flex-col gap-3 rounded-lg border p-4"
              key={change.block}
            >
              <h3
                className="font-heading type-card-title font-semibold"
                id={`strategy-compatibility-${change.block}-title`}
              >
                {change.block === "filters"
                  ? t("repair.filtersTitle")
                  : t("repair.criteriaTitle")}
              </h3>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="type-label text-muted-foreground">
                    {change.block === "filters"
                      ? review.base.expectedFiltersSchemaVersion === 1
                        ? t("repair.beforeFiltersV1")
                        : t("repair.beforeFiltersV2")
                      : t("repair.before")}
                  </p>
                  <p className="break-words whitespace-pre-wrap">
                    {change.before}
                  </p>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="type-label text-muted-foreground">
                    {change.block === "filters"
                      ? t("repair.afterFiltersV3")
                      : t("repair.after")}
                  </p>
                  <p className="break-words whitespace-pre-wrap">
                    {change.after}
                  </p>
                </div>
              </div>
            </section>
          ))}
          {review.warnings.length === 0 ? (
            <p className="text-muted-foreground">
              {t("repair.noSemanticWarning")}
            </p>
          ) : (
            <Alert variant="warning">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertTitle>{t("repair.warningTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col gap-2">
                <p>{t("repair.warningDescription")}</p>
                <ul className="list-disc pl-5">
                  {review.warnings.flatMap((warning) =>
                    warning.filterIds.map((filterId) => (
                      <li className="font-mono type-caption" key={filterId}>
                        {filterId}
                      </li>
                    )),
                  )}
                </ul>
              </AlertDescription>
            </Alert>
          )}
        </div>

        <form action={action} className="flex flex-col gap-4">
          <input
            name="expectedContentChecksum"
            type="hidden"
            value={review.base.expectedContentChecksum}
          />
          <input
            name="expectedCurrentVersionId"
            type="hidden"
            value={review.base.expectedCurrentVersionId}
          />
          <input
            name="expectedFiltersSchemaVersion"
            type="hidden"
            value={review.base.expectedFiltersSchemaVersion}
          />
          <input
            name="expectedMappingContractId"
            type="hidden"
            value={review.base.expectedMappingContractId}
          />
          <input
            name="expectedRootLockVersion"
            type="hidden"
            value={review.base.expectedRootLockVersion}
          />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          <input
            name="proposalChecksum"
            type="hidden"
            value={review.proposalChecksum}
          />
          <input name="roleId" type="hidden" value={review.base.roleId} />
          {warningAcknowledged ? (
            <input name="warningAcknowledged" type="hidden" value="true" />
          ) : null}

          <div className="flex flex-col gap-1">
            <Label htmlFor={reasonId}>{t("repair.reasonLabel")}</Label>
            <Input
              aria-describedby={`${reasonId}-help`}
              autoComplete="off"
              id={reasonId}
              maxLength={500}
              name="reason"
              onChange={(event) => setReason(event.target.value)}
              required
              value={reason}
            />
            <p
              className="type-caption text-muted-foreground"
              id={`${reasonId}-help`}
            >
              {t("repair.reasonHelp")}
            </p>
          </div>

          {review.warnings.length > 0 ? (
            <div className="flex items-start gap-2 rounded-md border p-3">
              <input
                checked={warningAcknowledged}
                className="mt-1 size-4 accent-primary"
                id={warningId}
                onChange={(event) =>
                  setWarningAcknowledged(event.target.checked)
                }
                type="checkbox"
              />
              <Label className="leading-snug" htmlFor={warningId}>
                {t("repair.acknowledge")}
              </Label>
            </div>
          ) : null}

          {state.status === "error" ? (
            <Alert ref={feedbackRef} tabIndex={-1} variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>{t("repair.errorTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>{t(`repair.errors.${errorMessageKey(state.code)}`)}</span>
                <span className="font-mono type-caption break-all">
                  {t("repair.correlation", { id: state.correlationId })}
                </span>
              </AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <DialogClose
              render={
                <Button disabled={pending} type="button" variant="outline" />
              }
            >
              {t("repair.cancel")}
            </DialogClose>
            <Button
              disabled={!reasonValid || !warningAcknowledged || pending}
              type="submit"
            >
              <CheckCircle2Icon aria-hidden="true" />
              {pending ? t("repair.saving") : t("repair.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function IndexedPreflightForm({
  roleId,
  strategyVersionId,
}: Readonly<{ roleId: string; strategyVersionId: string }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.execution.checks");
  const [state, action, pending] = useActionState(
    checkStrategyIndexedValuesAction,
    null,
  );
  return (
    <form action={action} className="mt-3 flex flex-col items-start gap-2">
      <input name="roleId" type="hidden" value={roleId} />
      <input name="strategyVersionId" type="hidden" value={strategyVersionId} />
      <Button disabled={pending} variant="outline" type="submit">
        {pending ? t("checking") : t("check")}
      </Button>
      <p className="type-caption text-muted-foreground">
        {pending ? t("checkingPause") : t("bound")}
      </p>
      {state === null || pending ? null : (
        <p role="status" className="type-caption">
          {state.outcome === "waiting" &&
          state.remainingCount !== null &&
          state.retryAfterSeconds !== null
            ? t("results.waitingProgress", {
                count: state.checkedCount,
                remaining: state.remainingCount,
                seconds: state.retryAfterSeconds,
              })
            : state.outcome === "checked" && state.remainingCount !== null
              ? t("results.checkedProgress", {
                  count: state.checkedCount,
                  remaining: state.remainingCount,
                })
              : t(`results.${state.outcome}`, {
                  count: String(state.checkedCount),
                })}
        </p>
      )}
    </form>
  );
}

export function StrategyExecutionPanel({
  roleId,
  idempotencyKey,
  state,
}: Readonly<{
  idempotencyKey: string;
  roleId?: string;
  state: StrategyExecutionPanelState;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.execution");
  const launcherRef = useRef<HTMLButtonElement>(null);
  const [repairOpen, setRepairOpen] = useState(false);

  if (state.status === "unavailable") {
    return (
      <section
        aria-labelledby="strategy-execution-title"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3
              className="font-heading type-card-title font-semibold"
              id="strategy-execution-title"
              tabIndex={-1}
            >
              {t("title")}
            </h3>
            <p className="text-muted-foreground">
              {t("states.readUnavailable.description")}
            </p>
          </div>
          <Badge variant="warning">{t("states.readUnavailable.label")}</Badge>
        </div>
        <p className="type-caption text-muted-foreground">{t("noEstimate")}</p>
      </section>
    );
  }

  const copy = readinessCopy(state.readiness, t);
  const compatibility = state.compatibility;
  const hasEvidence =
    "expectedMissingCandidateEvidence" in state.readiness &&
    state.readiness.expectedMissingCandidateEvidence.length > 0;

  return (
    <section
      aria-labelledby="strategy-execution-title"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3
            className="font-heading type-card-title font-semibold"
            id="strategy-execution-title"
            tabIndex={-1}
          >
            {t("title")}
          </h3>
          <p className="text-muted-foreground">{copy.description}</p>
        </div>
        <Badge variant={copy.variant}>{copy.label}</Badge>
      </div>

      {state.readiness.exactVersionId === null ? null : (
        <p className="type-caption text-muted-foreground">
          {t("exactVersion")}{" "}
          <code className="font-mono break-all text-foreground">
            {state.readiness.exactVersionId}
          </code>
        </p>
      )}

      {"blockers" in state.readiness && state.readiness.blockers.length > 0 ? (
        <Alert variant="warning">
          <ShieldAlertIcon aria-hidden="true" />
          <AlertTitle>{t("blockers.title")}</AlertTitle>
          <AlertDescription>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {state.readiness.blockers.map((item, index) => (
                <li key={`${item.code}:${item.filterId ?? index}`}>
                  {blockerText(item.code, t)}
                  {item.field === null ? null : (
                    <span className="font-mono type-caption">
                      {item.filterId === null
                        ? t("fieldReference", { field: item.field })
                        : t("filterReference", {
                            field: item.field,
                            filterId: item.filterId,
                          })}
                    </span>
                  )}
                  {item.requestedValue === null ? null : (
                    <span className="ml-1">
                      {t("requestedValue", { value: item.requestedValue })}
                    </span>
                  )}
                  {item.suggestions.length === 0 ? null : (
                    <span className="ml-1">
                      {t("suggestions", {
                        values: item.suggestions.join(", "),
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {state.readiness.outcome === "value_check_required" ? (
        <Alert>
          <CircleHelpIcon aria-hidden="true" />
          <AlertTitle>{t("checks.title")}</AlertTitle>
          <AlertDescription>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {state.readiness.checks.map((check) => (
                <li
                  key={`${check.filterId}:${check.field}:${check.requestedValue}`}
                >
                  {t.rich("checks.item", {
                    field: check.field,
                    filterId: check.filterId,
                    reference: (chunks: ReactNode) => (
                      <code className="font-mono type-caption">{chunks}</code>
                    ),
                    requestedValue: check.requestedValue,
                  })}
                </li>
              ))}
            </ul>
            {roleId === undefined ? null : (
              <IndexedPreflightForm
                roleId={roleId}
                strategyVersionId={state.readiness.exactVersionId}
              />
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {hasEvidence ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("evidence.title")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <p>{t("evidence.description")}</p>
            <ul className="list-disc pl-5">
              {state.readiness.expectedMissingCandidateEvidence.map((field) => (
                <li className="font-mono type-caption" key={field}>
                  {field}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {roleId === undefined ||
      state.readiness.exactVersionId === null ? null : (
        <StrategyPoolProbeForm
          roleId={roleId}
          strategyVersionId={state.readiness.exactVersionId}
        />
      )}

      {compatibility.outcome === "manual_repair_required" ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("manualRepair.title")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <p>{t("manualRepair.description")}</p>
            <ul className="list-disc pl-5">
              {compatibility.blockers.map((item, index) => (
                <li key={`${item.code}:${item.path ?? index}`}>
                  {t(`manualRepair.blockers.${item.code}`)}
                  {item.path === null ? null : (
                    <code className="font-mono type-caption">
                      {t("manualRepair.path", { path: item.path })}
                    </code>
                  )}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {compatibility.outcome === "proposed" ? (
        <Button
          className="self-start"
          onClick={(event) => {
            launcherRef.current = event.currentTarget;
            setRepairOpen(true);
          }}
          type="button"
          variant="outline"
        >
          {t("repair.open")}
        </Button>
      ) : null}

      <p className="type-caption text-muted-foreground">{t("noEstimate")}</p>

      {repairOpen && compatibility.outcome === "proposed" ? (
        <CompatibilityDialog
          idempotencyKey={idempotencyKey}
          onOpenChange={(open) => {
            if (!open) {
              setRepairOpen(false);
              launcherRef.current?.focus();
            }
          }}
          open
          review={compatibility}
        />
      ) : null}
    </section>
  );
}
