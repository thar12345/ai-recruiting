"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ShieldCheckIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LaunchCard } from "@/features/outreach/components/launch-card";
import { LaunchUnavailableCard } from "@/features/outreach/components/launch-unavailable-card";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "@/features/outreach/components/sending-setup-card";
import { SequenceCard } from "@/features/outreach/components/sequence-card";
import {
  SequenceMissingRoleCard,
  SequenceUnavailableCard,
} from "@/features/outreach/components/sequence-unavailable-card";
import {
  toCampaignPreviewSenders,
  type CampaignPreviewContext,
} from "@/features/outreach/sequence-preview-model";
import type { CampaignSequenceData } from "@/features/outreach/sequence-view-model";
import type { OutreachSendingData } from "@/features/outreach/sending-view-model";

export type OutreachDialog = "order" | "suppression";

export type OutreachScreenProps = {
  /** The Company the Role belongs to, which the preview's closing names. */
  companyName: string;
  dialog?: OutreachDialog;
  /** What `{role_title}` resolves to in the preview. */
  roleTitle: string;
  sequence: CampaignSequenceData;
  sending: OutreachSendingData;
  members: ReactNode;
};

function SendingSetup({
  dialog,
  sending,
}: {
  dialog: OutreachDialog | undefined;
  sending: OutreachSendingData;
}) {
  if (sending.status === "unavailable") return <SendingSetupUnavailableCard />;
  if (sending.status === "not_found") return <SendingSetupMissingRoleCard />;
  return (
    <SendingSetupCard
      openOrderDialog={dialog === "order"}
      view={sending.view}
    />
  );
}

function Launch({ sending }: { sending: OutreachSendingData }) {
  if (sending.status !== "ready") return <LaunchUnavailableCard />;
  return <LaunchCard view={sending.view} />;
}

// The two halves of the tab are loaded and refused independently: a sequence
// that cannot be read leaves the sending cards standing, and the other way
// round.
function Sequence({
  preview,
  sequence,
}: {
  preview: CampaignPreviewContext;
  sequence: CampaignSequenceData;
}) {
  if (sequence.status === "unavailable") return <SequenceUnavailableCard />;
  if (sequence.status === "not_found") return <SequenceMissingRoleCard />;
  return <SequenceCard preview={preview} view={sequence.view} />;
}

// Suppression remains a separate, inactive placeholder until its Role slice.
const CAMPAIGN = { company: "Warp" } as const;

function SuppressionDialog({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const t = useTranslations("Product.Outreach");

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <ShieldCheckIcon data-icon="inline-start" aria-hidden="true" />
        {t("actions.addSuppression")}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("dialogs.suppression.title")}</DialogTitle>
          <DialogDescription>
            {t("dialogs.suppression.description", {
              company: CAMPAIGN.company,
            })}
          </DialogDescription>
        </DialogHeader>

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="suppression-name">
              {t("dialogs.suppression.fields.name")}
            </FieldLabel>
            <Input id="suppression-name" defaultValue="Chris Delgado" />
          </Field>
          <Field>
            <FieldLabel htmlFor="suppression-email">
              {t("dialogs.suppression.fields.email")}
            </FieldLabel>
            <Input
              id="suppression-email"
              defaultValue="chris.d@gmail.com"
              type="email"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="suppression-linkedin">
              {t("dialogs.suppression.fields.linkedin")}
            </FieldLabel>
            <Input
              id="suppression-linkedin"
              placeholder={t("dialogs.suppression.fields.linkedinPlaceholder")}
              type="url"
            />
            <FieldDescription>
              {t("dialogs.suppression.fields.identifierDescription")}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="suppression-reason">
              {t("dialogs.suppression.fields.reason")}
            </FieldLabel>
            <Textarea
              id="suppression-reason"
              defaultValue="Client request — former Warp employee"
            />
          </Field>
        </FieldGroup>

        <Alert variant="warning">
          <ShieldCheckIcon aria-hidden="true" />
          <AlertTitle>{t("dialogs.suppression.noticeTitle")}</AlertTitle>
          <AlertDescription>
            {t("dialogs.suppression.noticeDescription")}
          </AlertDescription>
        </Alert>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("actions.cancel")}
          </DialogClose>
          <Button type="button" variant="destructive">
            {t("dialogs.suppression.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SuppressionCard({ dialog }: { dialog: OutreachDialog | undefined }) {
  const t = useTranslations("Product.Outreach");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("cards.suppression.title")}</CardTitle>
        <CardDescription>
          {t("cards.suppression.description", {
            company: CAMPAIGN.company,
          })}
        </CardDescription>
        <CardAction>
          <SuppressionDialog defaultOpen={dialog === "suppression"} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <Alert variant="info">
          <ShieldCheckIcon aria-hidden="true" />
          <AlertTitle>{t("dialogs.suppression.noticeTitle")}</AlertTitle>
          <AlertDescription>
            {t("dialogs.suppression.noticeDescription")}
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function OutreachScreen({
  companyName,
  dialog,
  members,
  roleTitle,
  sequence,
  sending,
}: OutreachScreenProps) {
  const t = useTranslations("Product.Outreach");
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
        <SendingSetup dialog={dialog} sending={sending} />
        <Sequence preview={preview} sequence={sequence} />
        {members}
        <Launch sending={sending} />
        {sending.status === "ready" && sending.view.state === "live" ? (
          <SuppressionCard dialog={dialog} />
        ) : null}
      </div>
    </section>
  );
}
