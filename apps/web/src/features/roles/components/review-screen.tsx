"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ExternalLinkIcon,
  ListFilterIcon,
  SkipForwardIcon,
  SparklesIcon,
  Table2Icon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const REVIEW_CANDIDATES = [
  {
    company: "Mercury",
    headline: "Outbound SDR who loves the 0→1 grind",
    initials: "AR",
    linkedinUrl: "https://www.linkedin.com/",
    name: "Alex Rivera",
    reason:
      "2.5-year outbound SDR at a Series B fintech, promoted within the seat.",
    role: "Sr SDR",
    score: 92,
    tenure: "2.5 yrs",
    tier: 1,
  },
  {
    company: "Column",
    headline: "Seed-stage builder with fintech-adjacent experience",
    initials: "PS",
    linkedinUrl: "https://www.linkedin.com/",
    name: "Priya Shah",
    reason:
      "Built an outbound motion at seed stage and consistently sourced net-new pipeline.",
    role: "SDR II",
    score: 88,
    tenure: "2 yrs",
    tier: 1,
  },
  {
    company: "Brex",
    headline: "High-performing outbound SDR in fintech",
    initials: "JR",
    linkedinUrl: "https://www.linkedin.com/",
    name: "Jordan Reyes",
    reason: "Outbound SDR at a fintech scale-up with 130% quota attainment.",
    role: "SDR II",
    score: 90,
    tenure: "3 yrs",
    tier: 1,
  },
] as const;

const INITIAL_PRESENTATION_INDEX = 11;
const REVIEW_BATCH_TOTAL = 87;

const MATCHED_CRITERIA = [
  "review.card.criteria.earlyStageGrowth",
  "review.card.criteria.outboundHeavy",
  "review.card.criteria.fintechDomain",
  "review.card.criteria.promotedInSeat",
] as const;

const MISSED_CRITERIA = ["review.card.criteria.tenureOutsideMidpoint"] as const;

const REJECTION_REASONS = [
  { id: "already-ae", labelKey: "review.rejection.reasons.alreadyAe" },
  { id: "too-senior", labelKey: "review.rejection.reasons.tooSenior" },
  { id: "too-junior", labelKey: "review.rejection.reasons.tooJunior" },
  {
    id: "wrong-industry",
    labelKey: "review.rejection.reasons.wrongIndustry",
  },
  {
    id: "tenure-too-long",
    labelKey: "review.rejection.reasons.tenureTooLong",
  },
  {
    id: "exact-role",
    labelKey: "review.rejection.reasons.exactRole",
  },
  {
    id: "agency-only",
    labelKey: "review.rejection.reasons.agencyOnly",
  },
] as const;

const BULK_REVIEW_CANDIDATES = [
  {
    company: "Mercury",
    name: "Alex Rivera",
    reason: "Series B fintech, promoted in-seat.",
    score: 92,
    tier: 1,
  },
  {
    company: "Brex",
    name: "Jordan Reyes",
    reason: "Outbound SDR, 130% quota attainment.",
    score: 90,
    tier: 1,
  },
  {
    company: "Rippling",
    name: "Dana Cole",
    reason: "Early-stage experience, limited fintech exposure.",
    score: 71,
    tier: 2,
  },
] as const;

function tierBadgeVariant(tier: number) {
  return tier === 1 ? ("info" as const) : ("secondary" as const);
}

