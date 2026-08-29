"use client";

import { useTranslations } from "next-intl";
import { type ReactNode } from "react";
import {
  CalendarClockIcon,
  CheckIcon,
  ClipboardIcon,
  LinkIcon,
  MailIcon,
  MessageSquareReplyIcon,
  PencilIcon,
  SearchIcon,
  SendIcon,
  ShieldXIcon,
} from "lucide-react";

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export type TriageState =
  | "interested"
  | "submit"
  | "reply"
  | "auto-reply"
  | "other"
  | "not-interested"
  | "linkedin"
  | "approved-intro"
  | "unmatched";

export type TriageScreenProps = {
  state?: TriageState;
};

type InboxKind =
  | "interested"
  | "auto-reply"
  | "other"
  | "not-interested"
  | "linkedin"
  | "unmatched";

type Channel = "email" | "linkedin";

type ReplyListItem = {
  channel: Channel;
  company: string;
  edgeTag?: string;
  name: string;
  role: string;
  snippet: string;
  time: string;
};

type ThreadMessage = {
  body: string;
  meta: string;
  sender: string;
  tone: "outbound" | "reply";
};

type InboxFixture = {
  candidate: {
    channel: Channel;
    company: string;
    initials: string;
    name: string;
    role: string;
    roleCompany: string;
    roleName: string;
  };
  label: "interested" | "notInterested" | "autoReply" | "other";
  list: readonly ReplyListItem[];
  messages: readonly ThreadMessage[];
};

const INTERESTED_LIST: readonly ReplyListItem[] = [
  {
    channel: "email",
    company: "Warp",
    name: "Dana Fox",
    role: "Sr SDR",
    snippet: "Yes — this sounds interesting. What’s the comp range?",
    time: "2h",
  },
  {
    channel: "linkedin",
    company: "Warp",
    name: "Priya Shah",
    role: "Sr SDR",
    snippet: "Hey Sarah — open to hearing more. How remote-friendly…",
    time: "2h",
  },
  {
    channel: "email",
    company: "Nimbus Health",
    name: "Ken Ito",
    role: "ML Engineer",
    snippet: "Interested — can we talk after my current sprint ends?",
    time: "2h",
  },
] as const;

const INTERESTED: InboxFixture = {
  candidate: {
    channel: "email",
    company: "Plaid",
    initials: "DF",
    name: "Dana Fox",
    role: "SDR II",
    roleCompany: "Warp",
    roleName: "Sr SDR",
  },
  label: "interested",
  list: INTERESTED_LIST,
  messages: [
    {
      body: "quick one, Dana — saw you run outbound at Plaid. Sarah (Warp’s founder) is hiring one senior SDR to own outbound end-to-end. Worth a look?",
      meta: "recruiting@warpcareers.com · step 1 · Sep 5",
      sender: "Sarah at Warp",
      tone: "outbound",
    },
    {
      body: "Yes — this sounds interesting. What’s the comp range, and is the team fully remote? Happy to grab time this week.",
      meta: "dana.fox@gmail.com · Sep 5, 2:14 PM",
      sender: "Dana Fox",
      tone: "reply",
    },
  ],
};

const LINKEDIN: InboxFixture = {
  candidate: {
    channel: "linkedin",
    company: "Brex",
    initials: "PS",
    name: "Priya Shah",
    role: "SDR",
    roleCompany: "Warp",
    roleName: "Sr SDR",
  },
  label: "interested",
  list: INTERESTED_LIST,
  messages: [
    {
      body: "Hey Sarah — open to hearing more. How remote-friendly is the team, and what does ramp look like?",
      meta: "via HeyReach sync · Sep 6, 9:02 AM",
      sender: "Priya Shah",
      tone: "reply",
    },
  ],
};

