"use client";

import { ArrowLeftIcon, ImageOffIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  SourcingEnrichedEvidence,
  SourcingEnrichmentStatus,
  SourcingEvidenceStageBadge,
} from "@/features/roles/sourcing-results/sourcing-enrichment-evidence";
import type {
  SourcingResultsPanelState,
  SourcingSurfaceResultView,
} from "@/features/roles/sourcing-results/sourcing-results-state";

function initials(name: string): string {
  return name
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => part.slice(0, 1).toUpperCase())
    .join("");
}

function ProfessionalFact({
  label,
  value,
}: Readonly<{
  label: string;
  value: Readonly<{
    availability: string;
    fieldId: string;
    value: string | null;
  }>;
}>) {
  const t = useTranslations("Product.Role.sourcing.review");
  return (
    <div>
      <dt className="type-label">{label}</dt>
      <dd className="text-sm">
        {value.value ?? t("unavailable", { state: value.availability })}
      </dd>
      <dd className="font-mono type-caption break-all text-muted-foreground">
        {value.fieldId}
      </dd>
    </div>
  );
}

function EmploymentTimeline({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.review");
  const rows = [
    ...result.profile.currentEmployment,
    ...result.profile.pastEmployment,
  ];
  return (
    <section aria-labelledby={`${result.resultId}-employment`}>
      <h3 className="font-semibold" id={`${result.resultId}-employment`}>
        {t("employment.title")}
      </h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("employment.empty")}
        </p>
      ) : (
        <ol className="mt-3 grid gap-3">
          {rows.map((row) => (
            <li
              className="rounded-md border p-3"
              key={`${row.scope}-${row.ordinal}`}
            >
              <p className="font-medium">
                {row.title.value ?? t("employment.unknownTitle")}
              </p>
              <p className="text-sm text-muted-foreground">
                {row.companyName.value ?? t("employment.unknownCompany")}
              </p>
              <p className="type-caption text-muted-foreground">
                {t("employment.dates", {
                  end: row.endDate.value ?? t("employment.present"),
                  start: row.startDate.value ?? t("employment.unknownDate"),
                })}
              </p>
              {row.description.value === null ? null : (
                <p className="mt-2 text-sm">{row.description.value}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Education({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.review");
  return (
    <section aria-labelledby={`${result.resultId}-education`}>
      <h3 className="font-semibold" id={`${result.resultId}-education`}>
        {t("education.title")}
      </h3>
      {result.profile.education.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("education.empty")}
        </p>
      ) : (
        <ul className="mt-3 grid gap-3">
          {result.profile.education.map((row) => (
            <li className="rounded-md border p-3" key={row.ordinal}>
              <p className="font-medium">
                {row.school.value ?? t("education.unknownSchool")}
              </p>
              <p className="text-sm text-muted-foreground">
                {[row.degree.value, row.fieldOfStudy.value]
                  .filter((value) => value !== null)
                  .join(" · ") || t("education.detailsUnavailable")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EvaluationEvidence({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.review");
  const evaluation = result.evaluation;
  if (evaluation.outcome !== "available") {
    return (
      <Alert
        variant={evaluation.outcome === "failed" ? "destructive" : "warning"}
      >
        <AlertTitle>{t(`evaluation.${evaluation.outcome}.title`)}</AlertTitle>
        <AlertDescription>
          {t(`evaluation.${evaluation.outcome}.description`)}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <section aria-labelledby={`${result.resultId}-criteria`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold" id={`${result.resultId}-criteria`}>
          {t("criteria.title")}
        </h3>
        <Badge variant={evaluation.tier === 1 ? "success" : "secondary"}>
          {t("criteria.score", {
            score: evaluation.score,
            tier: evaluation.tier,
          })}
        </Badge>
        <SourcingEvidenceStageBadge evaluation={evaluation} />
        {evaluation.hasLimitedEvidence ? (
          <Badge variant="warning">{t("criteria.limited")}</Badge>
        ) : null}
        {evaluation.manualReviewRequired ? (
          <Badge variant="warning">{t("criteria.manual")}</Badge>
        ) : null}
      </div>
      <Alert className="mt-3" variant="info">
        <AlertTitle>{t("criteria.reason")}</AlertTitle>
        <AlertDescription>{evaluation.rankingReason}</AlertDescription>
      </Alert>
      <ol className="mt-3 grid gap-3">
        {evaluation.criteria.map((criterion) => (
          <li className="rounded-md border p-3" key={criterion.criterionId}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{criterion.label}</p>
              <Badge variant="secondary">{criterion.outcome}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {criterion.description}
            </p>
            <p className="mt-2 text-sm">{criterion.explanation}</p>
            {criterion.evidence.length === 0 ? (
              <p className="mt-2 type-caption text-muted-foreground">
                {t("criteria.noEvidence")}
              </p>
            ) : (
              <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                {criterion.evidence.map((evidence) => (
                  <div key={evidence.fieldId}>
                    <dt className="font-mono type-caption break-all text-muted-foreground">
                      {evidence.fieldId}
                    </dt>
                    <dd className="text-sm">
                      {evidence.value ?? t("criteria.valueUnavailable")}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function CandidateEvidence({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.review");
  return (
    <Card data-result-id={result.resultId}>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <Avatar size="lg">
            <AvatarFallback>
              {initials(result.displayName) || t("profile.initialsUnavailable")}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <CardTitle>{result.displayName}</CardTitle>
            <CardDescription>
              {[result.currentTitle, result.currentCompany]
                .filter((value) => value !== null)
                .join(" · ") || t("profile.currentUnavailable")}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <ImageOffIcon aria-hidden="true" className="size-4" />
          {result.profile.photoState === "available"
            ? t("profile.imageNotFetched")
            : t("profile.imageUnavailable")}
        </div>
        {result.currentSuppressed ? (
          <Alert variant="warning">
            <AlertTitle>{t("profile.suppressedTitle")}</AlertTitle>
            <AlertDescription>
              {t("profile.suppressedDescription")}
            </AlertDescription>
          </Alert>
        ) : null}
        <dl className="grid gap-3 sm:grid-cols-2">
          <ProfessionalFact
            label={t("profile.summary")}
            value={result.profile.profileSummary}
          />
          <div>
            <dt className="type-label">{t("profile.location")}</dt>
            <dd className="text-sm">
              {result.location ?? t("profile.locationUnavailable")}
            </dd>
          </div>
        </dl>
        <SourcingEnrichmentStatus enrichment={result.enrichment} />
        <SourcingEnrichedEvidence
          enrichment={result.enrichment}
          headingLevel={3}
          idPrefix={result.resultId}
        />
        <EmploymentTimeline result={result} />
        <Education result={result} />
        <EvaluationEvidence result={result} />
      </CardContent>
    </Card>
  );
}

export function SourcingReviewScreen({
  state,
}: Readonly<{ state: SourcingResultsPanelState }>) {
  const t = useTranslations("Product.Role.sourcing.review");
  const run = state.run;
  if (run === null) return null;
  const eligible = state.results.filter(
    (result) => result.immutableEligibility === "eligible",
  );
  const sourcingHref =
    `/roles/${state.roleId}/sourcing?runId=${run.id}&resultsPage=${state.page.number}` as Route;
  const reviewHref = (page: number) =>
    `/roles/${state.roleId}/review?runId=${run.id}&reviewPage=${page}` as Route;
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 rounded-lg border bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            className={buttonVariants({ size: "sm", variant: "ghost" })}
            href={sourcingHref}
          >
            <ArrowLeftIcon aria-hidden="true" />
            {t("back", { run: run.number })}
          </Link>
          <h1 className="mt-2 font-heading type-page-title font-semibold">
            {t("title", { run: run.number })}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("description", {
              company: state.companyName ?? t("unknownCompany"),
              role: state.roleTitle ?? t("unknownRole"),
            })}
          </p>
        </div>
        <Badge variant="secondary">{t("readOnly")}</Badge>
      </header>

      {eligible.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("empty.title")}</CardTitle>
            <CardDescription>{t("empty.description")}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid gap-5">
          {eligible.map((result) => (
            <CandidateEvidence key={result.resultId} result={result} />
          ))}
        </div>
      )}

      {state.page.totalPages > 1 ? (
        <nav
          aria-label={t("pagination.label")}
          className="flex justify-between gap-3"
        >
          {state.page.number > 1 ? (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={reviewHref(state.page.number - 1)}
            >
              {t("pagination.previous")}
            </Link>
          ) : (
            <span />
          )}
          {state.page.number < state.page.totalPages ? (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={reviewHref(state.page.number + 1)}
            >
              {t("pagination.next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </main>
  );
}