export function ReviewScreen({
  companyName,
  roleTitle,
}: {
  companyName: string;
  roleTitle: string;
}) {
  const t = useTranslations("Product.Role");
  const pathname = usePathname();
  const [view, setView] = useState<"focus" | "table">("focus");
  const [presentationIndex, setPresentationIndex] = useState(
    INITIAL_PRESENTATION_INDEX,
  );
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectionReasons, setRejectionReasons] = useState<string[]>([]);
  const [rejectionDetail, setRejectionDetail] = useState("");
  const reviewSegmentIndex = pathname.lastIndexOf("/review");
  const roleRoot =
    reviewSegmentIndex >= 0 ? pathname.slice(0, reviewSegmentIndex) : pathname;
  const sourcingHref = `${roleRoot}/sourcing` as Route;
  const candidateOffset = presentationIndex - INITIAL_PRESENTATION_INDEX;
  const fixtureIndex =
    ((candidateOffset % REVIEW_CANDIDATES.length) + REVIEW_CANDIDATES.length) %
    REVIEW_CANDIDATES.length;
  const candidate = REVIEW_CANDIDATES[fixtureIndex] ?? REVIEW_CANDIDATES[0];
  const rejectionIsValid =
    rejectionReasons.length > 0 || rejectionDetail.trim().length > 0;

  function advanceCandidate() {
    setPresentationIndex((currentIndex) =>
      currentIndex + 1 >= REVIEW_BATCH_TOTAL ? 0 : currentIndex + 1,
    );
    setIsRejecting(false);
    setRejectionReasons([]);
    setRejectionDetail("");
  }

  return (
    <section
      aria-labelledby="review-screen-title"
      className="flex min-h-full flex-col bg-muted/40"
    >
      <header className="flex flex-col gap-3 bg-background px-4 py-3 lg:flex-row lg:items-center">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            render={<Link href={sourcingHref} />}
            nativeButton={false}
            variant="ghost"
            size="sm"
          >
            <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
            {t("review.topbar.exit", { run: 3 })}
          </Button>
          <span className="truncate text-sm text-muted-foreground">
            {t("review.topbar.breadcrumb", {
              company: companyName,
              role: roleTitle,
            })}
          </span>
        </div>
        <div className="flex flex-1 flex-wrap items-center justify-between gap-3 lg:justify-end">
          <h1
            id="review-screen-title"
            aria-live="polite"
            className="font-heading type-card-title font-semibold"
          >
            {t("review.topbar.progress", {
              current: presentationIndex + 1,
              total: REVIEW_BATCH_TOTAL,
            })}
          </h1>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={view === "table"}
            onClick={() => setView(view === "focus" ? "table" : "focus")}
          >
            {view === "focus" ? (
              <Table2Icon data-icon="inline-start" aria-hidden="true" />
            ) : (
              <ListFilterIcon data-icon="inline-start" aria-hidden="true" />
            )}
            {view === "focus"
              ? t("review.topbar.tableView")
              : t("review.topbar.focusView")}
          </Button>
        </div>
      </header>
      <Separator />

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4 sm:p-6">
        {view === "focus" ? (
          <>
            <Card key={candidate.name} className="shadow-sm">
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  <Avatar size="lg">
                    <AvatarFallback>{candidate.initials}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <CardTitle>{candidate.name}</CardTitle>
                    <CardDescription>{candidate.headline}</CardDescription>
                  </div>
                </div>
                <CardAction>
                  <Badge variant="info">
                    {t("review.card.tierScore", {
                      score: candidate.score,
                      tier: candidate.tier,
                    })}
                  </Badge>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm">
                    {t("review.card.currentRole", {
                      company: candidate.company,
                      role: candidate.role,
                      tenure: candidate.tenure,
                    })}
                  </p>
                  <Button
                    render={
                      <a
                        href={candidate.linkedinUrl}
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                    nativeButton={false}
                    variant="link"
                    size="sm"
                  >
                    {t("review.card.linkedin")}
                    <ExternalLinkIcon
                      data-icon="inline-end"
                      aria-hidden="true"
                    />
                  </Button>
                </div>

                <Alert variant="info">
                  <SparklesIcon aria-hidden="true" />
                  <AlertTitle>{t("review.card.whyTitle")}</AlertTitle>
                  <AlertDescription>{candidate.reason}</AlertDescription>
                </Alert>

                <div className="grid gap-5 sm:grid-cols-2">
                  <section
                    aria-labelledby="review-matched-title"
                    className="flex flex-col gap-2"
                  >
                    <h2
                      id="review-matched-title"
                      className="font-heading type-card-title font-semibold text-success"
                    >
                      {t("review.card.matchedTitle")}
                    </h2>
                    <ul className="flex flex-col gap-2">
                      {MATCHED_CRITERIA.map((criterionKey) => (
                        <li
                          key={criterionKey}
                          className="flex items-start gap-2"
                        >
                          <CheckIcon
                            className="mt-0.5 text-success"
                            aria-hidden="true"
                          />
                          <span>{t(criterionKey)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section
                    aria-labelledby="review-missed-title"
                    className="flex flex-col gap-2"
                  >
                    <h2
                      id="review-missed-title"
                      className="font-heading type-card-title font-semibold text-destructive"
                    >
                      {t("review.card.missedTitle")}
                    </h2>
                    <ul className="flex flex-col gap-2">
                      {MISSED_CRITERIA.map((criterionKey) => (
                        <li
                          key={criterionKey}
                          className="flex items-start gap-2"
                        >
                          <XIcon
                            className="mt-0.5 text-destructive"
                            aria-hidden="true"
                          />
                          <span>{t(criterionKey)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>
              </CardContent>
              <CardFooter className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Button
                  type="button"
                  variant="destructive"
                  size="lg"
                  aria-controls="review-rejection-panel"
                  aria-expanded={isRejecting}
                  onClick={() => setIsRejecting(true)}
                >
                  <XIcon data-icon="inline-start" aria-hidden="true" />
                  {t("review.actions.reject")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={advanceCandidate}
                >
                  <SkipForwardIcon
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  {t("review.actions.skip")}
                </Button>
                <Button type="button" size="lg" onClick={advanceCandidate}>
                  <CheckIcon data-icon="inline-start" aria-hidden="true" />
                  {t("review.actions.approve")}
                </Button>
              </CardFooter>
            </Card>

            {isRejecting ? (
              <Card id="review-rejection-panel">
                <CardHeader>
                  <CardTitle>{t("review.rejection.title")}</CardTitle>
                  <CardDescription id="review-rejection-description">
                    {t("review.rejection.description")}
                  </CardDescription>
                  <CardAction>
                    <Badge variant="destructive">
                      {t("review.rejection.required")}
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  <FieldSet>
                    <FieldLegend className="sr-only">
                      {t("review.rejection.reasonLegend")}
                    </FieldLegend>
                    <ToggleGroup
                      aria-label={t("review.rejection.reasonLegend")}
                      aria-describedby="review-rejection-description"
                      value={rejectionReasons}
                      onValueChange={setRejectionReasons}
                      multiple
                      spacing={2}
                      variant="outline"
                      size="sm"
                      className="flex-wrap"
                    >
                      {REJECTION_REASONS.map((reason) => (
                        <ToggleGroupItem key={reason.id} value={reason.id}>
                          {t(reason.labelKey)}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </FieldSet>
                  <FieldGroup>
                    <Field>
                      <FieldLabel
                        htmlFor="review-rejection-detail"
                        className="sr-only"
                      >
                        {t("review.rejection.detailLabel")}
                      </FieldLabel>
                      <Input
                        id="review-rejection-detail"
                        placeholder={t("review.rejection.detailPlaceholder")}
                        value={rejectionDetail}
                        onChange={(event) =>
                          setRejectionDetail(event.currentTarget.value)
                        }
                      />
                    </Field>
                  </FieldGroup>
                </CardContent>
                <CardFooter className="justify-between gap-3">
                  <span className="text-sm text-muted-foreground">
                    {t("review.rejection.feedbackHint")}
                  </span>
                  <Button
                    type="button"
                    disabled={!rejectionIsValid}
                    aria-describedby="review-rejection-description"
                    onClick={advanceCandidate}
                  >
                    {t("review.rejection.saveNext")}
                    <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
                  </Button>
                </CardFooter>
              </Card>
            ) : null}
          </>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>{t("review.table.title")}</CardTitle>
              <CardDescription>{t("review.table.description")}</CardDescription>
              <CardAction>
                <Badge variant="secondary">
                  {t("review.table.remaining", {
                    count: REVIEW_BATCH_TOTAL - presentationIndex,
                  })}
                </Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table>
                <TableCaption className="sr-only">
                  {t("review.table.caption")}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("review.table.columns.candidate")}</TableHead>
                    <TableHead>{t("review.table.columns.company")}</TableHead>
                    <TableHead>{t("review.table.columns.tier")}</TableHead>
                    <TableHead>{t("review.table.columns.score")}</TableHead>
                    <TableHead>{t("review.table.columns.why")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {BULK_REVIEW_CANDIDATES.map((candidate) => (
                    <TableRow key={candidate.name}>
                      <TableCell className="font-medium">
                        {candidate.name}
                      </TableCell>
                      <TableCell>{candidate.company}</TableCell>
                      <TableCell>
                        <Badge variant={tierBadgeVariant(candidate.tier)}>
                          {t("review.card.tier", { tier: candidate.tier })}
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
            <CardFooter className="flex-wrap justify-between gap-3">
              <span className="text-sm text-muted-foreground">
                {t("review.table.confirmHint")}
              </span>
              <div className="flex flex-wrap gap-2">
                <Dialog>
                  <DialogTrigger
                    render={<Button type="button" variant="destructive" />}
                  >
                    {t("review.table.rejectTierThree")}
                  </DialogTrigger>
                  <DialogContent
                    closeLabel={t("review.table.confirmation.close")}
                  >
                    <DialogHeader>
                      <DialogTitle>
                        {t("review.table.confirmation.rejectTitle")}
                      </DialogTitle>
                      <DialogDescription>
                        {t("review.table.confirmation.rejectDescription")}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose render={<Button variant="outline" />}>
                        {t("review.table.confirmation.cancel")}
                      </DialogClose>
                      <DialogClose
                        render={<Button type="button" variant="destructive" />}
                      >
                        {t("review.table.confirmation.rejectConfirm")}
                      </DialogClose>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                <Dialog>
                  <DialogTrigger render={<Button type="button" />}>
                    <CheckIcon data-icon="inline-start" aria-hidden="true" />
                    {t("review.table.approveTierOne")}
                  </DialogTrigger>
                  <DialogContent
                    closeLabel={t("review.table.confirmation.close")}
                  >
                    <DialogHeader>
                      <DialogTitle>
                        {t("review.table.confirmation.approveTitle")}
                      </DialogTitle>
                      <DialogDescription>
                        {t("review.table.confirmation.approveDescription")}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose render={<Button variant="outline" />}>
                        {t("review.table.confirmation.cancel")}
                      </DialogClose>
                      <DialogClose render={<Button type="button" />}>
                        <CheckIcon
                          data-icon="inline-start"
                          aria-hidden="true"
                        />
                        {t("review.table.confirmation.approveConfirm")}
                      </DialogClose>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            </CardFooter>
          </Card>
        )}
      </div>
    </section>
  );
}
