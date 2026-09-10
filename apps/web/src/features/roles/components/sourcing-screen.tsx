import {
  CheckIcon,
  ChevronRightIcon,
  PencilIcon,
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
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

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

const SAMPLE_RUN = Object.freeze({
  expansionCandidates: 14,
  pulled: 300,
  suppressed: 93,
  tierOne: 18,
  tierThree: 148,
  tierTwo: 41,
});
const PREVIEW_TITLE_ID = "sourcing-preview-title";
const PREVIEW_DESCRIPTION_ID = "sourcing-preview-description";
const PREVIEW_DISABLED_REASON_ID = "sourcing-preview-disabled-reason";
const PREVIEW_CONTROL_DESCRIPTION = `${PREVIEW_DESCRIPTION_ID} ${PREVIEW_DISABLED_REASON_ID}`;

function tierBadgeVariant(tier: number) {
  return tier === 1 ? ("info" as const) : ("secondary" as const);
}

/** Clearly labelled future result/review/import states; live Run intent is separate. */
export function SourcingScreen() {
  const t = useTranslations("Product.Role");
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

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t("sourcing.results.previewTitle")}</CardTitle>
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
              {t("sourcing.results.reviewBatch", { count: reviewBatchCount })}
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
                <TableHead>{t("sourcing.results.columns.candidate")}</TableHead>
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
                      {t("sourcing.results.tier", { tier: candidate.tier })}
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
                  <TableCell>{candidate.role}</TableCell>
                  <TableCell>{candidate.tier}</TableCell>
                  <TableCell>{candidate.score}</TableCell>
                  <TableCell>{candidate.reason}</TableCell>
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
