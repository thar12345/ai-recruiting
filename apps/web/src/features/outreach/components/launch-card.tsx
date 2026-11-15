"use client";

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleHelpIcon,
  LoaderCircleIcon,
  PauseIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  PauseCampaignForm,
  ResumeCampaignForm,
} from "@/features/outreach/components/campaign-controls";
import { launchCampaignAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import {
  connectedInboxReadinessKey,
  type OutreachSendingView,
} from "@/features/outreach/sending-view-model";
import type { CampaignControlTarget } from "@/features/outreach/sequence-view-model";
import { countOutreachMembers, type CampaignLaunchGate } from "@provena/domain";

import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability";
import { CampaignSendingProgress } from "./campaign-sending-progress";
import type { CampaignSendingStateView } from "../campaign-sending-state-view-model";

/**
 * PRD V1-OUT-4. The button being disabled is a courtesy; the refusal lives in
 * `launchCampaignAction` and in `private.launch_campaign`, so a direct POST on
 * a warming inbox is refused with the same reason. The card never claims the
 * warm-up gate is the only one: V1-OUT-28's client review and V1-OUT-16's
 * explicit publish are separate blocks owned by other slices, and the database
 * rejects a launch that satisfies only this one.
 *
 * After the click the card stops being a checklist and becomes the campaign's
 * state (`screens.md` A). Only what is persisted is stated: the campaign row
 * says whether a launch, pause or stop was requested. The independently loaded
 * Sending progress confirms what the provider has observed; local intent never
 * stands in for that evidence.
 */

/** The gates the mailbox readiness row on the card stands for. */
const inboxGates: ReadonlySet<CampaignLaunchGate> = new Set([
  "sender_identity",
  "sending_inbox",
  "warmup_not_started",
  "warmup_time_floor",
  "warmup_health_unknown",
  "warmup_health",
  "inbox_unusable",
]);

const gateOrder = Object.freeze([
  "warmedInbox",
  "clientReview",
  "publishedMembers",
  "sendingApproval",
] as const);

function LaunchButton({ disabled }: Readonly<{ disabled: boolean }>) {
  const t = useTranslations("Product.Outreach.sending");
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={disabled || pending}>
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("launch.pending") : t("launch.action")}
    </Button>
  );
}