const AUTO_REPLY: InboxFixture = {
  candidate: {
    channel: "email",
    company: "Mercury",
    initials: "AR",
    name: "Alex Rivera",
    role: "Sr SDR",
    roleCompany: "Warp",
    roleName: "Sr SDR",
  },
  label: "autoReply",
  list: [
    {
      channel: "email",
      company: "Warp",
      name: "Alex Rivera",
      role: "Sr SDR",
      snippet: "Automatic reply: I’m out of office until Sep 15…",
      time: "2h",
    },
    {
      channel: "email",
      company: "Warp",
      name: "Rob Vance",
      role: "Sr SDR",
      snippet: "OOO — parental leave, back Oct 1",
      time: "2h",
    },
  ],
  messages: [
    {
      body: "quick one, Alex — saw you built the outbound motion at Mercury from scratch…",
      meta: "recruiting@warpcareers.com · step 1 · Sep 4",
      sender: "Sarah at Warp",
      tone: "outbound",
    },
    {
      body: "Automatic reply: I’m out of office until Sep 15 with limited email access. For urgent matters contact…",
      meta: "automatic · Sep 4",
      sender: "Alex Rivera",
      tone: "reply",
    },
  ],
};

const OTHER: InboxFixture = {
  candidate: {
    channel: "email",
    company: "Stripe",
    initials: "LC",
    name: "Lena Cho",
    role: "AE",
    roleCompany: "Warp",
    roleName: "Founding AE",
  },
  label: "other",
  list: [
    {
      channel: "email",
      company: "Warp",
      edgeTag: "new-address",
      name: "Lena Cho",
      role: "Founding AE",
      snippet: "Use my other email: lena.c.pro@gmail.com",
      time: "2h",
    },
    {
      channel: "email",
      company: "Warp",
      edgeTag: "referral",
      name: "Rob Vance",
      role: "Sr SDR",
      snippet: "I’m interested but for my co-founder, not me",
      time: "3h",
    },
    {
      channel: "linkedin",
      company: "Nimbus Health",
      edgeTag: "third-party",
      name: "Ken Ito",
      role: "ML Engineer",
      snippet: "Can you call my recruiter? She handles all my…",
      time: "4h",
    },
  ],
  messages: [
    {
      body: "Lena — Sarah (Warp’s founder) is hiring a founding AE to build the sales motion from zero…",
      meta: "recruiting@warpcareers.com · step 1 · Sep 3",
      sender: "Sarah at Warp",
      tone: "outbound",
    },
    {
      body: "This is my work address — please use my other email: lena.c.pro@gmail.com. Happy to keep talking there.",
      meta: "lena.cho@stripe.com · Sep 6 · tag: new-address",
      sender: "Lena Cho",
      tone: "reply",
    },
  ],
};

const NOT_INTERESTED: InboxFixture = {
  candidate: {
    channel: "email",
    company: "Attio",
    initials: "MW",
    name: "Marcus Webb",
    role: "Sr SDR",
    roleCompany: "Warp",
    roleName: "Sr SDR",
  },
  label: "notInterested",
  list: [
    {
      channel: "email",
      company: "Warp",
      name: "Marcus Webb",
      role: "Sr SDR",
      snippet: "Thanks, but I’m happy at Attio — not looking right now.",
      time: "1d",
    },
    {
      channel: "email",
      company: "Warp",
      name: "Tom Osei",
      role: "Sr SDR",
      snippet: "Please remove me from this list.",
      time: "1d",
    },
    {
      channel: "linkedin",
      company: "Nimbus Health",
      name: "Ana Sousa",
      role: "ML Engineer",
      snippet: "Not a fit for me, good luck with the search!",
      time: "1d",
    },
  ],
  messages: [
    {
      body: "quick one, Marcus — saw you carry the top of funnel at Attio…",
      meta: "recruiting@warpcareers.com · step 1 · Sep 4",
      sender: "Sarah at Warp",
      tone: "outbound",
    },
    {
      body: "Floating this back up, Marcus — happy to share comp band…",
      meta: "recruiting@warpcareers.com · step 2 · Sep 7",
      sender: "Sarah at Warp",
      tone: "outbound",
    },
    {
      body: "Thanks, but I’m happy at Attio — not looking right now. Good luck with the search!",
      meta: "marcus.webb@gmail.com · Sep 8",
      sender: "Marcus Webb",
      tone: "reply",
    },
  ],
};

