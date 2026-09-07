"use client";

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  LoaderCircleIcon,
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
import { launchCampaignAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import type { OutreachSendingView } from "@/features/outreach/sending-view-model";
import { countOutreachMembers, type CampaignLaunchGate } from "@provena/domain";

/**
 * PRD V1-OUT-4. The button being disabled is a courtesy; the refusal lives in
 * `launchCampaignAction` and in `private.launch_campaign`, so a direct POST on
 * a warming inbox is refused with the same reason. The card never claims the
 * warm-up gate is the only one: V1-OUT-28's client review and V1-OUT-16's
 * explicit publish are separate blocks owned by other slices, and the database
 * rejects a launch that satisfies only this one.
 */

/** The gates the "warmed mailbox" row on the card stands for. */
const inboxGates: ReadonlySet<CampaignLaunchGate> = new Set([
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
  id,
  state,
}: Readonly<{ id: string; state: SendingMutationState }>) {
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
          {state.code === "unavailable"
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
        return t("launch.reasons.inboxUnusable");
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

export function LaunchCard({ view }: Readonly<{ view: OutreachSendingView }>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  const [state, action] = useActionState(
    launchCampaignAction,
    idleSendingMutationState,
  );
  const feedbackId = useId();

  const campaignInbox = view.inboxes.find(
    (inbox) => inbox.id === view.campaignInboxId,
  );
  const warmedInboxMet = !view.launchGates.some((gate) => inboxGates.has(gate));
  const clientReviewMet = !view.launchGates.includes("client_review");
  const publishedMet = !view.launchGates.includes("published_members");
  const canSubmit =
    view.campaignId !== null && view.campaignLockVersion !== null;

  function detailFor(gate: (typeof gateOrder)[number]): string {
    switch (gate) {
      case "warmedInbox":
        if (warmedInboxMet) {
          return t("launch.gates.inboxReady", {
            inbox: campaignInbox?.email ?? "",
          });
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
    if (gate === "warmedInbox") return warmedInboxMet;
    if (gate === "clientReview") return clientReviewMet;
    return publishedMet;
  }

  function labelFor(gate: (typeof gateOrder)[number]): string {
    if (gate === "warmedInbox") return t("launch.gates.warmedInbox");
    if (gate === "clientReview") return t("launch.gates.clientReview");
    return t("launch.gates.candidatesPublished");
  }

  if (view.state === "live") {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("launch.title")}</CardTitle>
          <CardDescription>{t("launch.liveDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert variant="success" role="status">
            <CheckCircle2Icon aria-hidden="true" />
            <AlertTitle>{t("launch.liveTitle")}</AlertTitle>
            <AlertDescription>
              {campaignInbox === undefined
                ? t("launch.liveUnknownInbox")
                : t("launch.liveInbox", {
                    cap: campaignInbox.effectiveDailyCap,
                    inbox: campaignInbox.email,
                  })}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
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
        <LaunchFeedback id={feedbackId} state={state} />
      </CardContent>
      <CardFooter className="flex-wrap gap-3">
        <form action={action} aria-describedby={feedbackId}>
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
          {view.launchGates.length === 0
            ? t("launch.readyFooter")
            : t("launch.blockedFooter", { count: view.launchGates.length })}
        </p>
      </CardFooter>
    </Card>
  );
}
