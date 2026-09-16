"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";

import type { StrategyExpansionWorkspace } from "@provena/contracts/browser";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import {
  confirmStrategyExpansionAction,
  rejectStrategyExpansionAction,
  requestStrategyExpansionAction,
} from "./strategy-expansion-actions";
import { idleStrategyExpansionActionState } from "./strategy-expansion-state";

type Proposal = StrategyExpansionWorkspace["proposals"][number];

const proposalStatusMessageKeys = Object.freeze({
  confirmed: "confirmed",
  edited: "edited",
  evidence_limited: "evidenceLimited",
  failed: "failed",
  generating: "generating",
  no_change: "noChange",
  pending: "pending",
  rejected: "rejected",
  stale: "stale",
} as const);

function ResultMessage({
  status,
}: Readonly<{ code: string; status: "error" | "idle" | "success" }>) {
  const t = useTranslations("Product.Role.sourcing.expansion");
  if (status === "idle") return null;
  return (
    <p
      aria-live="polite"
      className={
        status === "error" ? "text-sm text-destructive" : "text-sm text-success"
      }
    >
      {status === "error" ? t("error") : t("success")}
    </p>
  );
}

function ProposalCard({
  actionIdempotencyKey,
  proposal,
  roleId,
  strategyRootLockVersion,
}: Readonly<{
  actionIdempotencyKey: string;
  proposal: Proposal;
  roleId: string;
  strategyRootLockVersion: number | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.expansion");
  const [open, setOpen] = useState(false);
  const [confirmState, confirmAction, confirmPending] = useActionState(
    confirmStrategyExpansionAction,
    idleStrategyExpansionActionState,
  );
  const [rejectState, rejectAction, rejectPending] = useActionState(
    rejectStrategyExpansionAction,
    idleStrategyExpansionActionState,
  );
  const [afterState, setAfterState] = useState(
    proposal.afterState === null
      ? ""
      : JSON.stringify(proposal.afterState, null, 2),
  );
  const actionable =
    proposal.status === "pending" &&
    proposal.afterState !== null &&
    proposal.proposalChecksum !== null &&
    strategyRootLockVersion !== null;
  return (
    <div className="space-y-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{t("proposalTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {t("proposalSummary", {
              blocks:
                proposal.changedBlocks
                  .map((block) => t(`blocks.${block}`))
                  .join(", ") || t("none"),
              count: proposal.qualifiedCount,
            })}
          </p>
        </div>
        <Badge variant="secondary">
          {t(`statuses.${proposalStatusMessageKeys[proposal.status]}`)}
        </Badge>
      </div>
      <p className="text-sm">{proposal.explanation}</p>
      {proposal.warnings.map((warning) => (
        <Alert key={`${warning.code}:${warning.message}`} variant="warning">
          <AlertTitle>{t("warningTitle")}</AlertTitle>
          <AlertDescription>{warning.message}</AlertDescription>
        </Alert>
      ))}
      {actionable ? (
        <Button onClick={() => setOpen(true)} type="button">
          {t("review")}
        </Button>
      ) : null}
      {proposal.status === "stale" ? (
        <p className="text-sm text-muted-foreground">{t("stale")}</p>
      ) : null}
      <Dialog onOpenChange={setOpen} open={open && actionable}>
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"
          closeDisabled={confirmPending || rejectPending}
        >
          <DialogHeader>
            <DialogTitle>{t("dialogTitle")}</DialogTitle>
            <DialogDescription>{t("dialogDescription")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("before")}</h3>
              <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
                {proposal.baseState === null
                  ? t("baseUnavailable")
                  : JSON.stringify(proposal.baseState, null, 2)}
              </pre>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("after")}</h3>
              <Textarea
                aria-label={t("after")}
                className="min-h-72 font-mono text-xs"
                onChange={(event) => setAfterState(event.target.value)}
                value={afterState}
              />
            </section>
          </div>
          <form action={confirmAction} className="space-y-3">
            <input name="afterState" type="hidden" value={afterState} />
            <input name="roleId" type="hidden" value={roleId} />
            <input
              name="proposalId"
              type="hidden"
              value={proposal.proposalId}
            />
            <input
              name="completionRevisionId"
              type="hidden"
              value={proposal.completionRevisionId}
            />
            <input
              name="countsChecksum"
              type="hidden"
              value={proposal.countsChecksum}
            />
            <input
              name="baseStrategyVersionId"
              type="hidden"
              value={proposal.baseStrategyVersionId}
            />
            <input
              name="strategyRootLockVersion"
              type="hidden"
              value={strategyRootLockVersion ?? ""}
            />
            <input
              name="proposalChecksum"
              type="hidden"
              value={proposal.proposalChecksum ?? ""}
            />
            <input
              name="idempotencyKey"
              type="hidden"
              value={actionIdempotencyKey}
            />
            <label className="space-y-1 text-sm font-medium">
              {t("reason")}
              <Input maxLength={500} name="memberReason" required />
            </label>
            {proposal.firmConstraintWarning ? (
              <label className="flex items-start gap-2 text-sm">
                <input name="warningAcknowledged" required type="checkbox" />
                <span>{t("acknowledge")}</span>
              </label>
            ) : null}
            <ResultMessage {...confirmState} />
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>
                {t("cancel")}
              </DialogClose>
              <Button disabled={confirmPending} type="submit">
                {confirmPending ? t("applying") : t("apply")}
              </Button>
            </DialogFooter>
          </form>
          <form action={rejectAction} className="space-y-3 border-t pt-4">
            <input name="roleId" type="hidden" value={roleId} />
            <input
              name="proposalId"
              type="hidden"
              value={proposal.proposalId}
            />
            <input
              name="proposalChecksum"
              type="hidden"
              value={proposal.proposalChecksum ?? ""}
            />
            <input
              name="idempotencyKey"
              type="hidden"
              value={actionIdempotencyKey}
            />
            <label className="space-y-1 text-sm font-medium">
              {t("rejectReason")}
              <Input maxLength={500} name="memberReason" required />
            </label>
            <ResultMessage {...rejectState} />
            <Button
              disabled={rejectPending}
              type="submit"
              variant="destructive"
            >
              {rejectPending ? t("rejecting") : t("reject")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function StrategyExpansionPanel({
  actionIdempotencyKeys,
  requestIdempotencyKey,
  roleId,
  workspace,
}: Readonly<{
  actionIdempotencyKeys: Readonly<Record<string, string>>;
  requestIdempotencyKey: string;
  roleId: string;
  workspace: StrategyExpansionWorkspace;
}>) {
  const t = useTranslations("Product.Role.sourcing.expansion");
  const [requestState, requestAction, requestPending] = useActionState(
    requestStrategyExpansionAction,
    idleStrategyExpansionActionState,
  );
  const completion = workspace.latestCompletion;
  const currentProposal = workspace.proposals.find(
    (proposal) =>
      completion !== null &&
      proposal.completionRevisionId === completion.completionRevisionId &&
      proposal.countsChecksum === completion.countsChecksum &&
      proposal.baseStrategyVersionId === workspace.currentStrategyVersionId,
  );
  const retry =
    currentProposal?.status === "failed" ? currentProposal.retry : null;
  const alertVariant = workspace.eligible
    ? ("warning" as const)
    : ("default" as const);
  const coverageMessage =
    completion === null
      ? null
      : completion.medianEvidenceCoverage === null
        ? t("coverageUnknown")
        : t("coverage", { percent: completion.medianEvidenceCoverage });
  return (
    <Card aria-labelledby="strategy-expansion-title">
      <CardHeader>
        <CardTitle>
          <h2 id="strategy-expansion-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {completion === null ? (
          <p className="text-sm text-muted-foreground">{t("noCompletion")}</p>
        ) : (
          <Alert variant={alertVariant}>
            <AlertTitle>
              {t("thinTitle", { count: completion.qualifiedCount })}
            </AlertTitle>
            <AlertDescription>
              <span>{t("reasons", { reason: workspace.reason })}</span>
              <span className="ml-1">{coverageMessage}</span>
            </AlertDescription>
          </Alert>
        )}
        {workspace.eligible &&
        completion !== null &&
        (currentProposal === undefined || retry != null) ? (
          <form action={requestAction} className="space-y-3">
            <input name="roleId" type="hidden" value={roleId} />
            <input
              name="sourcingRunId"
              type="hidden"
              value={completion.sourcingRunId}
            />
            <input
              name="completionRevisionId"
              type="hidden"
              value={completion.completionRevisionId}
            />
            <input
              name="countsChecksum"
              type="hidden"
              value={completion.countsChecksum}
            />
            <input
              name="baseStrategyVersionId"
              type="hidden"
              value={workspace.currentStrategyVersionId ?? ""}
            />
            <input
              name="strategyRootLockVersion"
              type="hidden"
              value={workspace.strategyRootLockVersion ?? ""}
            />
            <input
              name="idempotencyKey"
              type="hidden"
              value={requestIdempotencyKey}
            />
            {retry != null ? (
              <>
                <input
                  type="hidden"
                  name="retryProposalId"
                  value={retry.proposalId}
                />
                <input
                  type="hidden"
                  name="retryAiRunId"
                  value={retry.aiRunId}
                />
                <input
                  type="hidden"
                  name="retryReservationMilliUsd"
                  value={retry.reservationMilliUsd}
                />
                <p className="text-sm text-muted-foreground">
                  {t("retryBudget", {
                    amount: (retry.reservationMilliUsd / 1000).toFixed(3),
                  })}
                </p>
              </>
            ) : null}
            <Button disabled={requestPending} type="submit">
              {requestPending
                ? t("requesting")
                : retry != null
                  ? t("retry")
                  : t("request")}
            </Button>
            <ResultMessage {...requestState} />
          </form>
        ) : null}
        {workspace.reason === "coverage_below_minimum" ||
        workspace.reason === "no_eligible_signal" ? (
          <p className="text-sm text-muted-foreground">{t("manualReview")}</p>
        ) : null}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">{t("history")}</h3>
          {workspace.proposals.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            workspace.proposals.map((proposal) => (
              <ProposalCard
                actionIdempotencyKey={
                  actionIdempotencyKeys[proposal.proposalId] ?? ""
                }
                key={proposal.proposalId}
                proposal={proposal}
                roleId={roleId}
                strategyRootLockVersion={workspace.strategyRootLockVersion}
              />
            ))
          )}
        </div>
        <Alert>
          <AlertTitle>{t("nextTitle")}</AlertTitle>
          <AlertDescription>{t("nextDescription")}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function StrategyExpansionPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.expansion");
  return (
    <Card aria-busy="true" className="h-48 animate-pulse">
      <CardHeader>
        <CardTitle>{t("loading")}</CardTitle>
      </CardHeader>
    </Card>
  );
}