const UNMATCHED = {
  candidate: {
    channel: "linkedin" as const,
    company: "HeyReach",
    initials: "PS",
    name: "P. Shah-Mehta",
    role: "Unknown profile",
    roleCompany: "Unmatched",
    roleName: "LinkedIn reply",
  },
  list: [
    {
      channel: "linkedin" as const,
      company: "Unmatched",
      name: "P. Shah-Mehta",
      role: "LinkedIn reply",
      snippet: "Thanks for reaching out — which role is this for?",
      time: "3h",
    },
  ],
  messages: [
    {
      body: "Hi — saw your outbound work at Brex. Sarah (Warp’s founder) is hiring one senior SDR to own outbound end-to-end. Open to hearing more?",
      meta: "sent from HeyReach · Sep 6",
      sender: "Sarah at Warp",
      tone: "outbound" as const,
    },
    {
      body: "Thanks for reaching out — which role is this for? I changed my profile URL recently, maybe that’s why you have my old one.",
      meta: "via HeyReach sync · Sep 8, 11:40 AM",
      sender: "P. Shah-Mehta",
      tone: "reply" as const,
    },
  ],
} as const;

const SUBMIT_NOTE =
  "Dana has spent 2.5 years running outbound at Plaid, promoted within the SDR seat — exactly the early-stage, outbound-heavy profile from your brief. She replied same-day asking for comp and remote setup, and wants time this week.";

const EMAIL_REPLY_DRAFT =
  "Great to hear, Dana! Comp is $75–95k OTE and the team is US-remote (ET/CT preferred). Easiest next step: grab any slot on Sarah’s calendar — calendly.com/sarah-warp. She’d love to walk you through how outbound runs at Warp.\n\n— Sarah";

const LINKEDIN_REPLY_DRAFT =
  "Hi Priya — fully US-remote, ET/CT preferred. Ramp is 30 days shadowing Sarah’s own pipeline, then you own outbound. Want me to send over comp details + her calendar?";

const INTRO_SCHEDULING_URL = "https://calendly.com/sarah-warp";

function ChannelBadge({ channel }: { channel: Channel }) {
  const t = useTranslations("Product.Triage");

  return (
    <Badge variant={channel === "linkedin" ? "info" : "secondary"}>
      {channel === "linkedin" ? (
        <MessageSquareReplyIcon data-icon="inline-start" aria-hidden="true" />
      ) : (
        <MailIcon data-icon="inline-start" aria-hidden="true" />
      )}
      {t(`channels.${channel}`)}
    </Badge>
  );
}

function replyListItemVariant(isSelected: boolean) {
  return isSelected ? ("secondary" as const) : ("ghost" as const);
}

function ReplyList({
  items,
  selectedName,
}: {
  items: readonly ReplyListItem[];
  selectedName: string;
}) {
  const t = useTranslations("Product.Triage");
  const groups = items.reduce<
    { company: string; items: ReplyListItem[]; role: string }[]
  >((currentGroups, item) => {
    const existing = currentGroups.find(
      (group) => group.company === item.company && group.role === item.role,
    );

    if (existing) {
      existing.items.push(item);
      return currentGroups;
    }

    currentGroups.push({
      company: item.company,
      items: [item],
      role: item.role,
    });
    return currentGroups;
  }, []);

  return (
    <aside
      aria-label={t("list.ariaLabel")}
      className="min-h-0 border-b bg-muted/20 md:border-r md:border-b-0"
    >
      <ScrollArea className="h-64 md:h-[38rem]">
        <div className="flex flex-col gap-3 p-2">
          {groups.map((group) => (
            <section
              key={`${group.company}-${group.role}`}
              aria-label={t("list.groupLabel", {
                company: group.company,
                role: group.role,
              })}
              className="flex flex-col gap-1"
            >
              <h2 className="px-2 pt-2 type-label font-semibold text-muted-foreground">
                {t("list.groupLabel", {
                  company: group.company,
                  role: group.role,
                })}
              </h2>
              {group.items.map((item) => {
                const variant = replyListItemVariant(
                  item.name === selectedName,
                );

                return (
                  <Button
                    key={item.name}
                    type="button"
                    variant={variant}
                    className="h-auto w-full justify-start p-3 text-left whitespace-normal"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">
                          {item.name}
                        </span>
                        <ChannelBadge channel={item.channel} />
                        {item.edgeTag ? (
                          <Badge variant="outline">{item.edgeTag}</Badge>
                        ) : null}
                        <span className="ml-auto text-xs text-muted-foreground">
                          {item.time}
                        </span>
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {item.snippet}
                      </span>
                    </span>
                  </Button>
                );
              })}
            </section>
          ))}
        </div>
      </ScrollArea>
    </aside>
  );
}