function LaunchFeedback({
  connectedInbox,
  id,
  state,
}: Readonly<{
  connectedInbox: boolean;
  id: string;
  state: SendingMutationState;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  if (state.status === "idle") return null;

  if (state.status === "success") {
    return (
      <Alert id={id} variant="success" role="status" aria-live="polite">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertDescription>{t("launch.feedback.launched")}</AlertDescription>
      </Alert>
    );
  }

  if (state.status === "error") {
    return (
      <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>
          {state.code === "sending-approval-required"
            ? t("launch.approvalRequiredDescription")
            : state.code === "unavailable"
              ? t("feedback.unavailable")
              : state.code === "not-found"
                ? t("launch.feedback.missing")
                : t("launch.feedback.conflict")}
        </AlertDescription>
      </Alert>
    );
  }

  const block = state.block;
  const reasonText = (gate: CampaignLaunchGate): string => {
    switch (gate) {
      case "warmup_health":
        return t("launch.reasons.health", {
          needs: block.minimumHealthScore,
          score: block.healthScore ?? 0,
        });
      case "warmup_health_unknown":
        return t("launch.reasons.healthUnknown", {
          needs: block.minimumHealthScore,
        });
      case "warmup_time_floor":
        return t("launch.reasons.timeFloor", {
          date:
            block.safeToSendAt === null
              ? t("launch.reasons.unknownDate")
              : format.dateTime(new Date(block.safeToSendAt), "shortDate"),
        });
      case "warmup_not_started":
        return t("launch.reasons.notStarted");
      case "inbox_unusable":
        return connectedInbox
          ? t("launch.reasons.connectedInboxUnusable")
          : t("launch.reasons.inboxUnusable");
      case "sender_identity":
        return t("launch.reasons.senderIdentity");
      case "sending_inbox":
        return t("launch.reasons.noInbox");
      case "sequence_version":
        return t("launch.reasons.noSequence");
      case "client_review":
        return t("launch.reasons.clientReview");
      case "published_members":
        return t("launch.reasons.noMembers");
    }
  };

  return (
    <Alert id={id} variant="destructive" role="alert" aria-live="assertive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("launch.feedback.blockedTitle")}</AlertTitle>
      <AlertDescription>
        <ul className="flex list-disc flex-col gap-1 ps-4">
          {block.unmet.map((gate) => (
            <li key={gate}>{reasonText(gate)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function GateRow({
  detail,
  label,
  met,
}: Readonly<{ detail: string; label: string; met: boolean }>) {
  return (
    <Field orientation="horizontal" data-disabled>
      <Checkbox checked={met} disabled aria-label={label} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <Badge
          variant={met ? "success" : "warning"}
          className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
        >
          {detail}
        </Badge>
      </div>
    </Field>
  );
}

/**
 * Nothing in this deployable records a release, a send or a delivery, and no
 * worker asks the provider what it did with a launched campaign. Every state
 * after the launch therefore carries this: the launch is a Provena fact, and
 * the counts a CPL would read next are absent rather than zero.
 */
function SendingEvidenceUnavailable() {
  const t = useTranslations("Product.Outreach.sending.launch");

  return (
    <Alert variant="info" role="status">
      <CircleHelpIcon aria-hidden="true" />
      <AlertTitle>{t("evidenceUnavailableTitle")}</AlertTitle>
      <AlertDescription>{t("evidenceUnavailableDescription")}</AlertDescription>
    </Alert>
  );
}

/** Said wherever a control needs the sequence half that could not be read. */
function ControlsUnavailable() {
  const t = useTranslations("Product.Outreach.sending.launch");

  return (
    <p className="text-xs text-muted-foreground">{t("controlsUnavailable")}</p>
  );
}

/**
 * `screens.md` SS15. An archived Role's campaign is stopped by
 * `roles_archive_stops_campaign`, so there is nothing to launch and no new
 * work to offer. Retain independently loaded provider evidence until its stop
 * is confirmed; archiving alone does not prove that a provider stopped sending.
 */
export function LaunchStoppedCard({
  progress = null,
}: Readonly<{ progress?: CampaignSendingStateView | null }>) {
  const t = useTranslations("Product.Outreach.sending.launch");
  const confirmed =
    progress !== null &&
    progress.providerCampaigns.length > 0 &&
    progress.aggregateState === "stopped";
  const hasProviderCampaigns =
    progress !== null && progress.providerCampaigns.length > 0;
  const alertTitle = confirmed
    ? t("stopped.confirmedTitle")
    : hasProviderCampaigns
      ? t("stopped.pendingTitle")
      : t("stopped.alertTitle");
  const alertDescription = confirmed
    ? t("stopped.confirmedDescription")
    : hasProviderCampaigns
      ? t("stopped.pendingDescription")
      : t("stopped.alertDescription");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("stopped.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert variant="warning" role="status">
          <ArchiveIcon aria-hidden="true" />
          <AlertTitle>{alertTitle}</AlertTitle>
          <AlertDescription>{alertDescription}</AlertDescription>
        </Alert>
        {progress ? (
          <CampaignSendingProgress
            view={progress}
            runtimeAvailable={false}
            readOnly
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

/** `screens.md` SS8 and decision M1: the campaign is resumed from here. */
function LaunchPausedCard({
  control,
  progress,
  runtimeAvailable,
}: Readonly<{
  control: CampaignControlTarget | null;
  progress: CampaignSendingStateView | null;
  runtimeAvailable: boolean;
}>) {
  const t = useTranslations("Product.Outreach.sending.launch");
  const providerPauseConfirmed = progress?.aggregateState === "paused";
  const pauseTitle = providerPauseConfirmed
    ? t("paused.confirmedTitle")
    : t("paused.pendingTitle");
  const pauseDescription = providerPauseConfirmed
    ? t("paused.confirmedDescription")
    : t("paused.pendingDescription");

  return (
    // Provena records the pause before the provider confirms it. Keep the card
    // visually paused for editing while its copy distinguishes durable intent
    // from observed provider state.
    <Card className="border-warning/40" size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("paused.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert variant="warning" role="status">
          <PauseIcon aria-hidden="true" />
          <AlertTitle>{pauseTitle}</AlertTitle>
          <AlertDescription>{pauseDescription}</AlertDescription>
        </Alert>
        <p className="text-xs text-muted-foreground">
          {t("paused.enrolmentUnavailable")}
        </p>
        {progress ? (
          <CampaignSendingProgress
            view={progress}
            runtimeAvailable={runtimeAvailable}
          />
        ) : null}
      </CardContent>
      <CardFooter>
        {control === null ? (
          <ControlsUnavailable />
        ) : (
          <ResumeCampaignForm
            control={control}
            runtimeAvailable={runtimeAvailable}
          />
        )}
      </CardFooter>
    </Card>
  );
}

/** `screens.md` SS5, less every line the stored data cannot support. */
function LaunchLiveCard({
  control,
  progress,
  runtimeAvailable,
}: Readonly<{
  control: CampaignControlTarget | null;
  progress: CampaignSendingStateView | null;
  runtimeAvailable: boolean;
}>) {
  const t = useTranslations("Product.Outreach.sending.launch");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("liveDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert variant="info" role="status">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertTitle>{t("liveTitle")}</AlertTitle>
          <AlertDescription>{t("liveProgressDescription")}</AlertDescription>
        </Alert>
        {progress ? (
          <CampaignSendingProgress
            view={progress}
            runtimeAvailable={runtimeAvailable}
          />
        ) : (
          <SendingEvidenceUnavailable />
        )}
      </CardContent>
      <CardFooter>
        {control === null ? (
          <ControlsUnavailable />
        ) : (
          <PauseCampaignForm
            control={control}
            runtimeAvailable={runtimeAvailable}
          />
        )}
      </CardFooter>
    </Card>
  );
}

export function LaunchCard({
  control = null,
  roleArchived = false,
  runtimeAvailable = campaignReleaseRuntimeAvailable,
  progress = null,
  view,
}: Readonly<{
  /** The pause/resume operands, or null when the sequence read failed. */
  control?: CampaignControlTarget | null;
  roleArchived?: boolean;
  /** Test seam until the reviewed release runtime is deployed. */
  runtimeAvailable?: boolean;
  progress?: CampaignSendingStateView | null;
  view: OutreachSendingView;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  const [state, action, pending] = useActionState(
    launchCampaignAction,
    idleSendingMutationState,
  );
  const feedbackId = useId();

  const campaignInbox = view.inboxes.find(
    (inbox) => inbox.id === view.campaignInboxId,
  );
  const usesConnectedInbox = campaignInbox?.origin === "client_connected";
  const warmedInboxMet = !view.launchGates.some((gate) => inboxGates.has(gate));
  const clientReviewMet = !view.launchGates.includes("client_review");
  const publishedMet = !view.launchGates.includes("published_members");
  const canSubmit =
    runtimeAvailable &&
    progress?.sendingApprovalRecorded === true &&
    view.campaignId !== null &&
    view.campaignLockVersion !== null;

  function detailFor(gate: (typeof gateOrder)[number]): string {
    switch (gate) {
      case "sendingApproval":
        return progress === null
          ? t("launch.gates.approvalUnavailable")
          : progress.sendingApprovalRecorded
            ? t("launch.gates.approvalRecorded")
            : t("launch.gates.approvalMissing");
      case "warmedInbox":
        if (warmedInboxMet) {
          return t("launch.gates.inboxReady", {
            inbox: campaignInbox?.email ?? "",
          });
        }
        if (campaignInbox?.origin === "client_connected") {
          return t(connectedInboxReadinessKey(campaignInbox));
        }
        if (view.domain === null) return t("launch.gates.noDomain");
        // Before the provider has accepted the order there is no warm-up to
        // report on, and the gate row must say what it is really waiting for.
        if (view.state === "ordering") return t("launch.gates.ordering");
        if (view.state === "provisioning") {
          return t("launch.gates.provisioning");
        }
        if (view.state === "order_failed") return t("launch.gates.orderFailed");
        if (campaignInbox?.safeToSendAt == null) {
          return t("launch.gates.warmingUnknown");
        }
        return t("launch.gates.warming", {
          date: format.dateTime(
            new Date(campaignInbox.safeToSendAt),
            "shortDate",
          ),
        });
      case "clientReview":
        return clientReviewMet
          ? t("launch.gates.reviewed")
          : t("launch.gates.notReviewed");
      case "publishedMembers":
        if (view.unusableRecipientNameCount > 0)
          return t("launch.gates.missingNames", {
            count: view.unusableRecipientNameCount,
          });
        if (publishedMet)
          return t("launch.gates.published", {
            count: view.memberCounts.eligible,
          });
        if (view.memberCounts.pending > 0)
          return t("launch.gates.findingEmail", {
            count: view.memberCounts.pending,
          });
        if (countOutreachMembers(view.memberCounts) === 0)
          return t("launch.gates.nonePublished");
        if (view.memberCounts.linkedinOnly > 0)
          return t("launch.gates.noneEligibleWithLinkedIn", {
            count: countOutreachMembers(view.memberCounts),
            linkedinCount: view.memberCounts.linkedinOnly,
          });
        return t("launch.gates.noneEligible", {
          count: countOutreachMembers(view.memberCounts),
        });
    }
  }

  function metFor(gate: (typeof gateOrder)[number]): boolean {
    if (gate === "sendingApproval")
      return progress?.sendingApprovalRecorded === true;
    if (gate === "warmedInbox") return warmedInboxMet;
    if (gate === "clientReview") return clientReviewMet;
    return publishedMet;
  }

  function labelFor(gate: (typeof gateOrder)[number]): string {
    if (gate === "sendingApproval") return t("launch.gates.sendingApproval");
    if (gate === "warmedInbox")
      return usesConnectedInbox
        ? t("launch.gates.connectedInbox")
        : t("launch.gates.warmedInbox");
    if (gate === "clientReview") return t("launch.gates.clientReview");
    return t("launch.gates.candidatesPublished");
  }

  // An archived Role's campaign is stopped by the archive trigger, so both
  // facts say the same thing; either alone is enough to know nothing can
  // launch here, and the Role's own status is readable when the campaign is
  // not.
  if (roleArchived || view.state === "stopped")
    return <LaunchStoppedCard progress={progress} />;
  if (view.state === "paused") {
    return (
      <LaunchPausedCard
        control={control}
        progress={progress}
        runtimeAvailable={runtimeAvailable}
      />
    );
  }
  if (view.state === "live") {
    return (
      <LaunchLiveCard
        control={control}
        progress={progress}
        runtimeAvailable={runtimeAvailable}
      />
    );
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("launch.title")}</CardTitle>
        <CardDescription>{t("launch.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FieldSet>
          <FieldLegend className="sr-only">
            {t("launch.gatesLegend")}
          </FieldLegend>
          <FieldGroup className="gap-3">
            {gateOrder.map((gate) => (
              <GateRow
                key={gate}
                detail={detailFor(gate)}
                label={labelFor(gate)}
                met={metFor(gate)}
              />
            ))}
          </FieldGroup>
        </FieldSet>
        {progress !== null && !progress.sendingApprovalRecorded ? (
          <Alert variant="warning" role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("launch.approvalRequiredTitle")}</AlertTitle>
            <AlertDescription>
              {t("launch.approvalRequiredDescription")}
            </AlertDescription>
          </Alert>
        ) : null}
        {view.unusableRecipientNameCount > 0 ? (
          <Alert variant="warning" role="alert">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("launch.namesBlockedTitle")}</AlertTitle>
            <AlertDescription>
              {t("launch.namesBlockedDescription", {
                count: view.unusableRecipientNameCount,
              })}
            </AlertDescription>
          </Alert>
        ) : null}
        {!runtimeAvailable ? (
          <Alert variant="warning" role="status">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("launch.runtimeUnavailableTitle")}</AlertTitle>
            <AlertDescription>
              {t("launch.runtimeUnavailableDescription")}
            </AlertDescription>
          </Alert>
        ) : null}
        <LaunchFeedback
          connectedInbox={usesConnectedInbox}
          id={feedbackId}
          state={state}
        />
        {progress ? (
          <CampaignSendingProgress
            view={progress}
            runtimeAvailable={runtimeAvailable}
          />
        ) : null}
      </CardContent>
      <CardFooter className="flex-wrap gap-3">
        <form
          action={action}
          aria-describedby={feedbackId}
          aria-busy={pending}
          data-outreach-mutation
        >
          <input type="hidden" name="roleId" value={view.roleId} />
          <input
            type="hidden"
            name="campaignId"
            value={view.campaignId ?? ""}
          />
          <input
            type="hidden"
            name="lockVersion"
            value={view.campaignLockVersion ?? ""}
          />
          <LaunchButton disabled={!canSubmit || view.launchGates.length > 0} />
        </form>
        <p className="text-xs text-muted-foreground">
          {!runtimeAvailable
            ? t("launch.runtimeUnavailableFooter")
            : view.launchGates.length === 0 &&
                progress?.sendingApprovalRecorded === true
              ? t("launch.readyFooter")
              : t("launch.blockedFooter", {
                  count:
                    view.launchGates.length +
                    (progress?.sendingApprovalRecorded === true ? 0 : 1),
                })}
        </p>
      </CardFooter>
    </Card>
  );
}
