"use client";

import { useTranslations } from "next-intl";
import { composeSenderClosing } from "@provena/domain";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  DownloadIcon,
  GripVerticalIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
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
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { LaunchCard } from "@/features/outreach/components/launch-card";
import { LaunchUnavailableCard } from "@/features/outreach/components/launch-unavailable-card";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "@/features/outreach/components/sending-setup-card";
import type { OutreachSendingData } from "@/features/outreach/sending-view-model";

export type OutreachState =
  "fresh" | "warming" | "ready" | "published" | "live" | "live-batch";

export type OutreachDialog = "order" | "publish" | "suppression";

export type OutreachScreenProps = {
  dialog?: OutreachDialog;
  sending: OutreachSendingData;
};

/**
 * The Sequence and Members cards are still fixture-backed placeholders owned by
 * later slices, so they take the coarse visual state the sending half derived.
 * The tab keeps rendering one route in six states; only the Sending setup and
 * Launch cards read persisted data in this slice.
 */
function placeholderStateFor(sending: OutreachSendingData): OutreachState {
  if (sending.status !== "ready") return "fresh";
  switch (sending.view.state) {
    case "no_domain":
    // A domain still with the provider, or refused by it, has no mailbox to
    // sequence against yet, and a Role with no inbox of its own has nothing to
    // sequence or publish against either, so the placeholder cards read the
    // same as a fresh Role.
    case "ordering":
    case "provisioning":
    case "order_failed":
    case "no_inbox":
      return "fresh";
    case "warming":
      return "warming";
    case "ready":
      return "ready";
    case "published":
      return "published";
    case "live":
      return "live";
  }
}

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

type MemberStatus =
  "inSequence" | "replied" | "completed" | "bounced" | "unsubscribed";

const CAMPAIGN = {
  company: "Warp",
  domain: "warpcareers.com",
  inbox: "sarah@warpcareers.com",
  sender: "Sarah at Warp",
  orderedDate: "Aug 12",
  safeDate: "Sep 4",
  spareSafeDate: "Sep 9",
} as const;

const PREVIEW_CANDIDATES = [
  { label: "Alex Rivera", value: "alex-rivera" },
  { label: "Dana Fox", value: "dana-fox" },
] as const;

const SEQUENCE_STEPS = [
  {
    body: "{first_name} — {hook} Sarah (Warp's founder) is hiring one senior SDR to own outbound end-to-end. Worth a look?",
    day: 0,
    subject: "quick one, {first_name}",
  },
  {
    body: "Floating this back up, {first_name} — happy to share comp band and how the team runs outbound at {current_company}-scale.",
    day: 3,
    subject: "re: quick one",
  },
  {
    body: "Closing the loop before we move forward with other candidates — if the timing's off, no sweat. Door's open.",
    day: 7,
    subject: "closing the loop",
  },
] as const;

const PREVIEW = {
  body: "Alex — saw you built the outbound motion at Mercury from scratch. Sarah (Warp's founder) is hiring one senior SDR to own outbound end-to-end. Worth a look?",
  candidate: "Alex Rivera",
  // The closing is composed rather than written into this fixture, so the
  // preview shows the exact shape the send path will use once copy generation
  // lands: the sender's name, then their title beside the Company.
  closing: composeSenderClosing({
    companyName: CAMPAIGN.company,
    firstName: "Sarah",
    lastName: "Chen",
    title: "Head of Talent",
  }),
  email: "alex.rivera@gmail.com",
} as const;

const READY_CANDIDATES = [
  {
    checked: true,
    company: "Mercury",
    name: "Alex Rivera",
    role: "Sr SDR",
    tier: 1,
  },
  {
    checked: true,
    company: "Plaid",
    name: "Dana Fox",
    role: "SDR II",
    tier: 1,
  },
  {
    checked: true,
    company: "Ramp",
    name: "Jordan Reyes",
    role: "SDR",
    tier: 1,
  },
  {
    checked: false,
    company: "Chime",
    name: "Sam Okafor",
    role: "BDR",
    tier: 2,
  },
  {
    checked: true,
    company: "Brex",
    name: "Priya Shah",
    role: "SDR",
    tier: 2,
  },
] as const;

const PUBLISHED_RESULTS = [
  { email: "alex.rivera@gmail.com", name: "Alex Rivera" },
  { email: "a.reyes@outlook.com", name: "Jordan Reyes" },
] as const;