function ThreadHeader({
  clientApproved = false,
  fixture,
}: {
  clientApproved?: boolean;
  fixture: InboxFixture;
}) {
  const t = useTranslations("Product.Triage");
  const labelOptions = [
    { label: t("labels.interested"), value: "interested" },
    { label: t("labels.notInterested"), value: "notInterested" },
    { label: t("labels.autoReply"), value: "autoReply" },
    { label: t("labels.other"), value: "other" },
  ];

  return (
    <header className="flex flex-wrap items-center gap-3 border-b bg-card p-4">
      <Avatar>
        <AvatarFallback>{fixture.candidate.initials}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-heading type-card-title font-semibold">
          {fixture.candidate.name}
        </h2>
        <p className="truncate text-xs text-muted-foreground">
          {t("thread.candidateMeta", {
            company: fixture.candidate.company,
            role: fixture.candidate.role,
            roleCompany: fixture.candidate.roleCompany,
            roleName: fixture.candidate.roleName,
          })}
        </p>
      </div>
      <ChannelBadge channel={fixture.candidate.channel} />
      {clientApproved ? (
        <Badge variant="success">{t("thread.clientApproved")}</Badge>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t("thread.label")}
          </span>
          <Select items={labelOptions} defaultValue={fixture.label}>
            <SelectTrigger
              size="sm"
              aria-label={t("thread.labelControl", {
                candidate: fixture.candidate.name,
              })}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {labelOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      )}
    </header>
  );
}

