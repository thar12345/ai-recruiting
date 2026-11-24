"use client";

import type { ClientMailboxesData } from "@/features/outreach/client-mailbox-view";
import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRightIcon, ShieldCheckIcon } from "lucide-react";
import type { Route } from "next";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  LaunchCard,
  LaunchStoppedCard,
} from "@/features/outreach/components/launch-card";
import { LaunchUnavailableCard } from "@/features/outreach/components/launch-unavailable-card";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "@/features/outreach/components/sending-setup-card";
import { SequenceCard } from "@/features/outreach/components/sequence-card";
import { MailboxHealth } from "@/features/outreach/components/mailbox-health";
import {
  SequenceMissingRoleCard,
  SequenceUnavailableCard,
} from "@/features/outreach/components/sequence-unavailable-card";
import {
  toCampaignPreviewSenders,
  type CampaignPreviewContext,
} from "@/features/outreach/sequence-preview-model";
import {
  toCampaignControlTarget,
  type CampaignControlTarget,
  type CampaignSequenceData,
} from "@/features/outreach/sequence-view-model";
import type { OutreachSendingData } from "@/features/outreach/sending-view-model";
import type { RoleMailboxHealthView } from "@/features/outreach/mailbox-health-data";
import type { CampaignSendingStateData } from "@/features/outreach/campaign-sending-state-data";
import { withSendingSetupMailboxes } from "@/features/outreach/campaign-sending-state-view-model";
import type { RoleLifecycleStatus } from "@provena/domain";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LinkedInSequenceCard } from "@/features/outreach/components/linkedin-sequence-card";
import type { LinkedInSequenceData } from "@/features/outreach/linkedin-sequence-view";

export type OutreachDialog = "order";

export type OutreachScreenProps = {
  /** Server-validated admission for durable campaign control intent. */
  campaignControlsRuntimeAvailable?: boolean;
  /** The Company the Role belongs to, which the preview's closing names. */
  companyName: string;
  /** Where suppression for this Company is actually added and revoked. */
  companySlug: string;
  dialog?: OutreachDialog;
  /** The Role's persisted lifecycle, which decides what may still be done. */
  roleStatus: RoleLifecycleStatus;
  /** What `{role_title}` resolves to in the preview. */
  roleTitle: string;
  sequence: CampaignSequenceData;
  sending: OutreachSendingData;
  campaignSending?: CampaignSendingStateData;
  mailboxHealth?: RoleMailboxHealthView;
  members: ReactNode;
  clientMailboxes?: ClientMailboxesData;
  linkedin?: LinkedInSequenceData;
  linkedinSetup?: ReactNode;
  linkedinControls?: ReactNode;
  /** The channel tab shown first; a LinkedIn reconnect link opens LinkedIn. */
  initialChannel?: "email" | "linkedin";
  roleId?: string;
};

function SendingSetup({
  dialog,
  roleArchived,
  sending,
  clientMailboxes,
  companySlug,
}: {
  clientMailboxes: ClientMailboxesData | undefined;
  companySlug: string;
  dialog: OutreachDialog | undefined;
  roleArchived: boolean;
  sending: OutreachSendingData;
}) {
  if (sending.status === "unavailable") return <SendingSetupUnavailableCard />;
  if (sending.status === "not_found") return <SendingSetupMissingRoleCard />;
  return (
    <SendingSetupCard
      clientMailboxes={clientMailboxes ?? { status: "unavailable" }}
      companySlug={companySlug}
      openOrderDialog={dialog === "order"}
      roleArchived={roleArchived}
      view={sending.view}
    />
  );
}

function Launch({
  campaignControlsRuntimeAvailable,
  campaignSending,
  control,
  roleArchived,
  sending,
}: {
  campaignControlsRuntimeAvailable: boolean;
  campaignSending: CampaignSendingStateData;
  control: CampaignControlTarget | null;
  roleArchived: boolean;
  sending: OutreachSendingData;
}) {
  // An archived Role can be stated without the sending projection: the Role's
  // own status is what stops the work, so an unreadable sending half still
  // gets the truthful card rather than the "could not be checked" one.
  const progress =
    campaignSending.status === "ready"
      ? withSendingSetupMailboxes(
          campaignSending.view,
          sending.status === "ready" ? sending.view.inboxes : [],
        )
      : null;
  if (roleArchived) return <LaunchStoppedCard progress={progress} />;
  if (sending.status !== "ready") return <LaunchUnavailableCard />;
  return (
    <LaunchCard
      control={control}
      progress={progress}
      runtimeAvailable={campaignControlsRuntimeAvailable}
      view={sending.view}
    />
  );
}

// The two halves of the tab are loaded and refused independently: a sequence
// that cannot be read leaves the sending cards standing, and the other way
// round.
function Sequence({
  campaignControlsRuntimeAvailable,
  preview,
  sequence,
}: {
  campaignControlsRuntimeAvailable: boolean;
  preview: CampaignPreviewContext;
  sequence: CampaignSequenceData;
}) {
  if (sequence.status === "unavailable") return <SequenceUnavailableCard />;
  if (sequence.status === "not_found") return <SequenceMissingRoleCard />;
  return (
    <SequenceCard
      preview={preview}
      runtimeAvailable={campaignControlsRuntimeAvailable}
      view={sequence.view}
    />
  );
}

