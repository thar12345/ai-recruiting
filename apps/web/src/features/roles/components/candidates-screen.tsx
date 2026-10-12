"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowRightIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  MailIcon,
  MessageSquareIcon,
  ShieldOffIcon,
  UserRoundIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

type CandidateState =
  | "surfaced"
  | "cplApproved"
  | "cplRejected"
  | "published"
  | "inSequence"
  | "replied"
  | "submitted"
  | "clientApproved"
  | "clientPassed"
  | "introduced"
  | "scheduled"
  | "interviewing"
  | "offer";

type CandidateFilter = CandidateState | "all";

type CandidateTimelineEvent = {
  detail?: string;
  state: CandidateState;
  timestamp: string;
};

type CandidateMessage = {
  body: string;
  channel: "email" | "linkedin" | "slack";
  id: string;
};

type Candidate = {
  company: string;
  contactVerified: boolean;
  email?: string;
  headline: string;
  id: string;
  linkedinOnly: boolean;
  linkedinUrl: string;
  messages: readonly CandidateMessage[];
  name: string;
  reason: string;
  replyLabel?: "autoReply" | "interested" | "notInterested" | "other";
  role: string;
  score: number;
  sequenceStep?: number;
  state: CandidateState;
  tenure: string;
  tier: 1 | 2 | 3;
  timeline: readonly CandidateTimelineEvent[];
};

const STATE_LABEL_KEYS = {
  clientApproved: "candidates.states.clientApproved",
  clientPassed: "candidates.states.clientPassed",
  cplApproved: "candidates.states.cplApproved",
  cplRejected: "candidates.states.cplRejected",
  inSequence: "candidates.states.inSequence",
  interviewing: "candidates.states.interviewing",
  introduced: "candidates.states.introduced",
  offer: "candidates.states.offer",
  published: "candidates.states.published",
  replied: "candidates.states.replied",
  scheduled: "candidates.states.scheduled",
  submitted: "candidates.states.submitted",
  surfaced: "candidates.states.surfaced",
} as const;

const PRIMARY_FILTERS = [
  { count: 213, labelKey: "candidates.filters.all", value: "all" },
  {
    count: 87,
    labelKey: "candidates.filters.surfaced",
    value: "surfaced",
  },
  {
    count: 32,
    labelKey: "candidates.filters.cplApproved",
    value: "cplApproved",
  },
  {
    count: 41,
    labelKey: "candidates.filters.inSequence",
    value: "inSequence",
  },
  {
    count: 11,
    labelKey: "candidates.filters.replied",
    value: "replied",
  },
  {
    count: 14,
    labelKey: "candidates.filters.submitted",
    value: "submitted",
  },
  {
    count: 6,
    labelKey: "candidates.filters.clientApproved",
    value: "clientApproved",
  },
] as const;

const MORE_FILTERS: readonly CandidateState[] = [
  "cplRejected",
  "published",
  "clientPassed",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
];

const PIPELINE_STATES: readonly CandidateState[] = [
  "surfaced",
  "cplApproved",
  "cplRejected",
  "published",
  "inSequence",
  "replied",
  "submitted",
  "clientApproved",
  "clientPassed",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
];

