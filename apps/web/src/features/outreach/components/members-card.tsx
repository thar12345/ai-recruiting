"use client";

import { useId, useState } from "react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, LockIcon, UsersIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type MembersData,
  type MembersGate,
  type MembersSummary,
  type MembersView,
} from "../members-view-model";
import type { PublishedSelection } from "../publish-selection-state";
import { MembersAttentionBadge } from "./members-attention-badge";
import { LatestMembersBatch, MembersHistory } from "./members-batches";
import { MembersRefresher, MembersRefreshProvider } from "./members-refresher";
import { PublishEntry } from "./publish-entry";
import { MembersCounts } from "./members-status";
import { MembersTable } from "./members-table";
import { LinkedInMembersSummary } from "./linkedin-members-summary";

const phaseKeys = {
  working: "phase.working",
  enriched: "phase.enriched",
  attention: "phase.attention",
  live: "phase.live",
  unavailable: "phase.unavailable",
} as const;

function MembersSummaryLine({
  summary,
  gate,
}: {
  summary: MembersSummary;
  gate: MembersGate;
}) {
  const t = useTranslations("Product.Outreach.members");
  if (summary.kind === "archived")
    return (
      <p className="text-muted-foreground">
        {t("summary.archived", { count: summary.total })}
      </p>
    );
  if (summary.kind === "members")
    return (
      <div className="space-y-2">
        <p className="font-medium">
          {t("summary.members", { count: summary.total })}
        </p>
        <MembersCounts counts={summary.counts} />
      </div>
    );
  if (gate === "no_sequence")
    return <p className="text-muted-foreground">{t("summary.noSequence")}</p>;
  if (gate === "review_needed")
    return <p className="text-muted-foreground">{t("summary.reviewNeeded")}</p>;
  if (summary.readyCount === null)
    return (
      <p className="text-muted-foreground">{t("summary.poolUnavailable")}</p>
    );
  return (
    <p className="text-muted-foreground">
      {summary.readyCount === 0
        ? t("summary.poolEmpty")
        : t("summary.poolWaiting", { count: summary.readyCount })}
    </p>
  );
}

function MembersBody({
  view,
  gate,
  onDismissed,
  triageEnabled,
}: {
  view: MembersView;
  gate: MembersGate;
  onDismissed: (batchId: string) => void;
  triageEnabled: boolean;
}) {
  const t = useTranslations("Product.Outreach.members");
  // Only the newest batch can be a banner. Dismissing it cannot resurrect an older batch.
  const latest =
    view.batches.status === "available" ? view.batches.value[0] : undefined;
  return (
    <div className="min-w-0 space-y-4">
      {view.archived ? (
        <Alert variant="info" role="status">
          <AlertTitle>{t("archived")}</AlertTitle>
        </Alert>
      ) : null}
      {view.campaignPaused && !view.archived ? (
        <p className="font-medium">{t("campaignPaused")}</p>
      ) : null}
      {!view.archived && gate === "review_needed" ? (
        <p className="text-muted-foreground">{t("reviewNeeded")}</p>
      ) : null}
      {!view.archived && gate === "unavailable" ? (
        <p className="text-muted-foreground">{t("gateUnavailable")}</p>
      ) : null}
      {view.total === 0 ? (
        <div className="space-y-2 rounded-lg border border-dashed p-5">
          <UsersIcon
            aria-hidden="true"
            className="size-5 text-muted-foreground"
          />
          <p>
            {gate === "no_sequence" && !view.archived
              ? t("noSequence")
              : view.summary.kind === "empty" &&
                  view.summary.readyCount !== null
                ? view.summary.readyCount > 0
                  ? t("poolWaiting", { count: view.summary.readyCount })
                  : t("poolEmpty")
                : t("noMembers")}
          </p>
        </div>
      ) : null}
      {latest !== undefined && !view.archived ? (
        <LatestMembersBatch
          key={latest.id}
          batch={latest}
          view={view}
          onDismissed={onDismissed}
          enrichmentRetryAvailable={gate !== "brain_locked"}
        />
      ) : null}
      {view.total > 0 ? (
        <>
          {view.preLaunch ? (
            <div className="space-y-2 rounded-lg bg-muted/50 p-3">
              <h4 className="type-label font-medium">{t("totals")}</h4>
              <MembersCounts counts={view.totals} />
            </div>
          ) : null}
          {!view.enrichmentAvailable ? (
            <p className="type-caption text-muted-foreground">
              {t("enrichmentUnavailable")}
            </p>
          ) : null}
          {!view.preLaunch && !view.sendingAvailable ? (
            <p className="type-caption text-muted-foreground">
              {t("sendingUnavailable")}
            </p>
          ) : null}
          {!view.preLaunch && view.notSendingReason !== null ? (
            <p className="type-caption text-muted-foreground">
              {t(`notSending.${view.notSendingReason}`)}
            </p>
          ) : null}
          <MembersTable
            view={view}
            emailActionsAvailable={gate !== "brain_locked"}
            triageEnabled={triageEnabled}
          />
        </>
      ) : null}
      <LinkedInMembersSummary data={view.linkedinSummary} />
      <MembersHistory view={view} />
    </div>
  );
}

