"use client";

import { CircleAlertIcon, CircleHelpIcon, PauseIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  observedProviderCampaignStop,
  providerCampaignIsLive,
  type CampaignSendingStateView,
} from "../campaign-sending-state-view-model";
import { connectedInboxReadinessKey } from "../sending-view-model";
import { ResumeMailboxSendsControl } from "./resume-mailbox-sends-control";

function known<T extends string>(
  value: { kind: "known"; value: T } | { kind: "unknown"; raw: string } | null,
) {
  return value?.kind === "known" ? value.value : null;
}

function transitionBadgeVariant(state: string | null) {
  return state === "failed" ? ("destructive" as const) : ("outline" as const);
}

/** An archived Role names the Instantly read itself, not the last recovery attempt. */
function readAtKey(archived: boolean) {
  return archived ? ("statusReadAt" as const) : ("checkedAt" as const);
}

function notReadKey(archived: boolean) {
  return archived ? ("statusNotRead" as const) : ("notChecked" as const);
}

function mailboxBadgeVariant(
  transitionState: string | null,
  archivedStop: "paused" | "stopped" | null,
) {
  return archivedStop === null
    ? transitionBadgeVariant(transitionState)
    : ("outline" as const);
}

export function CampaignSendingProgress({
  readOnly = false,
  runtimeAvailable,
  view,
}: Readonly<{
  readOnly?: boolean;
  runtimeAvailable: boolean;
  view: CampaignSendingStateView;
}>) {
  const t = useTranslations("Product.Outreach.sending.progress");
  const sending = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  const halted = view.providerCampaigns.filter(
    (provider) => provider.mailboxHealthHalt !== null,
  );
  const archived = known(view.campaignStatus) === "archived";

  return (
    <section
      aria-labelledby="campaign-sending-progress-title"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id="campaign-sending-progress-title"
          className="text-sm font-medium"
        >
          {t("title")}
        </h3>
        <Badge
          variant={view.aggregateState === "live" ? "success" : "secondary"}
        >
          {t(`states.${view.aggregateState}`)}
        </Badge>
      </div>

      {!view.sendingApprovalRecorded &&
      known(view.campaignStatus) === "launched" ? (
        <Alert variant="warning" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("approvalRequired.title")}</AlertTitle>
          <AlertDescription>
            {t("approvalRequired.description")}
          </AlertDescription>
        </Alert>
      ) : null}

      {halted.length > 0 ? (
        <Alert variant="warning" role="status" aria-live="polite">
          <PauseIcon aria-hidden="true" />
          <AlertTitle>{t("halt.title")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>{t("halt.description")}</p>
            {halted.map((provider) => (
              <div
                key={provider.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>{provider.mailboxEmail}</span>
                {!readOnly ? (
                  <ResumeMailboxSendsControl
                    mailbox={provider.mailboxEmail}
                    roleId={view.roleId}
                    runtimeAvailable={runtimeAvailable}
                    sendingInboxId={provider.sendingInboxId}
                    waitingCandidateCount={
                      provider.mailboxHealthHalt?.waitingCandidateCount ?? 0
                    }
                  />
                ) : null}
              </div>
            ))}
          </AlertDescription>
        </Alert>
      ) : null}

      {view.aggregateState === "unknown" ||
      view.aggregateState === "waiting_for_evidence" ? (
        <Alert variant="warning" role="alert" aria-live="assertive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("uncertain.title")}</AlertTitle>
          <AlertDescription>{t("uncertain.description")}</AlertDescription>
        </Alert>
      ) : null}

      <ul
        className="grid gap-2 sm:grid-cols-2"
        aria-label={t("mailboxesLabel")}
      >
        {view.mailboxes.map((mailbox) => {
          if (mailbox.kind === "setup") {
            return (
              <li key={mailbox.value.id} className="rounded-md border p-3">
                <p className="font-medium wrap-anywhere">
                  {mailbox.value.email}
                </p>
                <p className="text-xs text-muted-foreground">
                  {mailbox.value.origin === "client_connected"
                    ? sending(connectedInboxReadinessKey(mailbox.value))
                    : t("setup", {
                        state: t(`setupStates.${mailbox.value.warmupStatus}`),
                      })}
                </p>
                {mailbox.value.origin === "provisioned" &&
                mailbox.value.safeToSendAt ? (
                  <p className="text-xs text-muted-foreground">
                    {t("safeAt", {
                      date: format.dateTime(
                        new Date(mailbox.value.safeToSendAt),
                        "shortDate",
                      ),
                    })}
                  </p>
                ) : null}
              </li>
            );
          }
          const provider = mailbox.value;
          const transitionState = known(
            provider.latestTransition?.state ?? null,
          );
          const transitionStep = known(provider.latestTransition?.step ?? null);
          const launchState = known(provider.launchState);
          const archivedStop = archived
            ? observedProviderCampaignStop(provider)
            : null;
          // A failed step under a confirmed archived stop is history, not an
          // action: Instantly already reads the campaign Paused or Completed.
          const settledFailureCode =
            archivedStop === null
              ? null
              : (provider.latestTransition?.failureCode ?? null);
          // On an archived Role only a mapped Instantly read can show the
          // stop, and failed reads also move lastReconciledAt.
          const readAt = archived
            ? provider.lastStatusReadAt
            : provider.lastReconciledAt;
          // An archived Role's stop counts only through the same readback rule
          // as its banner, so a stopped launch state alone still waits.
          const hasCurrentStateEvidence =
            launchState === "live"
              ? providerCampaignIsLive(provider)
              : launchState === "paused" || launchState === "stopped"
                ? !archived &&
                  provider.currentEvidence.generation &&
                  known(provider.observedState) === launchState
                : true;
          return (
            <li key={provider.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium wrap-anywhere">
                  {provider.mailboxEmail}
                </p>
                <Badge
                  variant={mailboxBadgeVariant(transitionState, archivedStop)}
                >
                  {launchState === null
                    ? t("unknown")
                    : archivedStop === "stopped"
                      ? t("completed")
                      : archivedStop === "paused"
                        ? t("launchStates.paused")
                        : !hasCurrentStateEvidence
                          ? t("waitingForConfirmation")
                          : t(`launchStates.${launchState}`)}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {settledFailureCode !== null
                  ? t("archivedFailure", { code: settledFailureCode })
                  : transitionStep
                    ? t("transition", {
                        step: t(`steps.${transitionStep}`),
                        state:
                          transitionState === null
                            ? t("unknown")
                            : t(`transitionStates.${transitionState}`),
                      })
                    : provider.currentEvidence.generation
                      ? null
                      : t("waitingForConfirmation")}
              </p>
              {provider.latestTransition?.failureCode &&
              settledFailureCode === null ? (
                <Alert variant="destructive" role="alert" className="mt-2">
                  <CircleAlertIcon aria-hidden="true" />
                  <AlertDescription>
                    {t("failure", {
                      code: provider.latestTransition.failureCode,
                    })}
                  </AlertDescription>
                </Alert>
              ) : readAt ? (
                <p className="text-xs text-muted-foreground">
                  {t(readAtKey(archived), {
                    date: format.dateTime(new Date(readAt), "shortDateTime"),
                  })}
                </p>
              ) : (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <CircleHelpIcon aria-hidden="true" className="size-3" />
                  {t(notReadKey(archived))}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
