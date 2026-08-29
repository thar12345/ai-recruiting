"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PencilIcon,
  PlayIcon,
  SendIcon,
  SparklesIcon,
  UploadIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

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
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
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
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const STRATEGY_FILTERS = [
  "sourcing.strategy.filters.title",
  "sourcing.strategy.filters.location",
  "sourcing.strategy.filters.industry",
  "sourcing.strategy.filters.tenure",
  "sourcing.strategy.filters.companySize",
] as const;

const STRATEGY_CRITERIA = [
  {
    id: "early-stage-growth",
    labelKey: "sourcing.strategy.criteria.earlyStageGrowth",
    weight: "high",
  },
  {
    id: "outbound-heavy",
    labelKey: "sourcing.strategy.criteria.outboundHeavy",
    weight: "high",
  },
  {
    id: "fintech-domain",
    labelKey: "sourcing.strategy.criteria.fintechDomain",
    weight: "medium",
  },
  {
    id: "promoted-in-seat",
    labelKey: "sourcing.strategy.criteria.promotedInSeat",
    weight: "medium",
  },
  {
    id: "current-ae",
    labelKey: "sourcing.strategy.criteria.currentAe",
    weight: "penalty",
  },
] as const;

const SOURCING_RUNS = [
  {
    brainVersion: 2,
    date: "Aug 22",
    expansionCandidates: 14,
    id: "run-3",
    number: 3,
    pulled: 300,
    rejections: 4,
    suppressed: 93,
    tierOne: 18,
    tierThree: 148,
    tierTwo: 41,
  },
  {
    brainVersion: 2,
    date: "Aug 15",
    expansionCandidates: 9,
    id: "run-2",
    number: 2,
    pulled: 300,
    rejections: 6,
    suppressed: 82,
    tierOne: 24,
    tierThree: 138,
    tierTwo: 56,
  },
  {
    brainVersion: 1,
    date: "Aug 8",
    expansionCandidates: 11,
    id: "run-1",
    number: 1,
    pulled: 200,
    rejections: 3,
    suppressed: 47,
    tierOne: 21,
    tierThree: 88,
    tierTwo: 44,
  },
] as const;

type SourcingRunId = (typeof SOURCING_RUNS)[number]["id"];

const RUN_THREE_CANDIDATES = [
  {
    company: "Mercury",
    name: "Alex Rivera",
    reason:
      "2.5-year outbound SDR at a Series B fintech, promoted within the seat.",
    role: "Sr SDR",
    score: 92,
    tier: 1,
  },
  {
    company: "Column",
    name: "Priya Shah",
    reason: "Built outbound at seed stage; fintech-adjacent.",
    role: "SDR II",
    score: 88,
    tier: 1,
  },
  {
    company: "Brex",
    name: "Jordan Reyes",
    reason: "Outbound SDR at a fintech unicorn; 130% of quota.",
    role: "SDR II",
    score: 90,
    tier: 1,
  },
  {
    company: "Gusto",
    name: "Marcus Lee",
    reason: "Strong outbound, but inbound-heavy in the last role.",
    role: "BDR",
    score: 76,
    tier: 2,
  },
  {
    company: "Rippling",
    name: "Dana Cole",
    reason: "Early-stage fit, no fintech exposure.",
    role: "SDR",
    score: 71,
    tier: 2,
  },
] as const;

const RUN_THREE_TIER_THREE_SAMPLE = [
  {
    company: "Vanta",
    name: "Taylor Brooks",
    reason: "Relevant SaaS experience, but limited outbound ownership.",
    role: "SDR",
    score: 64,
    tier: 3,
  },
  {
    company: "Deel",
    name: "Morgan Chen",
    reason: "Strong activity volume, but no early-stage company experience.",
    role: "BDR",
    score: 61,
    tier: 3,
  },
  {
    company: "Ramp",
    name: "Casey Patel",
    reason: "Fintech domain fit; current tenure is below the preferred range.",
    role: "SDR",
    score: 58,
    tier: 3,
  },
] as const;