const CANDIDATES = [
  {
    company: "Brex",
    contactVerified: true,
    email: "j.reyes.sf@gmail.com",
    headline: "Outbound SDR with fintech scale-up experience",
    id: "jordan-reyes",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [
      {
        body: "Step 1 from Sarah at Warp — saw you built outbound at Brex.",
        channel: "email",
        id: "message-1",
      },
      {
        body: "Jordan — Definitely open to hearing more.",
        channel: "email",
        id: "message-2",
      },
      {
        body: "Sarah — Strong. Does he have management ambitions?",
        channel: "slack",
        id: "message-3",
      },
      {
        body: "Hayk — IC-first per his reply; happy to probe on the intro call.",
        channel: "slack",
        id: "message-4",
      },
    ],
    name: "Jordan Reyes",
    reason:
      "Outbound SDR at a fintech unicorn, hit 130% quota, and built a seed-stage side project.",
    replyLabel: "interested",
    role: "SDR II",
    score: 90,
    state: "submitted",
    tenure: "2 yrs",
    tier: 1,
    timeline: [
      { state: "surfaced", timestamp: "Aug 14, 09:12" },
      { state: "cplApproved", timestamp: "Aug 15, 10:40" },
      { state: "published", timestamp: "Aug 15, 16:20" },
      { state: "inSequence", timestamp: "Aug 16, 08:00" },
      { state: "replied", timestamp: "Aug 20, 14:03" },
      { state: "submitted", timestamp: "Aug 21, 09:15" },
    ],
  },
  {
    company: "Mercury",
    contactVerified: true,
    email: "alex.rivera@example.com",
    headline: "Outbound SDR who loves the 0→1 grind",
    id: "alex-rivera",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Alex Rivera",
    reason:
      "2.5-year outbound SDR at a Series B fintech, promoted within the seat.",
    role: "Sr SDR",
    score: 92,
    sequenceStep: 2,
    state: "inSequence",
    tenure: "2.5 yrs",
    tier: 1,
    timeline: [
      { state: "surfaced", timestamp: "Aug 18, 10:18" },
      { state: "cplApproved", timestamp: "Aug 19, 11:04" },
      { state: "published", timestamp: "Aug 21, 15:40" },
      { state: "inSequence", timestamp: "Aug 22, 08:00" },
    ],
  },
  {
    company: "Column",
    contactVerified: true,
    email: "priya.shah@example.com",
    headline: "Seed-stage outbound builder",
    id: "priya-shah",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Priya Shah",
    reason: "Built outbound at seed stage with fintech-adjacent experience.",
    replyLabel: "interested",
    role: "SDR II",
    score: 88,
    state: "replied",
    tenure: "2 yrs",
    tier: 1,
    timeline: [
      { state: "surfaced", timestamp: "Aug 17, 13:30" },
      { state: "cplApproved", timestamp: "Aug 18, 09:05" },
      { state: "published", timestamp: "Aug 19, 09:20" },
      { state: "inSequence", timestamp: "Aug 19, 13:00" },
      { state: "replied", timestamp: "Aug 24, 15:12" },
    ],
  },
  {
    company: "Gusto",
    contactVerified: false,
    headline: "Outbound BDR with SMB depth",
    id: "marcus-lee",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Marcus Lee",
    reason: "Strong outbound foundation, but inbound-heavy in the last role.",
    role: "BDR",
    score: 76,
    state: "cplApproved",
    tenure: "1.5 yrs",
    tier: 2,
    timeline: [
      { state: "surfaced", timestamp: "Aug 20, 08:42" },
      { state: "cplApproved", timestamp: "Aug 21, 12:06" },
    ],
  },
  {
    company: "Plaid",
    contactVerified: false,
    headline: "Fintech SDR with enterprise exposure",
    id: "sam-torres",
    linkedinOnly: true,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [
      {
        body: "Sam — Interested. Can you send the comp range?",
        channel: "linkedin",
        id: "message-linkedin-1",
      },
    ],
    name: "Sam Torres",
    reason: "Fintech domain match with a strong outbound track record.",
    role: "SDR",
    score: 74,
    state: "cplApproved",
    tenure: "2 yrs",
    tier: 2,
    timeline: [
      { state: "surfaced", timestamp: "Aug 20, 09:20" },
      { state: "cplApproved", timestamp: "Aug 21, 14:14" },
    ],
  },
  {
    company: "Rippling",
    contactVerified: true,
    email: "dana.cole@example.com",
    headline: "Early-stage SDR and pipeline builder",
    id: "dana-cole",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Dana Cole",
    reason: "Early-stage fit with clear ownership of outbound pipeline.",
    role: "SDR",
    score: 84,
    state: "clientApproved",
    tenure: "3 yrs",
    tier: 1,
    timeline: [
      { state: "surfaced", timestamp: "Aug 10, 10:00" },
      { state: "submitted", timestamp: "Aug 18, 09:45" },
      { state: "clientApproved", timestamp: "Aug 19, 16:21" },
    ],
  },
  {
    company: "Ramp",
    contactVerified: false,
    headline: "Outbound SDR with startup experience",
    id: "taylor-brooks",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Taylor Brooks",
    reason: "Recently surfaced and awaiting CPL review.",
    role: "SDR",
    score: 79,
    state: "surfaced",
    tenure: "1 yr",
    tier: 2,
    timeline: [{ state: "surfaced", timestamp: "Aug 25, 08:22" }],
  },
  {
    company: "Airwallex",
    contactVerified: true,
    email: "morgan.chen@example.com",
    headline: "Fintech outbound specialist",
    id: "morgan-chen",
    linkedinOnly: false,
    linkedinUrl: "https://www.linkedin.com/",
    messages: [],
    name: "Morgan Chen",
    reason: "Strong fintech fit and ready for publish-time enrichment.",
    role: "Sr BDR",
    score: 86,
    state: "published",
    tenure: "3 yrs",
    tier: 1,
    timeline: [
      { state: "surfaced", timestamp: "Aug 15, 12:10" },
      { state: "cplApproved", timestamp: "Aug 16, 09:31" },
      { state: "published", timestamp: "Aug 23, 08:00" },
    ],
  },
] as const satisfies readonly Candidate[];

