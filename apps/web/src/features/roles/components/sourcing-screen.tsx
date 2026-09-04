import {
  CheckIcon,
  ChevronRightIcon,
  PencilIcon,
  PlayIcon,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const SOURCING_RUNS = [
  {
    date: "Aug 22",
    expansionCandidates: 14,
    id: "run-3",
    number: 3,
    pulled: 300,
    suppressed: 93,
    tierOne: 18,
    tierThree: 148,
    tierTwo: 41,
  },
  {
    date: "Aug 15",
    expansionCandidates: 9,
    id: "run-2",
    number: 2,
    pulled: 300,
    suppressed: 82,
    tierOne: 24,
    tierThree: 138,
    tierTwo: 56,
  },
  {
    date: "Aug 8",
    expansionCandidates: 11,
    id: "run-1",
    number: 1,
    pulled: 200,
    suppressed: 47,
    tierOne: 21,
    tierThree: 88,
    tierTwo: 44,
  },
] as const;

const RANKED_CANDIDATES = [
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

const TIER_THREE_CANDIDATES = [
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

const SAMPLE_RUN = SOURCING_RUNS[0];
const PREVIEW_TITLE_ID = "sourcing-preview-title";
const PREVIEW_DESCRIPTION_ID = "sourcing-preview-description";
const PREVIEW_DISABLED_REASON_ID = "sourcing-preview-disabled-reason";
const PREVIEW_CONTROL_DESCRIPTION = `${PREVIEW_DESCRIPTION_ID} ${PREVIEW_DISABLED_REASON_ID}`;

function tierBadgeVariant(tier: number) {
  return tier === 1 ? ("info" as const) : ("secondary" as const);
}

export function SourcingScreen() {
  const t = useTranslations("Product.Role");
  const batchOptions = [100, 200, 300, 400, 500].map((count) => ({
    label: t("sourcing.runs.batchOption", { count }),
    value: String(count),
  }));
  const reviewBatchCount = SAMPLE_RUN.tierOne + SAMPLE_RUN.tierTwo;
  const totalResults =
    SAMPLE_RUN.tierOne + SAMPLE_RUN.tierTwo + SAMPLE_RUN.tierThree;

  return (
    <section
      aria-labelledby={PREVIEW_TITLE_ID}
      aria-describedby={`${PREVIEW_DESCRIPTION_ID} ${PREVIEW_DISABLED_REASON_ID}`}
      data-slot="sourcing-preview"
      className="flex min-w-0 flex-col gap-6"
    >
      <Alert role="note" variant="info">
        <SparklesIcon aria-hidden="true" />
        <AlertTitle className="flex flex-wrap items-center gap-2">
          <h2 id={PREVIEW_TITLE_ID}>{t("sourcing.preview.title")}</h2>
          <Badge variant="secondary">{t("sourcing.preview.badge")}</Badge>
        </AlertTitle>
        <AlertDescription id={PREVIEW_DESCRIPTION_ID}>
          {t("sourcing.preview.description")}
        </AlertDescription>
      </Alert>

      <p
        id={PREVIEW_DISABLED_REASON_ID}
        className="text-sm text-muted-foreground"
      >
        {t("sourcing.preview.disabledReason")}
      </p>

      <section
        aria-labelledby="sourcing-runs-title"
        className="flex min-w-0 flex-col gap-4"
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2
            id="sourcing-runs-title"
            className="font-heading type-section-title font-semibold"
          >
            {t("sourcing.runs.title")}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Field orientation="horizontal" className="w-auto" data-disabled>
              <FieldLabel htmlFor="sourcing-batch-size" className="sr-only">
                {t("sourcing.runs.batchLabel")}
              </FieldLabel>
              <Select items={batchOptions} defaultValue="300" disabled>
                <SelectTrigger
                  id="sourcing-batch-size"
                  disabled
                  aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false}>
                  <SelectGroup>
                    {batchOptions.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        disabled
                        aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Button
              type="button"
              disabled
              aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
            >
              <PlayIcon data-icon="inline-start" aria-hidden="true" />
              {t("sourcing.runs.run")}
            </Button>
          </div>
        </div>

        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <Card size="sm">
            <CardHeader>
              <CardTitle>{t("sourcing.runs.listTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ToggleGroup
                aria-label={t("sourcing.runs.listLabel")}
                aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
                value={[SAMPLE_RUN.id]}
                orientation="vertical"
                spacing={2}
                variant="outline"
                className="w-full items-stretch"
              >
                {SOURCING_RUNS.map((run) => (
                  <ToggleGroupItem
                    key={run.id}
                    value={run.id}
                    disabled
                    aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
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
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>
                {t("sourcing.results.title", {
                  date: SAMPLE_RUN.date,
                  number: SAMPLE_RUN.number,
                })}
              </CardTitle>
              <CardDescription>
                {t("sourcing.results.summary", {
                  pulled: SAMPLE_RUN.pulled,
                  suppressed: SAMPLE_RUN.suppressed,
                  tierOne: SAMPLE_RUN.tierOne,
                  tierThree: SAMPLE_RUN.tierThree,
                  tierTwo: SAMPLE_RUN.tierTwo,
                })}
              </CardDescription>
              <CardAction>
                <Button
                  type="button"
                  disabled
                  aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
                >
                  {t("sourcing.results.reviewBatch", {
                    count: reviewBatchCount,
                  })}
                  <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table scrollRegionLabel={t("sourcing.results.tableCaption")}>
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
                  {RANKED_CANDIDATES.map((candidate) => (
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
                        disabled
                        aria-controls="sourcing-tier-three-sample"
                        aria-expanded={false}
                        aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
                        className="w-full justify-start"
                      >
                        <ChevronRightIcon
                          data-icon="inline-start"
                          aria-hidden="true"
                        />
                        {t("sourcing.results.showTierThree", {
                          shown: TIER_THREE_CANDIDATES.length,
                          total: SAMPLE_RUN.tierThree,
                        })}
                      </Button>
                    </TableCell>
                  </TableRow>
                </TableBody>
                <TableBody id="sourcing-tier-three-sample" hidden>
                  {TIER_THREE_CANDIDATES.map((candidate) => (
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
                  shown: RANKED_CANDIDATES.length,
                  total: totalResults,
                })}
              </span>
            </CardFooter>
          </Card>
        </div>
      </section>

      <Alert role="note" variant="warning">
        <SparklesIcon aria-hidden="true" />
        <AlertTitle>{t("sourcing.preview.expansionTitle")}</AlertTitle>
        <AlertDescription>
          {t("sourcing.preview.expansionDescription", {
            count: SAMPLE_RUN.expansionCandidates,
          })}
        </AlertDescription>
        <AlertAction className="static col-span-full row-start-auto flex flex-wrap justify-end gap-2 pt-2">
          <Button
            type="button"
            size="sm"
            disabled
            aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
          >
            <CheckIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.actions.approve")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled
            aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
          >
            <PencilIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.actions.edit")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled
            aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
          >
            {t("sourcing.actions.dismiss")}
          </Button>
        </AlertAction>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>{t("sourcing.import.title")}</CardTitle>
          <CardDescription>{t("sourcing.import.description")}</CardDescription>
          <CardAction>
            <Badge variant="secondary">{t("sourcing.preview.badge")}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 lg:grid-cols-2">
            <Field data-disabled>
              <FieldLabel htmlFor="sourcing-csv-import">
                {t("sourcing.import.csvLabel")}
              </FieldLabel>
              <Input
                id="sourcing-csv-import"
                type="file"
                accept=".csv,text/csv"
                disabled
                aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
              />
              <FieldDescription>
                {t("sourcing.import.csvHelp")}
              </FieldDescription>
            </Field>
            <Field data-disabled>
              <FieldLabel htmlFor="sourcing-linkedin-import">
                {t("sourcing.import.linkedinLabel")}
              </FieldLabel>
              <Textarea
                id="sourcing-linkedin-import"
                placeholder={t("sourcing.import.linkedinPlaceholder")}
                disabled
                aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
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
          <Button
            type="button"
            disabled
            aria-describedby={PREVIEW_CONTROL_DESCRIPTION}
          >
            <UploadIcon data-icon="inline-start" aria-hidden="true" />
            {t("sourcing.import.action")}
          </Button>
        </CardFooter>
      </Card>
    </section>
  );
}
