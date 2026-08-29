"use client";

import { useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  Clock3Icon,
  DownloadIcon,
  GripVerticalIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import { OrderDomainDialog } from "@/features/companies/components/order-domain-dialog";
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
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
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

export type OutreachState =
  "fresh" | "warming" | "ready" | "published" | "live" | "live-batch";

type PrelaunchOutreachState = Exclude<OutreachState, "live" | "live-batch">;

export type OutreachDialog = "order" | "publish" | "suppression";

export type OutreachScreenProps = {
  dialog?: OutreachDialog;
  state?: OutreachState;
};

type MemberStatus =
  "inSequence" | "replied" | "completed" | "bounced" | "unsubscribed";

const CAMPAIGN = {
  company: "Warp",
  domain: "warpcareers.com",
  inbox: "recruiting@warpcareers.com",
  spareInbox: "talent@warpcareers.com",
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
  email: "alex.rivera@gmail.com",
  signature: "Sarah",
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

function SendingSetupCard({
  dialog,
  state,
}: {
  dialog: OutreachDialog | undefined;
  state: OutreachState;
}) {
  const t = useTranslations("Product.Outreach");

  if (state === "fresh") {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("cards.sending.title")}</CardTitle>
          <CardDescription>
            {t("cards.sending.noDomainDescription", {
              company: CAMPAIGN.company,
            })}
          </CardDescription>
          <CardAction>
            <OrderDomainDialog
              company={CAMPAIGN.company}
              defaultOpen={dialog === "order"}
              domain={CAMPAIGN.domain}
              inbox={CAMPAIGN.inbox}
              sender={CAMPAIGN.sender}
              triggerLabel={t("actions.orderDomain")}
            />
          </CardAction>
        </CardHeader>
        <CardContent>
          <Alert variant="warning">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>{t("cards.sending.leadTimeTitle")}</AlertTitle>
            <AlertDescription>
              {t("cards.sending.leadTimeDescription")}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  const isWarming = state === "warming";
  const isLive = state === "live" || state === "live-batch";

  return (
    <Collapsible className="group/setup" defaultOpen={isWarming}>
      <Card size="sm">
        <CardHeader className="has-data-[slot=card-action]:grid-cols-1 sm:has-data-[slot=card-action]:grid-cols-[1fr_auto]">
          <CardTitle>
            {t("cards.sending.domainTitle", { domain: CAMPAIGN.domain })}
          </CardTitle>
          <CardDescription>
            {isWarming
              ? t("cards.sending.orderedDescription", {
                  date: CAMPAIGN.orderedDate,
                })
              : isLive
                ? t("cards.sending.liveDescription", {
                    inbox: CAMPAIGN.inbox,
                    sender: CAMPAIGN.sender,
                  })
                : t("cards.sending.campaignDescription", {
                    inbox: CAMPAIGN.inbox,
                    sender: CAMPAIGN.sender,
                  })}
          </CardDescription>
          <CardAction className="col-start-1 row-span-1 row-start-3 mt-2 flex flex-wrap items-center gap-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
            <Badge variant={isWarming ? "warning" : "success"}>
              {isWarming
                ? t("statuses.warming")
                : isLive
                  ? t("statuses.sending")
                  : t("statuses.warmed")}
            </Badge>
            {isLive ? (
              <Badge variant="outline">
                {t("cards.sending.dailyCap", { sent: 18, total: 30 })}
              </Badge>
            ) : null}
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("cards.sending.toggle")}
                />
              }
            >
              <ChevronDownIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="transition-transform group-data-open/setup:rotate-180"
              />
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>

        <CollapsibleContent>
          <CardContent className="flex flex-col gap-4">
            {isWarming ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Progress value={68} aria-label={CAMPAIGN.inbox}>
                  <ProgressLabel>{CAMPAIGN.inbox}</ProgressLabel>
                  <ProgressValue>
                    {(_, value) =>
                      t("cards.sending.warmupValue", {
                        date: CAMPAIGN.safeDate,
                        percent: value ?? 68,
                      })
                    }
                  </ProgressValue>
                </Progress>
                <Progress value={41} aria-label={CAMPAIGN.spareInbox}>
                  <ProgressLabel>{CAMPAIGN.spareInbox}</ProgressLabel>
                  <ProgressValue>
                    {(_, value) =>
                      t("cards.sending.warmupValue", {
                        date: CAMPAIGN.spareSafeDate,
                        percent: value ?? 41,
                      })
                    }
                  </ProgressValue>
                </Progress>
              </div>
            ) : (
              <Alert variant="success">
                <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
                <AlertTitle>
                  {t("cards.sending.warmedTitle", {
                    date: CAMPAIGN.safeDate,
                  })}
                </AlertTitle>
                <AlertDescription>
                  {t("cards.sending.warmedDescription", {
                    inbox: CAMPAIGN.spareInbox,
                  })}
                </AlertDescription>
              </Alert>
            )}

            <dl className="grid gap-3 text-sm md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <dt className="font-medium">{t("cards.sending.capLabel")}</dt>
                <dd className="text-muted-foreground">
                  {isWarming
                    ? t("cards.sending.capRamping", { from: 12, to: 30 })
                    : t("cards.sending.capReady", { count: 30 })}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-medium">
                  {t("cards.sending.senderLabel")}
                </dt>
                <dd className="text-muted-foreground">
                  {t("email.senderAddress", {
                    email: CAMPAIGN.inbox,
                    sender: CAMPAIGN.sender,
                  })}
                </dd>
              </div>
            </dl>
          </CardContent>
        </CollapsibleContent>

        {isLive ? (
          <CardFooter className="justify-end">
            <Button type="button" variant="outline" size="sm">
              {t("actions.pause")}
            </Button>
          </CardFooter>
        ) : null}
      </Card>
    </Collapsible>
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
                <p className="text-sm">{PREVIEW.signature}</p>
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

  return (
    <Table>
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

function GateRow({
  checked,
  description,
  label,
}: {
  checked: boolean;
  description: string;
  label: string;
}) {
  return (
    <Field orientation="horizontal" data-disabled>
      <Checkbox checked={checked} disabled aria-label={label} />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
        <span className="font-medium">{label}</span>
        <Badge variant={checked ? "success" : "warning"}>{description}</Badge>
      </div>
    </Field>
  );
}

function LaunchCard({ state }: { state: PrelaunchOutreachState }) {
  const t = useTranslations("Product.Outreach");
  const inboxReady = state !== "fresh" && state !== "warming";
  const membersReady = state === "published";

  function inboxDescription() {
    if (state === "fresh") return t("cards.launch.states.noDomain");
    if (state === "warming") {
      return t("cards.launch.states.warming", { date: CAMPAIGN.safeDate });
    }
    return t("cards.launch.states.inboxReady", { inbox: CAMPAIGN.inbox });
  }

  function membersDescription() {
    if (state === "fresh" || state === "warming") {
      return t("cards.launch.states.needsWarmedInbox");
    }
    if (state === "ready") return t("cards.launch.states.nonePublished");
    return t("cards.launch.states.published", { count: 22 });
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("cards.launch.title")}</CardTitle>
        <CardDescription>{t("cards.launch.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldSet>
          <FieldLegend className="sr-only">
            {t("cards.launch.gatesLegend")}
          </FieldLegend>
          <FieldGroup className="gap-3">
            <GateRow
              checked={inboxReady}
              label={t("cards.launch.gates.warmedInbox")}
              description={inboxDescription()}
            />
            <GateRow
              checked={membersReady}
              label={t("cards.launch.gates.candidatesPublished")}
              description={membersDescription()}
            />
          </FieldGroup>
        </FieldSet>
      </CardContent>
      <CardFooter className="gap-3">
        <Button type="button" disabled={!membersReady}>
          {t("actions.launch")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {membersReady
            ? t("cards.launch.readyFooter")
            : inboxReady
              ? t("cards.launch.oneGateRemaining")
              : t("cards.launch.lockedFooter")}
        </p>
      </CardFooter>
    </Card>
  );
}

export function OutreachScreen({
  dialog,
  state = "live",
}: OutreachScreenProps) {
  const t = useTranslations("Product.Outreach");

  return (
    <section
      aria-labelledby="outreach-screen-title"
      className="bg-background p-4 text-foreground md:p-6"
    >
      <h2 id="outreach-screen-title" className="sr-only">
        {t("title")}
      </h2>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <SendingSetupCard dialog={dialog} state={state} />
        <SequenceCard state={state} />
        <MembersCard dialog={dialog} state={state} />
        {state === "live" || state === "live-batch" ? (
          <SuppressionCard dialog={dialog} />
        ) : (
          <LaunchCard state={state} />
        )}
      </div>
    </section>
  );
}