const SELECTED_ROW_STATE = "selected";

const REPLY_LABEL_KEYS = {
  autoReply: "candidates.replyLabels.autoReply",
  interested: "candidates.replyLabels.interested",
  notInterested: "candidates.replyLabels.notInterested",
  other: "candidates.replyLabels.other",
} as const;

function statusVariant(state: CandidateState) {
  switch (state) {
    case "clientApproved":
    case "introduced":
    case "scheduled":
    case "interviewing":
    case "offer":
      return "success" as const;
    case "replied":
      return "warning" as const;
    case "published":
    case "inSequence":
    case "submitted":
      return "info" as const;
    case "clientPassed":
    case "cplRejected":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

function tierBadgeVariant(tier: number) {
  return tier === 1 ? ("info" as const) : ("secondary" as const);
}

function messageChannelVariant(channel: CandidateMessage["channel"]) {
  if (channel === "slack") return "info" as const;
  if (channel === "linkedin") return "warning" as const;
  return "secondary" as const;
}

export type CandidatesScreenProps = {
  defaultCandidateOpen?: boolean;
  /** The live post-introduction section, composed by the page. */
  stagesSection?: ReactNode;
};

export function CandidatesScreen({
  defaultCandidateOpen = false,
  stagesSection = null,
}: CandidatesScreenProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Role");
  const [filter, setFilter] = useState<CandidateFilter>("all");
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate>(
    CANDIDATES[0],
  );
  const [sheetOpen, setSheetOpen] = useState(defaultCandidateOpen);

  const filteredCandidates = useMemo(
    () =>
      filter === "all"
        ? CANDIDATES
        : CANDIDATES.filter((candidate) => candidate.state === filter),
    [filter],
  );

  function simpleStateLabel(state: CandidateState) {
    return t(STATE_LABEL_KEYS[state]);
  }

  function detailedStateLabel(candidate: Candidate) {
    if (candidate.state === "inSequence" && candidate.sequenceStep) {
      return t("candidates.states.inSequenceStep", {
        step: candidate.sequenceStep,
      });
    }

    if (candidate.state === "replied" && candidate.replyLabel) {
      return t(REPLY_LABEL_KEYS[candidate.replyLabel]);
    }

    return simpleStateLabel(candidate.state);
  }

  const moreFilterItems = [
    { id: "more", label: t("candidates.filters.more"), value: null },
    ...MORE_FILTERS.map((state) => ({
      id: state,
      label: simpleStateLabel(state),
      value: state,
    })),
  ];
  const stateItems = PIPELINE_STATES.map((state) => ({
    label: simpleStateLabel(state),
    value: state,
  }));
  const primaryFilterValues = PRIMARY_FILTERS.map(({ value }) => value);
  const activePrimaryFilter = primaryFilterValues.includes(
    filter as (typeof primaryFilterValues)[number],
  )
    ? [filter]
    : [];

  function openCandidate(candidate: Candidate) {
    setSelectedCandidate(candidate);
    setSheetOpen(true);
  }

  return (
    <section
      aria-labelledby="candidates-table-title"
      className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6"
    >
      {stagesSection}
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label={t("candidates.filters.label")}
          value={activePrimaryFilter}
          spacing={2}
          variant="outline"
          size="sm"
          className="flex-wrap"
          onValueChange={(values) => {
            const nextFilter = values.at(-1);

            if (nextFilter) {
              setFilter(nextFilter as CandidateFilter);
            }
          }}
        >
          {PRIMARY_FILTERS.map((candidateFilter) => (
            <ToggleGroupItem
              key={candidateFilter.value}
              value={candidateFilter.value}
            >
              {t(candidateFilter.labelKey, { count: candidateFilter.count })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <Select
          items={moreFilterItems}
          value={
            MORE_FILTERS.includes(filter as CandidateState) ? filter : null
          }
          onValueChange={(value) => {
            if (value) {
              setFilter(value as CandidateState);
            }
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={t("candidates.filters.moreLabel")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {moreFilterItems.map((option) => (
                <SelectItem key={option.id} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardHeader>
          <CardTitle id="candidates-table-title">
            {t("candidates.table.title")}
          </CardTitle>
          <CardDescription>
            {filter === "all"
              ? t("candidates.table.descriptionAll")
              : t("candidates.table.descriptionFiltered", {
                  state: simpleStateLabel(filter),
                })}
          </CardDescription>
          <CardAction>
            <Badge variant="secondary">
              {t("candidates.table.total", { count: 213 })}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <Table>
            <TableCaption className="sr-only">
              {t("candidates.table.caption")}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{t("candidates.table.columns.candidate")}</TableHead>
                <TableHead>
                  {t("candidates.table.columns.companyRole")}
                </TableHead>
                <TableHead>{t("candidates.table.columns.tier")}</TableHead>
                <TableHead>{t("candidates.table.columns.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCandidates.length > 0 ? (
                filteredCandidates.map((candidate) => (
                  <TableRow
                    key={candidate.id}
                    data-state={
                      sheetOpen && candidate.id === selectedCandidate.id
                        ? SELECTED_ROW_STATE
                        : undefined
                    }
                  >
                    <TableCell>
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0 font-medium"
                        aria-label={t("candidates.table.openCandidate", {
                          name: candidate.name,
                        })}
                        onClick={() => openCandidate(candidate)}
                      >
                        {candidate.name}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <span className="text-muted-foreground">
                        {t("candidates.table.companyRole", {
                          company: candidate.company,
                          role: candidate.role,
                        })}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={tierBadgeVariant(candidate.tier)}>
                        {t("candidates.tierScore", {
                          score: candidate.score,
                          tier: candidate.tier,
                        })}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={statusVariant(candidate.state)}>
                          {detailedStateLabel(candidate)}
                        </Badge>
                        {candidate.linkedinOnly ? (
                          <Badge variant="destructive">
                            {t("candidates.delivery.linkedinOnly")}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={4}>
                    <Empty className="border">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <UserRoundIcon aria-hidden="true" />
                        </EmptyMedia>
                        <EmptyTitle>
                          {t("candidates.table.emptyTitle")}
                        </EmptyTitle>
                        <EmptyDescription>
                          {t("candidates.table.emptyDescription")}
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setFilter("all")}
                        >
                          {t("candidates.table.clearFilter")}
                        </Button>
                      </EmptyContent>
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="justify-between gap-3">
          <span className="text-sm text-muted-foreground">
            {t("candidates.table.showing", {
              count: filteredCandidates.length,
            })}
          </span>
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            {t("candidates.table.rowHint")}
            <ArrowRightIcon aria-hidden="true" />
          </span>
        </CardFooter>
      </Card>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="right"
          closeLabel={t("candidates.drawer.close")}
          className="w-full gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="gap-2 pr-12">
            <SheetTitle>{selectedCandidate.name}</SheetTitle>
            <SheetDescription>
              {t("candidates.drawer.profileMeta", {
                company: selectedCandidate.company,
                role: selectedCandidate.role,
                tenure: selectedCandidate.tenure,
              })}
            </SheetDescription>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge variant="info">
                {t("candidates.tierScore", {
                  score: selectedCandidate.score,
                  tier: selectedCandidate.tier,
                })}
              </Badge>
              <Badge variant={statusVariant(selectedCandidate.state)}>
                {detailedStateLabel(selectedCandidate)}
              </Badge>
              {selectedCandidate.contactVerified ? (
                <Badge variant="success">
                  {t("candidates.contact.verifiedBadge")}
                </Badge>
              ) : null}
            </div>
          </SheetHeader>
          <Separator />

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-4 p-4">
              <section
                aria-labelledby="candidate-summary-title"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2
                    id="candidate-summary-title"
                    className="font-heading type-section-title font-semibold"
                  >
                    {t("candidates.drawer.summaryTitle")}
                  </h2>
                  <Button
                    render={
                      <a
                        href={selectedCandidate.linkedinUrl}
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                    nativeButton={false}
                    variant="link"
                    size="sm"
                  >
                    {t("candidates.drawer.linkedin")}
                    <ExternalLinkIcon
                      data-icon="inline-end"
                      aria-hidden="true"
                    />
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  {selectedCandidate.headline}
                </p>
                <Alert variant="info">
                  <UserRoundIcon aria-hidden="true" />
                  <AlertTitle>{t("candidates.drawer.reasonTitle")}</AlertTitle>
                  <AlertDescription>
                    {selectedCandidate.reason}
                  </AlertDescription>
                </Alert>
              </section>

              <Separator />

              <section
                aria-labelledby="candidate-contact-title"
                className="flex flex-col gap-2"
              >
                <h2
                  id="candidate-contact-title"
                  className="font-heading type-section-title font-semibold"
                >
                  {t("candidates.contact.title")}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <MailIcon aria-hidden="true" />
                  <span>
                    {selectedCandidate.email ??
                      t("candidates.contact.notEnriched")}
                  </span>
                  {selectedCandidate.contactVerified ? (
                    <Badge variant="success">
                      <CheckCircle2Icon
                        data-icon="inline-start"
                        aria-hidden="true"
                      />
                      {t("candidates.contact.verified")}
                    </Badge>
                  ) : (
                    <Badge variant="secondary">
                      {t("candidates.contact.pending")}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("candidates.contact.enrichedAtPublish")}
                </p>
              </section>

              <Separator />

              <section
                aria-labelledby="candidate-timeline-title"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center gap-2">
                  <CalendarClockIcon aria-hidden="true" />
                  <h2
                    id="candidate-timeline-title"
                    className="font-heading type-section-title font-semibold"
                  >
                    {t("candidates.timeline.title")}
                  </h2>
                </div>
                <ol className="flex flex-col gap-3">
                  {selectedCandidate.timeline.map((event) => (
                    <li
                      key={`${event.state}-${event.timestamp}`}
                      className="grid grid-cols-[auto_minmax(0,1fr)] gap-3"
                    >
                      <span className="mt-1 size-2 rounded-full bg-primary" />
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium">
                          {simpleStateLabel(event.state)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {event.timestamp}
                        </span>
                        {event.detail ? (
                          <span className="text-xs text-muted-foreground">
                            {event.detail}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              <Separator />

              <section
                aria-labelledby="candidate-messages-title"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center gap-2">
                  <MessageSquareIcon aria-hidden="true" />
                  <h2
                    id="candidate-messages-title"
                    className="font-heading type-section-title font-semibold"
                  >
                    {t("candidates.messages.title")}
                  </h2>
                </div>
                {selectedCandidate.messages.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {selectedCandidate.messages.map((message) => (
                      <li
                        key={message.id}
                        className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3"
                      >
                        <Badge variant={messageChannelVariant(message.channel)}>
                          {t(`candidates.messages.channels.${message.channel}`)}
                        </Badge>
                        <p className="text-sm">{message.body}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <MessageSquareIcon aria-hidden="true" />
                      </EmptyMedia>
                      <EmptyTitle>{t("candidates.messages.empty")}</EmptyTitle>
                      <EmptyDescription>
                        {t("candidates.messages.emptyDescription")}
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Badge variant="secondary">
                        {t("candidates.messages.emptyBadge")}
                      </Badge>
                    </EmptyContent>
                  </Empty>
                )}
                <Alert variant="info">
                  <MessageSquareIcon aria-hidden="true" />
                  <AlertTitle>{t("candidates.messages.syncTitle")}</AlertTitle>
                  <AlertDescription>
                    {t("candidates.messages.syncDescription")}
                  </AlertDescription>
                </Alert>
              </section>
            </div>
          </ScrollArea>

          <Separator />
          <SheetFooter className="flex-row flex-wrap">
            <Field orientation="horizontal" className="w-auto">
              <FieldLabel
                htmlFor="candidate-state-override"
                className="sr-only"
              >
                {t("candidates.actions.changeStateLabel")}
              </FieldLabel>
              <Select
                key={selectedCandidate.id}
                items={stateItems}
                defaultValue={selectedCandidate.state}
              >
                <SelectTrigger id="candidate-state-override" size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  side="top"
                  alignItemWithTrigger={false}
                  align="start"
                >
                  <SelectGroup>
                    {stateItems.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Dialog>
              <DialogTrigger render={<Button variant="outline" size="sm" />}>
                <ShieldOffIcon data-icon="inline-start" aria-hidden="true" />
                {t("candidates.actions.suppress")}
              </DialogTrigger>
              <DialogContent closeLabel={common("close")}>
                <DialogHeader>
                  <DialogTitle>
                    {t("candidates.suppression.title", {
                      candidate: selectedCandidate.name,
                    })}
                  </DialogTitle>
                  <DialogDescription>
                    {t("candidates.suppression.description", {
                      company: selectedCandidate.company,
                    })}
                  </DialogDescription>
                </DialogHeader>
                <Alert variant="warning">
                  <ShieldOffIcon aria-hidden="true" />
                  <AlertTitle>
                    {t("candidates.suppression.impactTitle")}
                  </AlertTitle>
                  <AlertDescription>
                    {t("candidates.suppression.impactDescription")}
                  </AlertDescription>
                </Alert>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline" />}>
                    {common("cancel")}
                  </DialogClose>
                  <Button type="button" variant="destructive">
                    {t("candidates.suppression.confirm")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!selectedCandidate.linkedinOnly}
            >
              <DownloadIcon data-icon="inline-start" aria-hidden="true" />
              {t("candidates.actions.exportHeyReach")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </section>
  );
}