const RUN_RESULT_CANDIDATES = {
  "run-3": {
    ranked: RUN_THREE_CANDIDATES,
    tierThree: RUN_THREE_TIER_THREE_SAMPLE,
  },
  "run-2": {
    ranked: [
      {
        company: "Plaid",
        name: "Mia Thompson",
        reason: "Fintech SDR with consistent enterprise pipeline generation.",
        role: "Senior SDR",
        score: 94,
        tier: 1,
      },
      {
        company: "Airwallex",
        name: "Evan Park",
        reason: "Built repeatable outbound sequences across two new markets.",
        role: "BDR",
        score: 86,
        tier: 1,
      },
      {
        company: "Navan",
        name: "Noor Hassan",
        reason: "Strong outbound ownership with later-stage experience.",
        role: "Enterprise SDR",
        score: 79,
        tier: 2,
      },
      {
        company: "Carta",
        name: "Avery Kim",
        reason: "Fintech-adjacent domain fit; limited seed-stage exposure.",
        role: "SDR",
        score: 74,
        tier: 2,
      },
    ],
    tierThree: [
      {
        company: "Webflow",
        name: "Quinn Davis",
        reason: "Strong SaaS fundamentals, but mostly inbound pipeline.",
        role: "SDR",
        score: 63,
        tier: 3,
      },
      {
        company: "Notion",
        name: "Cameron Ross",
        reason: "Excellent product fluency with short outbound tenure.",
        role: "BDR",
        score: 60,
        tier: 3,
      },
    ],
  },
  "run-1": {
    ranked: [
      {
        company: "Ramp",
        name: "Sam Torres",
        reason: "Top-quartile outbound performance in a fintech environment.",
        role: "SDR",
        score: 91,
        tier: 1,
      },
      {
        company: "Deel",
        name: "Jamie Wu",
        reason: "Early international expansion and strong prospecting volume.",
        role: "BDR",
        score: 84,
        tier: 1,
      },
      {
        company: "Vanta",
        name: "Riley Grant",
        reason: "Relevant startup background with mixed outbound ownership.",
        role: "SDR",
        score: 73,
        tier: 2,
      },
    ],
    tierThree: [
      {
        company: "Linear",
        name: "Parker Lee",
        reason: "Strong startup profile, but tenure is below the target range.",
        role: "BDR",
        score: 62,
        tier: 3,
      },
      {
        company: "Intercom",
        name: "Reese Morgan",
        reason: "Relevant SaaS experience without fintech exposure.",
        role: "SDR",
        score: 59,
        tier: 3,
      },
    ],
  },
} as const satisfies Record<
  SourcingRunId,
  {
    ranked: ReadonlyArray<{
      company: string;
      name: string;
      reason: string;
      role: string;
      score: number;
      tier: number;
    }>;
    tierThree: ReadonlyArray<{
      company: string;
      name: string;
      reason: string;
      role: string;
      score: number;
      tier: number;
    }>;
  }
>;

function isSourcingRunId(value: string): value is SourcingRunId {
  return value in RUN_RESULT_CANDIDATES;
}

function criterionBadgeVariant(
  weight: (typeof STRATEGY_CRITERIA)[number]["weight"],
) {
  switch (weight) {
    case "high":
      return "info" as const;
    case "penalty":
      return "destructive" as const;
    case "medium":
      return "secondary" as const;
  }
}

function tierBadgeVariant(tier: number) {
  return tier === 1 ? ("info" as const) : ("secondary" as const);
}