export function MembersCard({
  data,
  gate,
  refreshSending = false,
  sendingLapseMilliseconds = null,
  triageUnmatchedHref = null,
}: {
  data: MembersData;
  gate: MembersGate;
  /** Keep provider progress recoverable when the Sending setup refresh owner cannot mount. */
  refreshSending?: boolean;
  /** Milliseconds until settled provider evidence lapses, such as a confirmed archived stop's readback. */
  sendingLapseMilliseconds?: number | null;
  /**
   * The Role's unmatched replies in Triage, present only while the Triage
   * inbox gate is open. Null keeps the "not available here yet" copy.
   */
  triageUnmatchedHref?: Route | null;
}) {
  const t = useTranslations("Product.Outreach.members");
  const sequenceT = useTranslations("Product.Outreach.sequence");
  const headingId = useId();
  const [dismissedBatchId, setDismissedBatchId] = useState<string | null>(null);
  const [published, setPublished] = useState<PublishedSelection | null>(null);
  const [acknowledgedCount, setAcknowledgedCount] = useState(0);
  function onDismissed(batchId: string) {
    setDismissedBatchId(batchId);
    document.getElementById(headingId)?.focus({ preventScroll: true });
  }
  // The control disappears once the server clears the tag, so focus moves to
  // the card heading rather than being lost with it.
  function onBouncesAcknowledged() {
    setAcknowledgedCount((count) => count + 1);
    document.getElementById(headingId)?.focus({ preventScroll: true });
  }
  function onPublished(result: PublishedSelection) {
    setPublished(result);
  }
  const phaseVariant =
    data.status === "ready" &&
    data.view.summary.kind === "members" &&
    data.view.summary.phase === "attention"
      ? "warning"
      : "secondary";
  const brainLocked =
    data.status === "ready" && !data.view.archived && gate === "brain_locked";
  const hasLinkedIn =
    data.status === "ready" &&
    (data.view.linkedinSummary?.status === "unavailable" ||
      (data.view.linkedinSummary?.status === "available" &&
        data.view.linkedinSummary.summary.totalMembers > 0) ||
      data.view.rows.some((member) => member.linkedin !== undefined));
  const locked = brainLocked && !hasLinkedIn;
  return (
    <MembersRefreshProvider
      settledLapseMilliseconds={sendingLapseMilliseconds}
      pendingMembers={
        refreshSending ||
        (data.status === "ready" &&
          !data.view.archived &&
          !locked &&
          data.view.pending)
      }
    >
      <section
        aria-labelledby={headingId}
        className="min-w-0"
        data-testid="members-card"
      >
        <Card size="sm" className="min-w-0">
          <CardHeader className="min-w-0 gap-3">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <CardTitle>
                <h3 id={headingId} tabIndex={-1} className="outline-offset-4">
                  {t("title")}
                </h3>
              </CardTitle>
              {/* This row is measured for containment at 320px with doubled
                  text. Every control in it wraps, so each one changes the width
                  available to the others: a control is only known to fit once
                  that browser check has run with it present, and a control that
                  fits beside one neighbour proves nothing about three. Give a
                  control added here the wrapping classes its neighbours use,
                  and run the containment case rather than reasoning about it. */}
              {!locked ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {/* A control in this header that opens a dialog is enabled
                      only when that dialog can act on something; otherwise it is
                      present and aria-disabled, never enabled-but-inert.
                      Publishing needs an open gate and a Ready pool with
                      somebody in it, and the card body beside it already names
                      whichever is missing. An unknown pool is not an empty one,
                      so it stays enabled and the dialog reports what it finds. */}
                  {data.status === "ready" &&
                  !data.view.archived &&
                  !brainLocked ? (
                    <PublishEntry
                      roleId={data.view.roleId}
                      gate={gate}
                      archived={data.view.archived}
                      preLaunch={data.view.preLaunch}
                      hasPublishedMembers={data.view.total > 0}
                      unavailable={
                        gate !== "open" ||
                        (data.view.summary.kind === "empty" &&
                          data.view.summary.readyCount === 0)
                      }
                      onPublished={onPublished}
                    />
                  ) : null}
                  <MembersRefresher retry={data.status !== "ready"} />
                </div>
              ) : null}
            </div>
            {data.status === "ready" && !locked ? (
              <>
                <MembersSummaryLine summary={data.view.summary} gate={gate} />
                {data.view.unmatchedReplies !== null &&
                data.view.unmatchedReplies > 0 ? (
                  triageUnmatchedHref === null ? (
                    <p className="type-caption text-muted-foreground">
                      {t("unmatchedReplies", {
                        count: data.view.unmatchedReplies,
                      })}
                    </p>
                  ) : (
                    <p className="type-caption">
                      <Link
                        href={triageUnmatchedHref}
                        className="font-medium text-primary underline underline-offset-4 hover:text-primary-hover"
                      >
                        {t("unmatchedRepliesTriage", {
                          count: data.view.unmatchedReplies,
                        })}
                      </Link>
                    </p>
                  )
                ) : null}
                {data.view.summary.kind === "members" &&
                !brainLocked &&
                data.view.summary.phase === "attention" &&
                data.view.summary.acknowledgeBouncesToken !== null &&
                !data.view.archived ? (
                  <MembersAttentionBadge
                    key={data.view.summary.acknowledgeBouncesToken}
                    label={t(phaseKeys.attention)}
                    roleId={data.view.roleId}
                    token={data.view.summary.acknowledgeBouncesToken}
                    onAcknowledged={onBouncesAcknowledged}
                  />
                ) : data.view.summary.kind === "members" ? (
                  <Badge
                    variant={phaseVariant}
                    className="h-auto max-w-full whitespace-normal motion-reduce:transition-none"
                  >
                    {t(phaseKeys[data.view.summary.phase])}
                  </Badge>
                ) : data.view.archived ? (
                  <Badge variant="secondary">{t("phase.archived")}</Badge>
                ) : null}
              </>
            ) : null}
          </CardHeader>
          <CardContent className="min-w-0">
            {/* More than one message shares this region, so a substring
                assertion against it proves only that one of them is present.
                Assert its content exactly, and add the next message knowing
                that it silently widens what existing assertions here allow. */}
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="sr-only"
            >
              {dismissedBatchId !== null ? (
                <span key={dismissedBatchId}>{t("dismissedSuccess")}</span>
              ) : null}
              {/* The stored batch summary is the visible result; this only says
                  that the confirmed batch arrived, and counts what committed. */}
              {acknowledgedCount > 0 ? (
                <span key={`acknowledged-${acknowledgedCount}`}>
                  {t("acknowledgeBounces.success")}
                </span>
              ) : null}
              {published !== null ? (
                <span key={published.batchId}>
                  {t("publishedSuccess", { count: published.publishedCount })}
                </span>
              ) : null}
            </div>
            {data.status !== "ready" ? (
              <Alert variant="destructive" role="alert">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>
                  {data.status === "not_found"
                    ? t("notFoundTitle")
                    : t("unavailableTitle")}
                </AlertTitle>
                <AlertDescription>
                  {data.status === "not_found"
                    ? t("notFoundDescription")
                    : t("unavailableDescription")}
                </AlertDescription>
              </Alert>
            ) : locked ? (
              <Alert variant="info" role="status">
                <LockIcon aria-hidden="true" />
                <AlertTitle>{sequenceT("brainLocked.title")}</AlertTitle>
                <AlertDescription>
                  {sequenceT("brainLocked.description")}
                </AlertDescription>
              </Alert>
            ) : (
              <>
                {brainLocked ? (
                  <Alert variant="info" role="status">
                    <LockIcon aria-hidden="true" />
                    <AlertTitle>{sequenceT("brainLocked.title")}</AlertTitle>
                    <AlertDescription>
                      {sequenceT("brainLocked.description")}
                    </AlertDescription>
                  </Alert>
                ) : null}
                <MembersBody
                  view={data.view}
                  gate={gate}
                  onDismissed={onDismissed}
                  triageEnabled={triageUnmatchedHref !== null}
                />
              </>
            )}
          </CardContent>
        </Card>
      </section>
    </MembersRefreshProvider>
  );
}

export function MembersSkeleton() {
  const t = useTranslations("Product.Outreach.members");
  return (
    <section aria-label={t("title")} aria-busy="true">
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <Skeleton
            className="h-4 w-2/3 motion-reduce:animate-none"
            aria-hidden="true"
          />
        </CardHeader>
        <CardContent className="space-y-3">
          <span className="sr-only">{t("loading")}</span>
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton
              key={row}
              className="h-10 w-full motion-reduce:animate-none"
              aria-hidden="true"
            />
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