const LIVE_MEMBERS: readonly {
  lastSend: string;
  name: string;
  status: MemberStatus;
  step: string;
}[] = [
  {
    lastSend: "Sep 7 · day 3",
    name: "Alex Rivera",
    status: "inSequence",
    step: "2 of 3",
  },
  {
    lastSend: "Sep 5",
    name: "Dana Fox",
    status: "replied",
    step: "—",
  },
  {
    lastSend: "Sep 11 · breakup",
    name: "Marcus Webb",
    status: "completed",
    step: "3 of 3",
  },
  {
    lastSend: "Sep 4",
    name: "Lena Cho",
    status: "bounced",
    step: "1 of 3",
  },
  {
    lastSend: "Sep 6",
    name: "Tom Osei",
    status: "unsubscribed",
    step: "—",
  },
] as const;

function PublishDialog({
  defaultOpen = false,
  live = false,
}: {
  defaultOpen?: boolean;
  live?: boolean;
}) {
  const t = useTranslations("Product.Outreach");
  const readyCount = live ? 9 : 31;
  const selectedCount = live ? 6 : 28;

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        {live ? t("actions.publishMore") : t("actions.publishCandidates")}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-xl"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("dialogs.publish.title")}</DialogTitle>
          <DialogDescription>
            {live
              ? t("dialogs.publish.liveDescription", { count: readyCount })
              : t("dialogs.publish.description", { count: readyCount })}
          </DialogDescription>
        </DialogHeader>

        <FieldSet>
          <FieldLegend variant="label">
            {t("dialogs.publish.selectionLegend")}
          </FieldLegend>
          <FieldGroup className="gap-3">
            <Field orientation="horizontal">
              <Checkbox id="publish-select-all" defaultChecked />
              <FieldLabel htmlFor="publish-select-all">
                {t("dialogs.publish.selectAll", { count: selectedCount })}
              </FieldLabel>
            </Field>
            {READY_CANDIDATES.map((candidate) => {
              const id = `publish-${candidate.name.toLowerCase().replaceAll(" ", "-")}`;

              return (
                <Field key={candidate.name} orientation="horizontal">
                  <Checkbox id={id} defaultChecked={candidate.checked} />
                  <FieldLabel htmlFor={id} className="items-center">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span>{candidate.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {t("dialogs.publish.candidateMeta", {
                          company: candidate.company,
                          role: candidate.role,
                        })}
                      </span>
                    </span>
                    <Badge variant="secondary">
                      {t("dialogs.publish.tier", { tier: candidate.tier })}
                    </Badge>
                  </FieldLabel>
                </Field>
              );
            })}
          </FieldGroup>
        </FieldSet>

        <Alert variant="info">
          <AlertDescription>
            {live
              ? t("dialogs.publish.liveEnrichmentNote", {
                  count: selectedCount,
                })
              : t("dialogs.publish.enrichmentNote", {
                  count: selectedCount,
                })}
          </AlertDescription>
        </Alert>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("actions.cancel")}
          </DialogClose>
          <Button type="button">
            {t("dialogs.publish.confirm", { count: selectedCount })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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

function SequenceCard({ state }: { state: OutreachState }) {
  const t = useTranslations("Product.Outreach");
  const isReady = state === "ready";

  return (
    <Collapsible className="group/sequence" defaultOpen={isReady}>
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("cards.sequence.title", { count: 3 })}</CardTitle>
          <CardDescription>
            {t("cards.sequence.description", { version: 2 })}
          </CardDescription>
          <CardAction className="flex items-center gap-2">
            <Badge variant="success">
              <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
              {t("statuses.copyReviewed")}
            </Badge>
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("cards.sequence.toggle")}
                />
              }
            >
              <ChevronDownIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="transition-transform group-data-open/sequence:rotate-180"
              />
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>

        <CollapsibleContent>
          <CardContent className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)]">
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">
                {t("cards.sequence.editorHint")}
              </p>
              <FieldGroup className="gap-3">
                {SEQUENCE_STEPS.map((step, index) => (
                  <Card key={step.day} size="sm">
                    <CardHeader>
                      <CardTitle>
                        {t("cards.sequence.stepTitle", { step: index + 1 })}
                      </CardTitle>
                      <CardDescription>
                        {t("cards.sequence.day", { day: step.day })}
                      </CardDescription>
                      <CardAction className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("cards.sequence.reorder", {
                            step: index + 1,
                          })}
                        >
                          <GripVerticalIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("cards.sequence.remove", {
                            step: index + 1,
                          })}
                        >
                          <Trash2Icon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        </Button>
                        <Button type="button" variant="outline" size="sm">
                          {t("actions.edit")}
                        </Button>
                      </CardAction>
                    </CardHeader>
                    <CardContent>
                      <FieldGroup className="gap-3">
                        <Field>
                          <FieldLabel htmlFor={`sequence-subject-${step.day}`}>
                            {t("cards.sequence.subject")}
                          </FieldLabel>
                          <Input
                            id={`sequence-subject-${step.day}`}
                            defaultValue={step.subject}
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`sequence-body-${step.day}`}>
                            {t("cards.sequence.body")}
                          </FieldLabel>
                          <Textarea
                            id={`sequence-body-${step.day}`}
                            defaultValue={step.body}
                          />
                        </Field>
                      </FieldGroup>
                    </CardContent>
                    {index === SEQUENCE_STEPS.length - 1 ? (
                      <CardFooter>
                        <p className="text-xs text-muted-foreground">
                          {t("cards.sequence.breakupDescription")}
                        </p>
                      </CardFooter>
                    ) : null}
                  </Card>
                ))}
              </FieldGroup>
              <Button type="button" variant="outline" size="sm">
                <PlusIcon data-icon="inline-start" aria-hidden="true" />
                {t("actions.addStep")}
              </Button>
            </div>

            <Card size="sm">
              <CardHeader>
                <CardTitle>{t("cards.sequence.previewTitle")}</CardTitle>
                <CardDescription>
                  {t("cards.sequence.previewDescription")}
                </CardDescription>
                <CardAction>
                  <Select
                    items={PREVIEW_CANDIDATES}
                    defaultValue={PREVIEW_CANDIDATES[0].value}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={t("cards.sequence.previewCandidate")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {PREVIEW_CANDIDATES.map((candidate) => (
                          <SelectItem
                            key={candidate.value}
                            value={candidate.value}
                          >
                            {candidate.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <dl className="flex flex-col gap-2 text-xs">
                  <div className="flex gap-2">
                    <dt className="font-medium">{t("email.from")}</dt>
                    <dd className="text-muted-foreground">
                      {t("email.senderAddress", {
                        email: CAMPAIGN.inbox,
                        sender: CAMPAIGN.sender,
                      })}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="font-medium">{t("email.to")}</dt>
                    <dd className="text-muted-foreground">{PREVIEW.email}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="font-medium">{t("email.subject")}</dt>
                    <dd className="text-muted-foreground">
                      {SEQUENCE_STEPS[0].subject}
                    </dd>
                  </div>
                </dl>
                <p className="text-sm leading-relaxed">{PREVIEW.body}</p>
                <p className="text-sm whitespace-pre-line">{PREVIEW.closing}</p>
              </CardContent>
              <CardFooter>
                <p className="text-xs text-muted-foreground">
                  {t("cards.sequence.previewFooter", {
                    candidate: PREVIEW.candidate,
                    count: 3,
                    step: 1,
                  })}
                </p>
              </CardFooter>
            </Card>
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

function EnrichmentSummary({ batch = false }: { batch?: boolean }) {
  const t = useTranslations("Product.Outreach");

  return (
    <div className="flex flex-col gap-3">
      {batch ? (
        <Alert variant="success">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertTitle>{t("cards.members.batchTitle", { count: 6 })}</AlertTitle>
          <AlertDescription>
            {t("cards.members.batchDescription", { minutes: 3 })}
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("actions.dismiss")}
            >
              <XIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardTitle>{batch ? 5 : 22}</CardTitle>
            <CardDescription>
              {t("cards.members.verifiedEmails")}
            </CardDescription>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>{batch ? 1 : 6}</CardTitle>
            <CardDescription>{t("cards.members.linkedinOnly")}</CardDescription>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>
              {t("cards.members.rateValue", { percent: batch ? 83 : 79 })}
            </CardTitle>
            <CardDescription>{t("cards.members.hitRate")}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    </div>
  );
}

function LiveMembersTable({ includeBatch }: { includeBatch: boolean }) {
  const t = useTranslations("Product.Outreach");
  const members = includeBatch
    ? [
        {
          lastSend: t("cards.members.queuedToday"),
          name: "Nina Park",
          status: "inSequence" as const,
          step: "1 of 3",
        },
        ...LIVE_MEMBERS,
      ]
    : LIVE_MEMBERS;

  function statusVariant(status: MemberStatus) {
    if (status === "replied") return "success" as const;
    if (status === "bounced" || status === "unsubscribed") {
      return "destructive" as const;
    }
    if (status === "completed") return "secondary" as const;
    return "info" as const;
  }

  // The members table scrolls sideways at a narrow viewport, so it is a
  // labelled region a keyboard can reach; without that the scrolled columns
  // are unreachable without a pointer.
  return (
    <Table scrollRegionLabel={t("cards.members.tableCaption")}>
      <TableCaption>{t("cards.members.tableCaption")}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>{t("cards.members.columns.candidate")}</TableHead>
          <TableHead>{t("cards.members.columns.step")}</TableHead>
          <TableHead>{t("cards.members.columns.lastSend")}</TableHead>
          <TableHead>{t("cards.members.columns.status")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((member) => (
          <TableRow key={member.name}>
            <TableCell className="font-medium">{member.name}</TableCell>
            <TableCell>{member.step}</TableCell>
            <TableCell>{member.lastSend}</TableCell>
            <TableCell>
              <div className="flex flex-col items-start gap-1">
                <Badge variant={statusVariant(member.status)}>
                  {t(`cards.members.statuses.${member.status}.label`)}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {t(`cards.members.statuses.${member.status}.description`)}
                </span>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function MembersCard({
  dialog,
  state,
}: {
  dialog: OutreachDialog | undefined;
  state: OutreachState;
}) {
  const t = useTranslations("Product.Outreach");
  const isWarm = state !== "fresh" && state !== "warming";
  const isPublished = state === "published";
  const isLive = state === "live" || state === "live-batch";
  const memberCount = isLive ? (state === "live-batch" ? 70 : 64) : 0;
  const readyCount = state === "fresh" ? 12 : isLive ? 9 : 31;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {t("cards.members.title", {
            count: isPublished ? 28 : memberCount,
          })}
        </CardTitle>
        <CardDescription>
          {isPublished
            ? t("cards.members.enrichmentComplete", { duration: "4m 22s" })
            : isLive
              ? t("cards.members.liveReadyPool", { count: readyCount })
              : isWarm
                ? t("cards.members.readyDescription", { count: readyCount })
                : t("cards.members.waitingDescription", { count: readyCount })}
        </CardDescription>
        <CardAction>
          {isWarm && !isPublished ? (
            <PublishDialog live={isLive} defaultOpen={dialog === "publish"} />
          ) : (
            <Button type="button" size="sm" disabled>
              {t("actions.publishCandidates")}
            </Button>
          )}
        </CardAction>
      </CardHeader>

      {isPublished ? (
        <CardContent className="flex flex-col gap-4">
          <EnrichmentSummary />
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium">{PUBLISHED_RESULTS[0].name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {PUBLISHED_RESULTS[0].email}
                </p>
              </div>
              <Badge variant="success">
                <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
                {t("cards.members.willEnterSequence")}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium">{PUBLISHED_RESULTS[1].name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {PUBLISHED_RESULTS[1].email}
                </p>
              </div>
              <Badge variant="warning">
                {t("cards.members.verificationFailed")}
              </Badge>
            </div>
          </div>
        </CardContent>
      ) : null}

      {isLive ? (
        <CardContent className="flex flex-col gap-4">
          {state === "live-batch" ? <EnrichmentSummary batch /> : null}
          <LiveMembersTable includeBatch={state === "live-batch"} />
        </CardContent>
      ) : null}

      {isPublished ? (
        <CardFooter className="flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex max-w-2xl flex-col gap-1">
            <p className="font-medium">{t("cards.members.linkedinOnly")}</p>
            <p className="text-xs text-muted-foreground">
              {t("cards.members.linkedinDescription", { count: 6 })}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm">
              <DownloadIcon data-icon="inline-start" aria-hidden="true" />
              {t("actions.exportHeyReach")}
            </Button>
          </div>
        </CardFooter>
      ) : null}
    </Card>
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

export function OutreachScreen({ dialog, sending }: OutreachScreenProps) {
  const t = useTranslations("Product.Outreach");
  const state = placeholderStateFor(sending);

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
        <SequenceCard state={state} />
        <MembersCard dialog={dialog} state={state} />
        <Launch sending={sending} />
        {state === "live" ? <SuppressionCard dialog={dialog} /> : null}
      </div>
    </section>
  );
}