export function SourcingScreen() {
  const t = useTranslations("Product.Role");
  const pathname = usePathname();
  const [selectedRunId, setSelectedRunId] = useState<SourcingRunId>("run-3");
  const [isTierThreeExpanded, setIsTierThreeExpanded] = useState(false);
  const sourcingSegmentIndex = pathname.lastIndexOf("/sourcing");
  const roleRoot =
    sourcingSegmentIndex >= 0
      ? pathname.slice(0, sourcingSegmentIndex)
      : pathname;
  const selectedRun =
    SOURCING_RUNS.find((run) => run.id === selectedRunId) ?? SOURCING_RUNS[0];
  const selectedRunCandidates = RUN_RESULT_CANDIDATES[selectedRunId];
  const reviewHref = `${roleRoot}/review?run=${selectedRun.number}` as Route;
  const totalResults =
    selectedRun.tierOne + selectedRun.tierTwo + selectedRun.tierThree;
  const reviewBatchCount = selectedRun.tierOne + selectedRun.tierTwo;
  const visibleCandidateCount =
    selectedRunCandidates.ranked.length +
    (isTierThreeExpanded ? selectedRunCandidates.tierThree.length : 0);
  const batchOptions = [100, 200, 300, 400, 500].map((count) => ({
    label: t("sourcing.runs.batchOption", { count }),
    value: String(count),
  }));

  function weightLabel(weight: (typeof STRATEGY_CRITERIA)[number]["weight"]) {
    switch (weight) {
      case "high":
        return t("sourcing.strategy.weights.high");
      case "medium":
        return t("sourcing.strategy.weights.medium");
      case "penalty":
        return t("sourcing.strategy.weights.heavyPenalty");
    }
  }

  function selectRun(runIds: string[]) {
    const nextRunId = runIds[0];

    if (!nextRunId || !isSourcingRunId(nextRunId)) {
      return;
    }

    setSelectedRunId(nextRunId);
    setIsTierThreeExpanded(false);
  }

  return (
    <section
      aria-labelledby="sourcing-strategy-title"
      className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 md:p-6"
    >
      <Card>
        <CardHeader>
          <CardTitle id="sourcing-strategy-title">
            {t("sourcing.strategy.title")}
          </CardTitle>
          <CardDescription>
            {t("sourcing.strategy.description", {
              brainVersion: 2,
              reviewer: "Hayk",
              strategyVersion: 3,
            })}
          </CardDescription>
          <CardAction>
            <Button type="button" variant="outline">
              <SparklesIcon data-icon="inline-start" aria-hidden="true" />
              {t("sourcing.strategy.generate")}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="flex flex-col gap-5 rounded-lg bg-muted/40 p-4">
              <section
                aria-labelledby="sourcing-filters-title"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2
                    id="sourcing-filters-title"
                    className="font-heading type-card-title font-semibold"
                  >
                    {t("sourcing.strategy.filtersTitle")}
                  </h2>
                  <Button type="button" variant="ghost" size="sm">
                    <PencilIcon data-icon="inline-start" aria-hidden="true" />
                    {t("sourcing.actions.edit")}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {STRATEGY_FILTERS.map((filterKey) => (
                    <Badge key={filterKey} variant="outline">
                      {t(filterKey)}
                    </Badge>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("sourcing.strategy.filtersHelp")}
                </p>
              </section>

              <Separator />

              <section
                aria-labelledby="sourcing-criteria-title"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2
                    id="sourcing-criteria-title"
                    className="font-heading type-card-title font-semibold"
                  >
                    {t("sourcing.strategy.criteriaTitle")}
                  </h2>
                  <Button type="button" variant="ghost" size="sm">
                    <PencilIcon data-icon="inline-start" aria-hidden="true" />
                    {t("sourcing.actions.edit")}
                  </Button>
                </div>
                <div className="flex flex-col gap-2">
                  {STRATEGY_CRITERIA.map((criterion, index) => (
                    <div key={criterion.id} className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-4">
                        <span>{t(criterion.labelKey)}</span>
                        <Badge
                          variant={criterionBadgeVariant(criterion.weight)}
                        >
                          {weightLabel(criterion.weight)}
                        </Badge>
                      </div>
                      {index < STRATEGY_CRITERIA.length - 1 ? (
                        <Separator />
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <section
              aria-labelledby="sourcing-agent-title"
              className="flex min-h-96 flex-col gap-4 rounded-lg bg-muted/40 p-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-2">
                  <BotIcon aria-hidden="true" />
                  <h2
                    id="sourcing-agent-title"
                    className="font-heading type-card-title font-semibold"
                  >
                    {t("sourcing.agent.title")}
                  </h2>
                </div>
                <p className="max-w-52 text-right text-xs text-muted-foreground">
                  {t("sourcing.agent.confirmationHint")}
                </p>
              </div>

              <div className="flex flex-1 flex-col justify-end gap-3">
                <p className="ml-auto max-w-[80%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground">
                  {t("sourcing.agent.messages.request")}
                </p>
                <p className="max-w-[85%] rounded-xl bg-background px-3 py-2 text-sm ring-1 ring-border">
                  {t("sourcing.agent.messages.proposal")}
                </p>
                <p className="ml-auto max-w-[80%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground">
                  {t("sourcing.agent.messages.confirm")}
                </p>
                <p className="max-w-[85%] rounded-xl bg-background px-3 py-2 text-sm ring-1 ring-border">
                  {t("sourcing.agent.messages.applied")}
                </p>
              </div>

              <InputGroup>
                <InputGroupInput
                  aria-label={t("sourcing.agent.messageLabel")}
                  placeholder={t("sourcing.agent.messagePlaceholder")}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton variant="default">
                    <SendIcon data-icon="inline-start" aria-hidden="true" />
                    {t("sourcing.agent.send")}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </section>
          </div>
        </CardContent>
        <CardFooter className="justify-between gap-3">
          <div className="flex items-center gap-2">
            <Badge variant="success">
              <CheckIcon data-icon="inline-start" aria-hidden="true" />
              {t("sourcing.strategy.reviewed")}
            </Badge>
            <span className="text-sm text-muted-foreground">
              {t("sourcing.strategy.version", { version: 3 })}
            </span>
          </div>
          <span className="text-sm text-muted-foreground">
            {t("sourcing.strategy.feedbackSaved")}
          </span>
        </CardFooter>
      </Card>

      <section
        aria-labelledby="sourcing-runs-title"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2
            id="sourcing-runs-title"
            className="font-heading type-section-title font-semibold"
          >
            {t("sourcing.runs.title")}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Field orientation="horizontal" className="w-auto">
              <FieldLabel htmlFor="sourcing-batch-size" className="sr-only">
                {t("sourcing.runs.batchLabel")}
              </FieldLabel>
              <Select items={batchOptions} defaultValue="300">
                <SelectTrigger id="sourcing-batch-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false}>
                  <SelectGroup>
                    {batchOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Button type="button">
              <PlayIcon data-icon="inline-start" aria-hidden="true" />
              {t("sourcing.runs.run")}
            </Button>
          </div>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <Card size="sm">
            <CardHeader>
              <CardTitle>{t("sourcing.runs.listTitle")}</CardTitle>
              <CardDescription>
                {t("sourcing.runs.listDescription")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ToggleGroup
                aria-label={t("sourcing.runs.listLabel")}
                value={[selectedRunId]}
                onValueChange={selectRun}
                orientation="vertical"
                spacing={2}
                variant="outline"
                className="w-full items-stretch"
              >
                {SOURCING_RUNS.map((run) => (
                  <ToggleGroupItem
                    key={run.id}
                    value={run.id}
                    className="h-auto w-full justify-start px-3 py-3 text-left"
                  >
                    <span className="flex w-full flex-col gap-1">
                      <span className="flex items-center justify-between gap-3">
                        <span>
                          {t("sourcing.runs.runName", { number: run.number })}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {run.date}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t("sourcing.runs.runSummary", {
                          pulled: run.pulled,
                          tierOne: run.tierOne,
                          tierTwo: run.tierTwo,
                        })}
                      </span>
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardContent>
            <CardFooter>
              <span className="text-xs text-muted-foreground">
                {t("sourcing.runs.brainVersion", {
                  version: selectedRun.brainVersion,
                })}
              </span>
            </CardFooter>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {t("sourcing.results.title", {
                  date: selectedRun.date,
                  number: selectedRun.number,
                })}
              </CardTitle>
              <CardDescription>
                {t("sourcing.results.summary", {
                  pulled: selectedRun.pulled,
                  suppressed: selectedRun.suppressed,
                  tierOne: selectedRun.tierOne,
                  tierThree: selectedRun.tierThree,
                  tierTwo: selectedRun.tierTwo,
                })}
              </CardDescription>
              <CardAction>
                <Button
                  render={<Link href={reviewHref} />}
                  nativeButton={false}
                >
                  {t("sourcing.results.reviewBatch", {
                    count: reviewBatchCount,
                  })}
                  <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Alert variant="warning">
                <SparklesIcon aria-hidden="true" />
                <AlertTitle>{t("sourcing.results.adjustmentTitle")}</AlertTitle>
                <AlertDescription>
                  {t("sourcing.results.adjustmentDescription", {
                    rejections: selectedRun.rejections,
                  })}
                </AlertDescription>
              </Alert>

              <Table>
                <TableCaption className="sr-only">
                  {t("sourcing.results.tableCaption")}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      {t("sourcing.results.columns.candidate")}
                    </TableHead>
                    <TableHead>
                      {t("sourcing.results.columns.currentRole")}
                    </TableHead>
                    <TableHead>{t("sourcing.results.columns.tier")}</TableHead>
                    <TableHead>{t("sourcing.results.columns.score")}</TableHead>
                    <TableHead>{t("sourcing.results.columns.why")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectedRunCandidates.ranked.map((candidate) => (
                    <TableRow key={candidate.name}>
                      <TableCell className="font-medium">
                        {candidate.name}
                      </TableCell>
                      <TableCell>
                        <span className="text-muted-foreground">
                          {t("sourcing.results.currentRole", {
                            company: candidate.company,
                            role: candidate.role,
                          })}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={tierBadgeVariant(candidate.tier)}>
                          {t("sourcing.results.tier", {
                            tier: candidate.tier,
                          })}
                        </Badge>
                      </TableCell>
                      <TableCell>{candidate.score}</TableCell>
                      <TableCell className="max-w-72 whitespace-normal text-muted-foreground">
                        {candidate.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={5}>
                      <Button
                        type="button"
                        variant="ghost"
                        className="w-full justify-start"
                        aria-controls="sourcing-tier-three-sample"
                        aria-expanded={isTierThreeExpanded}
                        onClick={() =>
                          setIsTierThreeExpanded((isExpanded) => !isExpanded)
                        }
                      >
                        {isTierThreeExpanded ? (
                          <ChevronDownIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRightIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        )}
                        {isTierThreeExpanded
                          ? t("sourcing.results.hideTierThree")
                          : t("sourcing.results.showTierThree", {
                              shown: selectedRunCandidates.tierThree.length,
                              total: selectedRun.tierThree,
                            })}
                      </Button>
                    </TableCell>
                  </TableRow>
                </TableBody>
                <TableBody
                  id="sourcing-tier-three-sample"
                  hidden={!isTierThreeExpanded}
                >
                  {selectedRunCandidates.tierThree.map((candidate) => (
                    <TableRow key={candidate.name}>
                      <TableCell className="font-medium">
                        {candidate.name}
                      </TableCell>
                      <TableCell>
                        <span className="text-muted-foreground">
                          {t("sourcing.results.currentRole", {
                            company: candidate.company,
                            role: candidate.role,
                          })}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={tierBadgeVariant(candidate.tier)}>
                          {t("sourcing.results.tier", {
                            tier: candidate.tier,
                          })}
                        </Badge>
                      </TableCell>
                      <TableCell>{candidate.score}</TableCell>
                      <TableCell className="max-w-72 whitespace-normal text-muted-foreground">
                        {candidate.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
            <CardFooter>
              <span className="text-sm text-muted-foreground">
                {t("sourcing.results.visibleSummary", {
                  shown: visibleCandidateCount,
                  total: totalResults,
                })}
              </span>
            </CardFooter>
          </Card>
        </div>
      </section>

      <Alert variant="warning">
        <SparklesIcon aria-hidden="true" />
        <AlertTitle>{t("sourcing.expand.title")}</AlertTitle>
        <AlertDescription>
          {t("sourcing.expand.description", {
            count: selectedRun.expansionCandidates,
          })}
        </AlertDescription>
        <AlertAction className="static col-span-full row-start-auto flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" size="sm">
            <CheckIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.actions.approve")}
          </Button>
          <Button type="button" size="sm" variant="outline">
            <PencilIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.actions.edit")}
          </Button>
          <Button type="button" size="sm" variant="ghost">
            {t("sourcing.actions.dismiss")}
          </Button>
        </AlertAction>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>{t("sourcing.import.title")}</CardTitle>
          <CardDescription>{t("sourcing.import.description")}</CardDescription>
          <CardAction>
            <Badge variant="secondary">
              {t("sourcing.import.scoringBadge")}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 lg:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sourcing-csv-import">
                {t("sourcing.import.csvLabel")}
              </FieldLabel>
              <Input
                id="sourcing-csv-import"
                type="file"
                accept=".csv,text/csv"
              />
              <FieldDescription>
                {t("sourcing.import.csvHelp")}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="sourcing-linkedin-import">
                {t("sourcing.import.linkedinLabel")}
              </FieldLabel>
              <Textarea
                id="sourcing-linkedin-import"
                placeholder={t("sourcing.import.linkedinPlaceholder")}
              />
              <FieldDescription>
                {t("sourcing.import.linkedinHelp")}
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-between gap-3">
          <span className="text-sm text-muted-foreground">
            {t("sourcing.import.queueHint")}
          </span>
          <Button type="button">
            <UploadIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.import.action")}
          </Button>
        </CardFooter>
      </Card>
    </section>
  );
}