/**
 * Suppression is a Company record rather than a Role one, and the command that
 * writes it lives on the Company page. This card states the rule and points at
 * the surface that can act on it; it never offers a control that would do
 * nothing, and it names the Role's own Company rather than a sample one.
 */
function SuppressionCard({
  companyName,
  companySlug,
}: {
  companyName: string;
  companySlug: string;
}) {
  const t = useTranslations("Product.Outreach");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("cards.suppression.title")}</CardTitle>
        <CardDescription>
          {t("cards.suppression.description", { company: companyName })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Alert variant="info">
          <ShieldCheckIcon aria-hidden="true" />
          <AlertTitle>{t("cards.suppression.noticeTitle")}</AlertTitle>
          <AlertDescription>
            {t("cards.suppression.noticeDescription")}
          </AlertDescription>
        </Alert>
        <p className="text-sm text-muted-foreground">
          {t("cards.suppression.manageDescription", { company: companyName })}
        </p>
      </CardContent>
      <CardFooter>
        <Link
          className={buttonVariants({ variant: "link" })}
          href={`/companies/${companySlug}` as Route}
        >
          {t("cards.suppression.manageLink", { company: companyName })}
          <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  );
}

export function OutreachScreen({
  campaignControlsRuntimeAvailable = false,
  companyName,
  companySlug,
  dialog,
  members,
  clientMailboxes,
  linkedin,
  linkedinSetup,
  linkedinControls,
  initialChannel = "email",
  roleId,
  roleStatus,
  roleTitle,
  sequence,
  sending,
  campaignSending = Object.freeze({ status: "unavailable" }),
  mailboxHealth = Object.freeze({ kind: "unavailable" }),
}: OutreachScreenProps) {
  const t = useTranslations("Product.Outreach");
  const roleArchived = roleStatus === "archived";
  // Pausing and resuming fence on the campaign row and the version the
  // sequence half read, so the operands come from that half rather than from
  // two reads of the same campaign taken a moment apart.
  const control =
    sequence.status === "ready" ? toCampaignControlTarget(sequence.view) : null;
  // The senders come from the sending half rather than the sequence, because a
  // mailbox belongs to the Role's domain. A sending read that failed leaves the
  // list empty, which is the same state as a Role with no mailbox yet: the
  // preview stands a labelled placeholder in and the copy stays reviewable.
  const preview: CampaignPreviewContext = Object.freeze({
    companyName,
    roleTitle,
    senders:
      sending.status === "ready"
        ? toCampaignPreviewSenders(sending.view.inboxes)
        : Object.freeze([]),
  });

  return (
    <section
      aria-labelledby="outreach-screen-title"
      className="bg-background p-4 text-foreground md:p-6"
    >
      <h2 id="outreach-screen-title" className="sr-only">
        {t("title")}
      </h2>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Tabs defaultValue={initialChannel}>
          <TabsList aria-label={t("title")}>
            <TabsTrigger value="email">{t("linkedin.emailTab")}</TabsTrigger>
            <TabsTrigger value="linkedin">{t("linkedin.tab")}</TabsTrigger>
          </TabsList>
          <TabsContent
            value="email"
            keepMounted
            className="flex flex-col gap-4"
          >
            <SendingSetup
              dialog={dialog}
              roleArchived={roleArchived}
              sending={sending}
              clientMailboxes={clientMailboxes}
              companySlug={companySlug}
            />
            <Sequence
              campaignControlsRuntimeAvailable={
                campaignControlsRuntimeAvailable
              }
              preview={preview}
              sequence={sequence}
            />
            <Launch
              campaignControlsRuntimeAvailable={
                campaignControlsRuntimeAvailable
              }
              campaignSending={campaignSending}
              control={control}
              roleArchived={roleArchived}
              sending={sending}
            />
            {sending.status === "ready" &&
            (sending.view.state === "live" ||
              sending.view.state === "paused") ? (
              <MailboxHealth
                block={mailboxHealth}
                runtimeAvailable={campaignControlsRuntimeAvailable}
              />
            ) : null}
            {/* A campaign that has been launched is the point at which every send
            is checked against the Company's list, so the rule is stated where
            it starts to bite — paused included, since a resume sends again. */}
            {sending.status === "ready" &&
            (sending.view.state === "live" ||
              sending.view.state === "paused") ? (
              <SuppressionCard
                companyName={companyName}
                companySlug={companySlug}
              />
            ) : null}
          </TabsContent>
          <TabsContent
            value="linkedin"
            keepMounted
            className="flex flex-col gap-4"
          >
            {linkedinSetup}
            {linkedinControls}
            <LinkedInSequenceCard
              data={linkedin ?? { status: "unavailable" }}
              roleId={roleId ?? ""}
              roleTitle={roleTitle}
              companyName={companyName}
              archived={roleArchived}
            />
          </TabsContent>
        </Tabs>
        {members}
      </div>
    </section>
  );
}
