"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  LoaderCircleIcon,
  LockIcon,
  PauseIcon,
  PenLineIcon,
  SendIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ClientReviewSection } from "@/features/outreach/components/client-review-section";
import { PauseCampaignForm } from "@/features/outreach/components/campaign-controls";
import {
  DraftSequenceButton,
  RedraftButton,
} from "@/features/outreach/components/sequence-draft-controls";
import { SequenceEditor } from "@/features/outreach/components/sequence-editor";
import { SequenceHistorySheet } from "@/features/outreach/components/sequence-history-sheet";
import { SequencePreview } from "@/features/outreach/components/sequence-preview";
import type { CampaignPreviewContext } from "@/features/outreach/sequence-preview-model";
import {
  toCampaignControlTarget,
  type CampaignSequenceStepView,
  type CampaignSequenceSummaryLine,
  type CampaignSequenceVersionView,
  type CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

/**
 * PRD V1-SCR-10's second card. At thirty Roles the collapsed line is read far
 * more often than the card is opened, so the line is the card: one fact, one
 * pill, and expanding is the only action a collapsed row offers.
 *
 * The line itself is decided in the view model rather than here, so the card
 * and any future register cannot phrase the same state differently.
 *
 * The expanded card is the editor once the Role Brain is approved, and read-only
 * otherwise. A launched campaign stays read-only whatever the Brain says and
 * carries one action, which is to
 * pause so the copy can change.
 *
 * The history sits in the expanded card rather than beside the collapsed line:
 * it is what a CPL reaches for after reading the copy, and a Role nobody has
 * written for has no versions to list.
 */

const originKeys = Object.freeze({
  agent_drafted: "agentDrafted",
  cpl_edited: "cplEdited",
  restored: "restored",
} as const satisfies Readonly<
  Record<CampaignSequenceVersionView["origin"], string>
>);

function useSummaryText(): (line: CampaignSequenceSummaryLine) => string {
  const t = useTranslations("Product.Outreach.sequence");
  const format = useFormatter();

  return (line) => {
    switch (line.kind) {
      case "not_written":
        return t("summary.notWritten");
      case "awaiting_company_brain":
        return t("summary.awaitingCompanyBrain");
      case "drafting":
        // The provenance line is the point of this row: it says which versions
        // the copy is being written against. A Role with no readable job
        // description still drafts, so that half is dropped rather than
        // reported as a version nobody has.
        if (
          line.roleBrainVersionNumber === null ||
          line.companyBrainVersionNumber === null
        ) {
          return t("summary.draftingUnversioned");
        }
        return line.jobDescriptionVersionNumber === null
          ? t("summary.draftingWithoutJd", {
              companyBrain: line.companyBrainVersionNumber,
              roleBrain: line.roleBrainVersionNumber,
            })
          : t("summary.drafting", {
              companyBrain: line.companyBrainVersionNumber,
              jobDescription: line.jobDescriptionVersionNumber,
              roleBrain: line.roleBrainVersionNumber,
            });
      case "draft_failed":
        return t("summary.draftFailed", {
          reason: t(`drafting.reasons.${line.failure}`),
        });
      case "unreviewed":
        return t("summary.unreviewed", {
          count: line.stepCount,
          days: format.list(line.dayOffsets.map(String)),
        });
      case "reviewed":
        return line.reviewedBy === null
          ? t("summary.reviewedUnattributed", {
              count: line.stepCount,
              date: format.dateTime(new Date(line.reviewedAt), "shortDate"),
            })
          : t("summary.reviewed", {
              count: line.stepCount,
              date: format.dateTime(new Date(line.reviewedAt), "shortDate"),
              reviewer: line.reviewedBy,
            });
      case "live":
        return line.launchedAt === null
          ? t("summary.liveUndated", {
              count: line.stepCount,
              version: line.versionNumber,
            })
          : t("summary.live", {
              count: line.stepCount,
              date: format.dateTime(new Date(line.launchedAt), "shortDate"),
              version: line.versionNumber,
            });
      case "paused_for_editing":
        return t("summary.pausedForEditing");
    }
  };
}

/**
 * Every pill pairs its colour with an icon and a word, so no state is told
 * apart by colour alone. A sequence nobody has written carries none: there is
 * no status to report until there is copy.
 */
function SequenceStateBadge({
  line,
}: Readonly<{ line: CampaignSequenceSummaryLine }>) {
  const t = useTranslations("Product.Outreach.sequence");

  switch (line.kind) {
    case "not_written":
      return null;
    case "awaiting_company_brain":
      return (
        <Badge variant="info">
          <ClockIcon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.waiting")}
        </Badge>
      );
    case "drafting":
      return (
        <Badge variant="info">
          <LoaderCircleIcon
            data-icon="inline-start"
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
          {t("statuses.working")}
        </Badge>
      );
    case "draft_failed":
      return (
        <Badge variant="destructive">
          <TriangleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.failed")}
        </Badge>
      );
    case "unreviewed":
      return (
        <Badge variant="warning">
          <PenLineIcon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.needsReview")}
        </Badge>
      );
    case "reviewed":
      return (
        <Badge variant="success">
          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.clientReviewed")}
        </Badge>
      );
    case "live":
      return (
        <Badge variant="info">
          <SendIcon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.live")}
        </Badge>
      );
    case "paused_for_editing":
      return (
        <Badge variant="warning">
          <PauseIcon data-icon="inline-start" aria-hidden="true" />
          {t("statuses.paused")}
        </Badge>
      );
  }
}

function StepRow({ step }: Readonly<{ step: CampaignSequenceStepView }>) {
  const t = useTranslations("Product.Outreach.sequence");

  return (
    <li className="flex flex-col gap-1 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-medium">
          {t("steps.stepLabel", { step: step.position })}
        </span>
        <span className="text-xs text-muted-foreground">
          {t("steps.day", { day: step.dayOffset })}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {step.subject === null
          ? t("steps.inheritedSubject")
          : t("steps.subjectLine", {
              subject:
                step.subject === "" ? t("preview.noSubject") : step.subject,
            })}
      </p>
    </li>
  );
}

export function SequenceCard({
  preview,
  runtimeAvailable = false,
  view,
}: Readonly<{
  /** The senders and the facts the preview resolves a body against. */
  preview: CampaignPreviewContext;
  /** Server-validated release admission; isolated renders fail closed. */
  runtimeAvailable?: boolean;
  view: CampaignSequenceView;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const format = useFormatter();
  const router = useRouter();
  const summaryText = useSummaryText();
  const version = view.currentVersion;
  const hasSteps = version !== null && version.steps.length > 0;
  const drafting = view.draft?.inFlight === true;
  const failure = view.draft?.failure ?? null;
  const sourceProvenance = version?.sourceProvenance ?? null;
  const sourceProvenanceVariant =
    sourceProvenance?.stale === true ? "warning" : "info";
  const sourceProvenanceLabels =
    sourceProvenance === null
      ? null
      : [
          sourceProvenance.roleBrainVersionNumber === null
            ? null
            : t("provenance.roleBrain", {
                version: sourceProvenance.roleBrainVersionNumber,
              }),
          sourceProvenance.companyBrainVersionNumber === null
            ? null
            : t("provenance.companyBrain", {
                version: sourceProvenance.companyBrainVersionNumber,
              }),
          sourceProvenance.jobDescriptionVersionNumber === null
            ? null
            : t("provenance.jobDescription", {
                version: sourceProvenance.jobDescriptionVersionNumber,
              }),
        ]
          .filter((label): label is string => label !== null)
          .join(" · ");
  // `screens.md` SC1. Nothing written is two actions, not an empty form: with
  // auto-drafting on Brain approval a CPL reaches this only after a failed
  // draft or on a Role that predates the feature, and both readings of "what
  // now" are offered rather than one being assumed.
  const [writingManually, setWritingManually] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  // PRD V1-OUT-27. Nothing is written against a Brain nobody approved, and the
  // command refuses it at the door, so the card explains rather than offering
  // an editor whose save could only be refused.
  const editable =
    view.roleBrainApproved && view.summaryLine.kind !== "live" && !drafting;
  // A sequence still waiting for a client, or one nobody has written, is the
  // one a CPL came to the tab to act on. Once it is reviewed or live the card
  // leads with its line and stays out of the way.
  const opensExpanded =
    view.summaryLine.kind === "not_written" ||
    view.summaryLine.kind === "awaiting_company_brain" ||
    view.summaryLine.kind === "unreviewed" ||
    view.summaryLine.kind === "draft_failed" ||
    view.summaryLine.kind === "drafting" ||
    view.summaryLine.kind === "paused_for_editing";
  const paused = view.summaryLine.kind === "paused_for_editing";
  const control = toCampaignControlTarget(view);

  // The request action refreshes the route when it queues the work, but the
  // workflow completes later. Keep loading persisted state while this render
  // says the draft is in flight; a refreshed terminal state removes the timer.
  useEffect(() => {
    if (!drafting) return;

    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refreshIfVisible, 2_000);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [drafting, router]);

  return (
    <Collapsible className="group/sequence" defaultOpen={opensExpanded}>
      {/* The border marks the recorded pause; provider confirmation belongs to Sending progress. */}
      <Card className={paused ? "border-warning/40" : undefined} size="sm">
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{summaryText(view.summaryLine)}</CardDescription>
          <CardAction className="flex flex-wrap items-center gap-2">
            <SequenceStateBadge line={view.summaryLine} />
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("toggle")}
                />
              }
            >
              <ChevronDownIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="transition-transform group-data-open/sequence:rotate-180 motion-reduce:transition-none"
              />
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>

        <CollapsibleContent keepMounted={editorDirty}>
          <CardContent className="flex flex-col gap-4">
            {view.summaryLine.kind === "paused_for_editing" ? (
              <Alert variant="warning" role="status">
                <PauseIcon aria-hidden="true" />
                <AlertTitle>{t("paused.alertTitle")}</AlertTitle>
                <AlertDescription>
                  {t("paused.alertDescription")}
                </AlertDescription>
              </Alert>
            ) : null}

            {drafting ? (
              <Alert variant="info" role="status">
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
                <AlertTitle>{t("drafting.inFlightTitle")}</AlertTitle>
                <AlertDescription>
                  {t("drafting.inFlightDescription")}
                </AlertDescription>
              </Alert>
            ) : null}

            {failure === null ? null : (
              <Alert variant="destructive" role="alert">
                <TriangleAlertIcon aria-hidden="true" />
                <AlertTitle>{t("drafting.failureTitle")}</AlertTitle>
                <AlertDescription className="flex flex-col gap-2">
                  <span>{t(`drafting.errors.${failure}`)}</span>
                  <span>{t("drafting.manualPath")}</span>
                  {view.roleBrainApproved ? (
                    hasSteps && !editorDirty ? (
                      <RedraftButton
                        dayOffsets={version.steps.map((step) => step.dayOffset)}
                        roleId={view.roleId}
                        versionId={version.id}
                      />
                    ) : hasSteps ? null : (
                      <DraftSequenceButton
                        label={t("drafting.retry")}
                        roleId={view.roleId}
                        variant="outline"
                      />
                    )
                  ) : null}
                </AlertDescription>
              </Alert>
            )}

            {view.summaryLine.kind === "awaiting_company_brain" ? (
              <Alert variant="info" role="status">
                <ClockIcon aria-hidden="true" />
                <AlertTitle>{t("awaitingCompanyBrain.title")}</AlertTitle>
                <AlertDescription>
                  {t("awaitingCompanyBrain.description")}
                </AlertDescription>
              </Alert>
            ) : null}

            {view.roleBrainApproved ? null : (
              <Alert variant="info" role="status">
                <LockIcon aria-hidden="true" />
                <AlertTitle>{t("brainLocked.title")}</AlertTitle>
                <AlertDescription>
                  {t("brainLocked.description")}
                </AlertDescription>
              </Alert>
            )}

            {hasSteps ? (
              <p className="text-xs text-muted-foreground">
                {version.authorName === null
                  ? t("version.lineUnattributed", {
                      date: format.dateTime(
                        new Date(version.createdAt),
                        "shortDateTime",
                      ),
                      origin: t(
                        `version.origins.${originKeys[version.origin]}`,
                      ),
                      version: version.versionNumber,
                    })
                  : t("version.line", {
                      author: version.authorName,
                      date: format.dateTime(
                        new Date(version.createdAt),
                        "shortDateTime",
                      ),
                      origin: t(
                        `version.origins.${originKeys[version.origin]}`,
                      ),
                      version: version.versionNumber,
                    })}
              </p>
            ) : null}

            {hasSteps && sourceProvenance != null ? (
              <Alert variant={sourceProvenanceVariant} role="status">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>
                  {sourceProvenance.stale
                    ? t("provenance.staleTitle")
                    : t("provenance.title")}
                </AlertTitle>
                <AlertDescription className="flex flex-col gap-1">
                  <span>{sourceProvenanceLabels}</span>
                  {sourceProvenance.stale ? (
                    <span>{t("provenance.staleDescription")}</span>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}

            {hasSteps ? (
              <div className="flex flex-wrap gap-2">
                <SequenceHistorySheet view={view} />
              </div>
            ) : null}

            {editable && (hasSteps || writingManually) ? (
              <div className="flex flex-col gap-3">
                {hasSteps && failure === null && !editorDirty ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    <RedraftButton
                      dayOffsets={version.steps.map((step) => step.dayOffset)}
                      roleId={view.roleId}
                      versionId={version.id}
                    />
                  </div>
                ) : null}
                <SequenceEditor
                  key={view.campaignId ?? view.roleId}
                  onDirtyChange={setEditorDirty}
                  preview={preview}
                  runtimeAvailable={runtimeAvailable}
                  view={view}
                />
              </div>
            ) : editable ? (
              <Empty className="min-h-36 border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CircleAlertIcon />
                  </EmptyMedia>
                  <EmptyTitle>{t("drafting.startTitle")}</EmptyTitle>
                  <EmptyDescription>
                    {t("drafting.startDescription")}
                  </EmptyDescription>
                </EmptyHeader>
                <div className="flex flex-wrap items-start justify-center gap-2">
                  <DraftSequenceButton
                    label={t("drafting.start")}
                    roleId={view.roleId}
                  />
                  <Button
                    onClick={() => setWritingManually(true)}
                    type="button"
                    variant="outline"
                  >
                    {t("drafting.writeItMyself")}
                  </Button>
                </div>
              </Empty>
            ) : hasSteps && view.summaryLine.kind === "live" ? (
              <SequencePreview
                context={preview}
                steps={version.steps.map((step) => ({
                  body: step.body,
                  dayOffset: step.dayOffset,
                  key: step.id,
                  position: step.position,
                  renderable: step.body.length > 0,
                  subject: version.steps[0]?.subject ?? "",
                }))}
                unsaved={false}
              />
            ) : hasSteps ? (
              <ul className="flex list-none flex-col gap-2 p-0">
                {version.steps.map((step) => (
                  <StepRow key={step.id} step={step} />
                ))}
              </ul>
            ) : (
              <Empty className="min-h-36 border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CircleAlertIcon />
                  </EmptyMedia>
                  <EmptyTitle>{t("empty.title")}</EmptyTitle>
                  <EmptyDescription>{t("empty.description")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}

            {/*
              A live campaign offers the pause and no tick: the attestation
              already names the version going out, and moving it while the
              campaign is live is the write the launch constraint rejects. A
              paused one offers neither, because its resume carries the tick.
            */}
            {view.summaryLine.kind === "live" ? (
              control === null ? null : (
                <PauseCampaignForm
                  control={control}
                  runtimeAvailable={runtimeAvailable}
                />
              )
            ) : paused ? null : (
              <ClientReviewSection view={view} />
            )}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