function ThreadMessages({ messages }: { messages: readonly ThreadMessage[] }) {
  const t = useTranslations("Product.Triage");

  return (
    <div className="flex flex-col gap-3">
      {messages.map((message, index) => {
        return (
          <Card
            key={`${message.sender}-${index}`}
            size="sm"
            aria-label={t("thread.messageFrom", { sender: message.sender })}
          >
            <CardHeader>
              <CardTitle>{message.sender}</CardTitle>
              <CardDescription>{message.meta}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="leading-relaxed">{message.body}</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function SubmitDialog({
  candidate,
  company,
  defaultOpen = false,
}: {
  candidate: string;
  company: string;
  defaultOpen?: boolean;
}) {
  const t = useTranslations("Product.Triage");

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button />}>
        <SendIcon data-icon="inline-start" aria-hidden="true" />
        {t("actions.submit")}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-xl"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>
            {t("dialogs.submit.title", { candidate, company })}
          </DialogTitle>
          <DialogDescription>
            {t("dialogs.submit.description", { company })}
          </DialogDescription>
        </DialogHeader>

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="triage-submit-note">
              {t("dialogs.submit.noteLabel")}
            </FieldLabel>
            <Textarea
              id="triage-submit-note"
              defaultValue={SUBMIT_NOTE}
              className="min-h-36"
            />
            <FieldDescription>
              {t("dialogs.submit.noteDescription")}
            </FieldDescription>
          </Field>
        </FieldGroup>

        <Alert variant="success">
          <CheckIcon aria-hidden="true" />
          <AlertTitle>{t("dialogs.submit.groundedTitle")}</AlertTitle>
          <AlertDescription>
            <span className="flex flex-wrap gap-2">
              <Badge variant="success">{t("sources.profile")}</Badge>
              <Badge variant="success">{t("sources.reply")}</Badge>
            </span>
            <span className="mt-2 block">
              {t("dialogs.submit.groundedDescription")}
            </span>
          </AlertDescription>
        </Alert>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("actions.cancel")}
          </DialogClose>
          <Button type="button">
            <SendIcon data-icon="inline-start" aria-hidden="true" />
            {t("dialogs.submit.confirm", { company })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ActionFooter({
  candidate,
  company,
  submitOpen = false,
}: {
  candidate: string;
  company: string;
  submitOpen?: boolean;
}) {
  const t = useTranslations("Product.Triage");

  return (
    <footer
      aria-label={t("actions.footerLabel")}
      className="flex flex-wrap items-center gap-2 border-t bg-card p-4"
    >
      <SubmitDialog
        candidate={candidate}
        company={company}
        defaultOpen={submitOpen}
      />
      <Button type="button" variant="outline">
        {t("actions.decline")}
      </Button>
      <Button type="button" variant="outline">
        <MessageSquareReplyIcon data-icon="inline-start" aria-hidden="true" />
        {t("actions.reply")}
      </Button>
      <Button type="button" variant="destructive">
        <ShieldXIcon data-icon="inline-start" aria-hidden="true" />
        {t("actions.notInterested")}
      </Button>
      <p className="ml-auto hidden max-w-lg text-xs text-muted-foreground xl:block">
        {t("actions.footerDescription")}
      </p>
    </footer>
  );
}

function ReplyComposer({ channel }: { channel: Channel }) {
  const t = useTranslations("Product.Triage");
  const isLinkedIn = channel === "linkedin";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {isLinkedIn ? t("composer.linkedinTitle") : t("composer.emailTitle")}
        </CardTitle>
        <CardDescription>
          {isLinkedIn
            ? t("composer.linkedinDescription")
            : t("composer.emailDescription", {
                inbox: "recruiting@warpcareers.com",
              })}
        </CardDescription>
        <CardAction>
          <Badge variant="info">{t("composer.agentDraft")}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <Field>
          <FieldLabel htmlFor={`triage-${channel}-reply`} className="sr-only">
            {t("composer.replyLabel")}
          </FieldLabel>
          <Textarea
            id={`triage-${channel}-reply`}
            defaultValue={isLinkedIn ? LINKEDIN_REPLY_DRAFT : EMAIL_REPLY_DRAFT}
            className="min-h-32"
          />
        </Field>
      </CardContent>
      <CardFooter className="gap-2">
        <Button type="button">
          {isLinkedIn ? (
            <ClipboardIcon data-icon="inline-start" aria-hidden="true" />
          ) : (
            <SendIcon data-icon="inline-start" aria-hidden="true" />
          )}
          {isLinkedIn ? t("actions.copyReply") : t("actions.sendReply")}
        </Button>
        <Button type="button" variant="outline">
          {t("actions.discardDraft")}
        </Button>
      </CardFooter>
    </Card>
  );
}

function ThreadNotice({ kind }: { kind: InboxKind }) {
  const t = useTranslations("Product.Triage");

  if (kind === "auto-reply") {
    return (
      <Alert variant="warning">
        <CalendarClockIcon aria-hidden="true" />
        <AlertTitle>{t("notices.autoReply.title")}</AlertTitle>
        <AlertDescription>
          {t("notices.autoReply.description", { candidate: "Alex" })}
        </AlertDescription>
        <AlertAction className="static col-start-2 mt-2">
          <Button type="button" size="sm">
            <CalendarClockIcon data-icon="inline-start" aria-hidden="true" />
            {t("actions.requeue")}
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  if (kind === "other") {
    return (
      <Alert variant="warning">
        <MailIcon aria-hidden="true" />
        <AlertTitle>{t("notices.newAddress.title")}</AlertTitle>
        <AlertDescription>
          {t("notices.newAddress.description", { candidate: "Lena" })}
        </AlertDescription>
        <AlertAction className="static col-start-2 mt-2">
          <Button type="button" size="sm">
            <MailIcon data-icon="inline-start" aria-hidden="true" />
            {t("actions.updateEmail")}
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  if (kind === "interested") {
    return (
      <Alert variant="info">
        <MessageSquareReplyIcon aria-hidden="true" />
        <AlertTitle>{t("notices.agentDraft.title")}</AlertTitle>
        <AlertDescription>
          {t("notices.agentDraft.description")}
        </AlertDescription>
      </Alert>
    );
  }

  if (kind === "linkedin") {
    return (
      <Alert variant="info">
        <MessageSquareReplyIcon aria-hidden="true" />
        <AlertTitle>{t("notices.linkedin.title")}</AlertTitle>
        <AlertDescription>{t("notices.linkedin.description")}</AlertDescription>
      </Alert>
    );
  }

  return null;
}

function ApprovedIntroDraft({
  candidate,
  messages,
}: {
  candidate: string;
  messages: readonly ThreadMessage[];
}) {
  const t = useTranslations("Product.Triage");

  return (
    <div className="flex flex-col gap-3">
      <Alert variant="success">
        <CheckIcon aria-hidden="true" />
        <AlertTitle>
          {t("intro.approval.title", { approver: "Sarah" })}
        </AlertTitle>
        <AlertDescription>
          {t("intro.approval.description", {
            note: "Use my Thursday slots",
            time: "2:14 PM",
          })}
        </AlertDescription>
      </Alert>

      <ThreadMessages messages={messages} />

      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("intro.draft.title")}</CardTitle>
          <CardDescription>
            {t("intro.draft.description", {
              inbox: "recruiting@warpcareers.com",
            })}
          </CardDescription>
          <CardAction>
            <Badge variant="warning">{t("intro.draft.badge")}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="leading-relaxed">
            {t.rich("intro.draft.body", {
              approver: "Sarah",
              candidate,
              comp: "$75–95k OTE",
              schedulingLink: (chunks: ReactNode) => (
                <a
                  href={INTRO_SCHEDULING_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {chunks}
                </a>
              ),
              schedulingUrl: "calendly.com/sarah-warp",
              slotNote: "Thursday has the most open slots",
            })}
          </p>
          <p>{t("intro.draft.signoff", { sender: "Sarah" })}</p>
        </CardContent>
        <CardFooter className="flex-wrap gap-2">
          <Button type="button">
            <SendIcon data-icon="inline-start" aria-hidden="true" />
            {t("actions.sendIntro")}
          </Button>
          <Button type="button" variant="outline">
            <PencilIcon data-icon="inline-start" aria-hidden="true" />
            {t("actions.editDraft")}
          </Button>
          <p className="ml-auto text-xs text-muted-foreground">
            {t("intro.draft.manualReview")}
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}

function TriageWorkspace({
  clientApproved = false,
  fixture,
  kind,
  replyOpen = false,
  submitOpen = false,
}: {
  clientApproved?: boolean;
  fixture: InboxFixture;
  kind: InboxKind;
  replyOpen?: boolean;
  submitOpen?: boolean;
}) {
  return (
    <div className="grid min-h-[38rem] overflow-hidden rounded-xl border bg-card md:grid-cols-[18rem_minmax(0,1fr)]">
      <ReplyList items={fixture.list} selectedName={fixture.candidate.name} />
      <section className="flex min-h-0 min-w-0 flex-col">
        <ThreadHeader fixture={fixture} clientApproved={clientApproved} />
        <ScrollArea className="h-[32rem] flex-1">
          <div className="flex flex-col gap-3 p-4">
            {clientApproved ? (
              <ApprovedIntroDraft
                candidate={fixture.candidate.name}
                messages={fixture.messages}
              />
            ) : (
              <>
                <ThreadMessages messages={fixture.messages} />
                {replyOpen || kind === "linkedin" ? (
                  <ReplyComposer channel={fixture.candidate.channel} />
                ) : (
                  <ThreadNotice kind={kind} />
                )}
              </>
            )}
          </div>
        </ScrollArea>
        <ActionFooter
          candidate={fixture.candidate.name}
          company={fixture.candidate.roleCompany}
          submitOpen={submitOpen}
        />
      </section>
    </div>
  );
}

function CandidateLinker() {
  const t = useTranslations("Product.Triage");
  const candidates = [
    {
      company: "Brex",
      initials: "PS",
      name: "Priya Shah",
      role: "SDR — Warp · Sr SDR",
    },
    {
      company: "Deel",
      initials: "RS",
      name: "Rina Shah",
      role: "SDR — Nimbus · ML Engineer",
    },
  ] as const;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("linker.title")}</CardTitle>
        <CardDescription>{t("linker.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={t("linker.searchLabel")}
            placeholder={t("linker.searchPlaceholder")}
            defaultValue="shah"
          />
        </InputGroup>
        <div className="flex flex-col gap-2">
          {candidates.map((candidate) => (
            <div
              key={candidate.name}
              className="flex items-center gap-3 rounded-lg border p-3"
            >
              <Avatar size="sm">
                <AvatarFallback>{candidate.initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{candidate.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {t("linker.candidateMeta", {
                    company: candidate.company,
                    role: candidate.role,
                  })}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm">
                <LinkIcon data-icon="inline-start" aria-hidden="true" />
                {t("actions.link")}
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
      <CardFooter>
        <p className="text-xs text-muted-foreground">{t("linker.footer")}</p>
      </CardFooter>
    </Card>
  );
}

function UnmatchedWorkspace() {
  const t = useTranslations("Product.Triage");

  return (
    <div className="grid min-h-[38rem] overflow-hidden rounded-xl border bg-card md:grid-cols-[18rem_minmax(0,1fr)]">
      <ReplyList
        items={UNMATCHED.list}
        selectedName={UNMATCHED.candidate.name}
      />
      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b bg-card p-4">
          <Avatar>
            <AvatarFallback>{UNMATCHED.candidate.initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-heading type-card-title font-semibold">
              {UNMATCHED.candidate.name}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {t("thread.unmatchedMeta")}
            </p>
          </div>
          <ChannelBadge channel={UNMATCHED.candidate.channel} />
          <Badge variant="warning">{t("labels.unmatched")}</Badge>
        </header>
        <ScrollArea className="h-[32rem] flex-1">
          <div className="flex flex-col gap-3 p-4">
            <ThreadMessages messages={UNMATCHED.messages} />
            <Separator />
            <Alert variant="warning">
              <LinkIcon aria-hidden="true" />
              <AlertTitle>{t("linker.requiredTitle")}</AlertTitle>
              <AlertDescription>
                {t("linker.requiredDescription")}
              </AlertDescription>
            </Alert>
            <CandidateLinker />
          </div>
        </ScrollArea>
      </section>
    </div>
  );
}

function tabForState(state: TriageState) {
  if (state === "auto-reply") return "autoReply";
  if (state === "other") return "other";
  if (state === "not-interested") return "notInterested";
  if (state === "unmatched") return "unmatched";
  return "interested";
}

export function TriageScreen({ state = "interested" }: TriageScreenProps) {
  const t = useTranslations("Product.Triage");
  const interestedFixture = state === "linkedin" ? LINKEDIN : INTERESTED;

  return (
    <section className="min-h-full bg-background p-4 text-foreground md:p-6">
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-1">
          <h1 className="font-heading type-page-title font-bold tracking-page-title">
            {t("title")}
          </h1>
          <p className="type-body text-muted-foreground">{t("description")}</p>
        </header>

        <Tabs defaultValue={tabForState(state)} className="min-w-0">
          <div className="max-w-full min-w-0 overflow-x-auto pb-1">
            <TabsList aria-label={t("tabs.ariaLabel")} className="min-w-max">
              <TabsTrigger value="interested">
                {t("tabs.interested", { count: 6 })}
              </TabsTrigger>
              <TabsTrigger value="notInterested">
                {t("tabs.notInterested", { count: 4 })}
              </TabsTrigger>
              <TabsTrigger value="autoReply">
                {t("tabs.autoReply", { count: 2 })}
              </TabsTrigger>
              <TabsTrigger value="other">
                {t("tabs.other", { count: 3 })}
              </TabsTrigger>
              <TabsTrigger value="unmatched">
                {t("tabs.unmatched", { count: 1 })}
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="interested">
            <TriageWorkspace
              fixture={interestedFixture}
              kind={state === "linkedin" ? "linkedin" : "interested"}
              clientApproved={state === "approved-intro"}
              replyOpen={state === "reply"}
              submitOpen={state === "submit"}
            />
          </TabsContent>
          <TabsContent value="notInterested">
            <TriageWorkspace fixture={NOT_INTERESTED} kind="not-interested" />
          </TabsContent>
          <TabsContent value="autoReply">
            <TriageWorkspace fixture={AUTO_REPLY} kind="auto-reply" />
          </TabsContent>
          <TabsContent value="other">
            <TriageWorkspace fixture={OTHER} kind="other" />
          </TabsContent>
          <TabsContent value="unmatched">
            <UnmatchedWorkspace />
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
