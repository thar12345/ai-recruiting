"use client";

import type { Route } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BriefcaseBusinessIcon,
  ExternalLinkIcon,
  MapPinIcon,
  SparklesIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type {
  CandidateReviewDetail,
  CandidateReviewQueue,
} from "@provena/application";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import type { CandidateReviewData } from "@/features/roles/candidate-review-data";
import {
  formatCandidateReviewDate,
  orderCandidateReviewHistory,
} from "@/features/roles/candidate-profile-view-model";
import {
  approveReviewedCandidateAction,
  type CandidateApprovalActionState,
  skipReviewedCandidateAction,
  type CandidateSkipActionState,
} from "@/features/roles/candidate-review-actions";
import { CandidateRejectionDialog } from "@/features/roles/components/candidate-rejection-dialog";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";

const initials = (name: string) =>
  name
    .split(/\s+/u)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
async function safelyApproveReviewedCandidate(
  state: CandidateApprovalActionState,
  formData: FormData,
): Promise<CandidateApprovalActionState> {
  try {
    return await approveReviewedCandidateAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}
async function safelySkipReviewedCandidate(
  state: CandidateSkipActionState,
  formData: FormData,
): Promise<CandidateSkipActionState> {
  try {
    return await skipReviewedCandidateAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}
function dateRange(
  start: CandidateReviewDetail["profile"]["currentEmployment"][number]["startDate"],
  end: CandidateReviewDetail["profile"]["currentEmployment"][number]["endDate"],
  unknownStart: string,
  openEnd: string,
  locale: string,
) {
  return `${formatCandidateReviewDate(start, locale) ?? unknownStart} – ${formatCandidateReviewDate(end, locale) ?? openEnd}`;
}
function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <Empty className="min-h-64 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SparklesIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
function JobList({
  items,
  evidence,
  current,
  title,
}: {
  items: CandidateReviewDetail["profile"]["currentEmployment"];
  evidence: CandidateReviewDetail["profile"]["collectionEvidence"]["currentEmployment"];
  current: boolean;
  title: string;
}) {
  const t = useTranslations("Product.Role.review");
  const locale = useLocale();
  const openEndText = current
    ? t("profile.currentWhenObserved")
    : t("profile.unknownEnd");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("profile.missingWork")}
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {items.map((job, index) => (
              <li
                className="min-w-0"
                key={`${job.employerName}-${job.title}-${index}`}
              >
                <p className="font-medium break-words">
                  {job.title ?? t("profile.unknownTitle")}
                </p>
                <p className="text-sm break-words text-muted-foreground">
                  {job.employerName ?? t("profile.unknownCompany")}
                </p>
                <p className="type-caption text-muted-foreground">
                  {dateRange(
                    job.startDate,
                    job.endDate,
                    t("profile.unknownStart"),
                    openEndText,
                    locale,
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
        {evidence.omittedByLimitCount !== null &&
        evidence.omittedByLimitCount > 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("profile.omittedHistory", {
              count: evidence.omittedByLimitCount,
            })}
          </p>
        ) : null}
        {evidence.invalidWithinLimitCount !== null &&
        evidence.invalidWithinLimitCount > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("profile.invalidHistory", {
              count: evidence.invalidWithinLimitCount,
            })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
function Profile({
  detail,
  queue,
  roleId,
  onPending,
}: {
  detail: CandidateReviewDetail;
  queue: CandidateReviewQueue;
  roleId: string;
  onPending: (pending: boolean) => void;
}) {
  const t = useTranslations("Product.Role.review");
  const rejection = useTranslations("Product.rejection");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [detail.resultId]);
  const p = detail.profile;
  const locale = useLocale();
  const strategy = useTranslations("Product.Role.sourcing.strategy");
  const judgementOutcome = (outcome: string) => {
    switch (outcome) {
      case "matched":
        return t("evidence.judgementOutcomes.matched");
      case "partial":
        return t("evidence.judgementOutcomes.partial");
      case "missed":
        return t("evidence.judgementOutcomes.missed");
      default:
        return t("evidence.judgementOutcomes.unknown");
    }
  };
  const months = (count: number | null) =>
    count === null ? t("evidence.unknown") : t("evidence.months", { count });
  const currentEmployment =
    p.currentEmployment.length > 0
      ? p.currentEmployment
      : p.currentTitle !== null || p.currentCompanyName !== null
        ? [
            Object.freeze({
              title: p.currentTitle,
              employerName: p.currentCompanyName,
              startDate: null,
              endDate: null,
            }),
          ]
        : [];
  const pastEmployment = orderCandidateReviewHistory(p.pastEmployment);
  const initial: CandidateApprovalActionState = { status: "idle" };
  const [approvalState, approvalAction, isApproving] = useActionState<
    CandidateApprovalActionState,
    FormData
  >(safelyApproveReviewedCandidate, initial);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [skipState, skipAction, isSkipping] = useActionState<
    CandidateSkipActionState,
    FormData
  >(safelySkipReviewedCandidate, initial);
  const [skipIdempotencyKey] = useState(() => crypto.randomUUID());
  const [rejectionPending, setRejectionPending] = useState(false);
  const [rejectionRecorded, setRejectionRecorded] = useState<{
    navigationUnavailable: boolean;
  } | null>(null);
  // The dialog no longer navigates, so a recorded rejection ends this screen's
  // flow with the saved message.
  const handleRejectionRecorded = useCallback(
    () =>
      setRejectionRecorded(
        (recorded) => recorded ?? { navigationUnavailable: false },
      ),
    [],
  );
  const approvalReason = () => {
    switch (detail.approvalAvailability.reason) {
      case "already_decided":
        return t("approval.reasons.already_decided");
      case "role_inactive":
        return t("approval.reasons.role_inactive");
      case "role_brain_not_approved":
        return t("approval.reasons.role_brain_not_approved");
      case "ineligible":
        return t("approval.reasons.ineligible");
      case "suppressed":
        return t("approval.reasons.suppressed");
      default:
        return t("approval.reasons.candidate_changed");
    }
  };
  useEffect(() => {
    onPending(isApproving || isSkipping || rejectionPending);
    return () => onPending(false);
  }, [isApproving, isSkipping, onPending, rejectionPending]);
  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-start gap-3">
            <Avatar size="lg">
              <AvatarImage
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                src={p.photoUrl ?? undefined}
              />
              <AvatarFallback>{initials(p.fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <CardTitle className="break-words">
                <h2 ref={heading} tabIndex={-1}>
                  {p.fullName}
                </h2>
              </CardTitle>
              <CardDescription className="break-words">
                {p.headline ?? t("profile.missingHeadline")}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {detail.evaluation?.score !== null &&
            detail.evaluation?.score !== undefined &&
            detail.evaluation.tier !== null ? (
              <Badge variant="info">
                {t("profile.tierScore", {
                  tier: detail.evaluation.tier,
                  score: Math.round(detail.evaluation.score),
                })}
              </Badge>
            ) : detail.evaluation?.evaluationKind === "not_ranked" ? (
              <Badge variant="outline">{t("profile.notRanked")}</Badge>
            ) : detail.matchScore !== null ? (
              <Badge variant="secondary">
                {t("profile.signalScore", {
                  score: Math.round(detail.matchScore),
                })}
              </Badge>
            ) : (
              <Badge variant="outline">{t("profile.unscored")}</Badge>
            )}
            {queue.selectedPosition !== null ? (
              <Badge variant="outline">
                {queue.pass === "skipped"
                  ? t("profile.skippedPass", { count: queue.skippedCount })
                  : t("profile.position", {
                      current: queue.selectedPosition,
                      total: queue.pendingCount,
                    })}
              </Badge>
            ) : null}
          </div>
          {p.location ? (
            <p className="flex items-center gap-2 text-sm">
              <MapPinIcon aria-hidden="true" />
              {p.location}
            </p>
          ) : null}
          {p.linkedinUrl ? (
            <a
              href={p.linkedinUrl}
              target="_blank"
              rel="noreferrer"
              data-slot="button"
              className={buttonVariants({ size: "sm", variant: "link" })}
            >
              {t("profile.linkedin")}
              <ExternalLinkIcon data-icon="inline-end" aria-hidden="true" />
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("profile.missingLinkedin")}
            </p>
          )}
        </CardContent>
      </Card>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <JobList
          current
          evidence={p.collectionEvidence.currentEmployment}
          items={currentEmployment}
          title={t("profile.currentWork")}
        />
        <JobList
          current={false}
          evidence={p.collectionEvidence.pastEmployment}
          items={pastEmployment}
          title={t("profile.pastWork")}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("profile.education")}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {p.schools.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("profile.missingEducation")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {p.schools.map((school, index) => (
                <li key={`${school.name}-${index}`}>
                  <p className="font-medium break-words">{school.name}</p>
                  <p className="type-caption text-muted-foreground">
                    {dateRange(
                      school.startDate,
                      school.endDate,
                      t("profile.unknownStart"),
                      t("profile.unknownEnd"),
                      locale,
                    )}
                  </p>
                  {school.degree ? (
                    <p className="mt-1 text-sm break-words whitespace-pre-wrap">
                      {t("profile.schoolDegree", { degree: school.degree })}
                    </p>
                  ) : null}
                  {school.location ? (
                    <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                      {t("profile.schoolLocation", {
                        location: school.location,
                      })}
                    </p>
                  ) : null}
                  {school.description ? (
                    <p className="mt-2 text-sm break-words whitespace-pre-wrap">
                      {school.description}
                    </p>
                  ) : null}
                  {(school.degree !== null &&
                    school.degreeTruncated === true) ||
                  (school.location !== null &&
                    school.locationTruncated === true) ||
                  (school.description !== null &&
                    school.descriptionTruncated === true) ? (
                    <p className="mt-1 type-caption text-muted-foreground">
                      {t("profile.shortenedText")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {!p.richerDetailsSaved ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {t("profile.detailsNotSaved")}
            </p>
          ) : null}
          {p.collectionEvidence.schools.omittedByLimitCount !== null &&
          p.collectionEvidence.schools.omittedByLimitCount > 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {t("profile.omittedHistory", {
                count: p.collectionEvidence.schools.omittedByLimitCount,
              })}
            </p>
          ) : null}
          {p.collectionEvidence.schools.invalidWithinLimitCount !== null &&
          p.collectionEvidence.schools.invalidWithinLimitCount > 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("profile.invalidHistory", {
                count: p.collectionEvidence.schools.invalidWithinLimitCount,
              })}
            </p>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("evidence.title")}</h2>
          </CardTitle>
          <CardDescription>{t("evidence.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {detail.matchScore === null
              ? t("evidence.signalsUnavailable")
              : t("evidence.signalScore", {
                  score: Math.round(detail.matchScore),
                })}
          </p>
          <section>
            <h3 className="font-heading font-semibold">
              {t("evidence.signals")}
            </h3>
            {detail.signalScores.criteria.length > 0 ? (
              <ul className="mt-3 flex flex-col gap-2">
                {detail.signalScores.criteria.map((criterion) => (
                  <li
                    key={criterion.key}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span className="break-words">
                      {strategy(`signals.${criterion.signal}`)}
                    </span>
                    <Badge variant="outline">
                      {criterion.status === "scored"
                        ? t("evidence.signalFulfilment", {
                            percent: Math.round(criterion.fulfilment * 100),
                            weight: strategy(`weight.${criterion.weight}`),
                          })
                        : criterion.status === "not_scorable"
                          ? t("evidence.signalStatuses.notScorable")
                          : t("evidence.signalStatuses.unknown")}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : null}
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">
                  {t("evidence.currentTenure")}
                </dt>
                <dd>
                  {months(detail.signalScores.facts.tenure.currentMonths)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("evidence.averageTenure")}
                </dt>
                <dd>
                  {months(detail.signalScores.facts.tenure.averageMonths)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("evidence.trajectory")}
                </dt>
                <dd>
                  {t(
                    `evidence.trajectories.${detail.signalScores.facts.trajectory.label}`,
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("evidence.promotions")}
                </dt>
                <dd>{detail.signalScores.facts.trajectory.promotions}</dd>
              </div>
            </dl>
          </section>
          <Separator />
          <section>
            <h3 className="font-heading font-semibold">
              {t("evidence.judgement")}
            </h3>
            {detail.evaluation === null ? (
              <p className="text-sm text-muted-foreground">
                {t("evidence.judgementUnavailable")}
              </p>
            ) : (
              <>
                <p className="text-sm">
                  {detail.evaluation.evaluationKind === "not_ranked"
                    ? t("evidence.notRanked")
                    : detail.evaluation.evaluationKind === "deterministic"
                      ? t("evidence.signalOnly")
                      : detail.evaluation.rankingReason}
                </p>
                <ul className="mt-3 flex flex-col gap-3">
                  {detail.evaluation.criteria.map((c) => (
                    <li key={c.criterionId}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium break-words">
                          {c.label}
                        </span>
                        <Badge variant="outline">
                          {judgementOutcome(c.outcome)}
                        </Badge>
                      </div>
                      <p className="text-sm break-words text-muted-foreground">
                        {c.explanation}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </CardContent>
      </Card>
      <Alert>
        <BriefcaseBusinessIcon aria-hidden="true" />
        <AlertTitle>
          {t("provenance.title", { run: detail.runNumber })}
        </AlertTitle>
        <AlertDescription>
          {t("provenance.description", {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeZone: "UTC",
            }).format(detail.observedAt),
            strategy: detail.strategyVersionNumber,
          })}
        </AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("approval.title")}</h2>
          </CardTitle>
          <CardDescription>
            {detail.approvalAvailability.available
              ? t("approval.description")
              : approvalReason()}
            {detail.approvalAvailability.reason === "role_inactive" ? (
              <span className="block">
                <Link href={`/roles/${roleId}/sourcing` as Route}>
                  {t("approval.activateRoleLink")}
                </Link>
              </span>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {detail.approvalAvailability.available &&
          approvalState.status !== "success" &&
          skipState.status !== "success" &&
          rejectionRecorded === null ? (
            <div className="flex flex-wrap gap-2">
              <form action={approvalAction}>
                <input type="hidden" name="roleId" value={roleId} />
                <input type="hidden" name="runId" value={detail.runId} />
                <input type="hidden" name="resultId" value={detail.resultId} />
                <input
                  type="hidden"
                  name="candidacyId"
                  value={detail.candidacyId!}
                />
                <input
                  type="hidden"
                  name="profileSnapshotId"
                  value={detail.profileSnapshotId}
                />
                <input
                  type="hidden"
                  name="strategyVersionId"
                  value={detail.strategyVersionId}
                />
                <input
                  type="hidden"
                  name="expectedLockVersion"
                  value={detail.candidacyLockVersion!}
                />
                <input
                  type="hidden"
                  name="expectedReviewDisposition"
                  value={detail.reviewDisposition}
                />
                <input
                  type="hidden"
                  name="idempotencyKey"
                  value={idempotencyKey}
                />
                <input type="hidden" name="pass" value={queue.pass} />
                <input
                  type="hidden"
                  name="afterResultId"
                  value={queue.afterResultId ?? ""}
                />
                <Button
                  disabled={isApproving || isSkipping || rejectionPending}
                  type="submit"
                >
                  {isApproving ? t("approval.saving") : t("approval.approve")}
                </Button>
              </form>
              <form action={skipAction}>
                <input type="hidden" name="roleId" value={roleId} />
                <input type="hidden" name="runId" value={detail.runId} />
                <input type="hidden" name="resultId" value={detail.resultId} />
                <input
                  type="hidden"
                  name="candidacyId"
                  value={detail.candidacyId!}
                />
                <input
                  type="hidden"
                  name="profileSnapshotId"
                  value={detail.profileSnapshotId}
                />
                <input
                  type="hidden"
                  name="strategyVersionId"
                  value={detail.strategyVersionId}
                />
                <input
                  type="hidden"
                  name="expectedLockVersion"
                  value={detail.candidacyLockVersion!}
                />
                <input
                  type="hidden"
                  name="expectedReviewDisposition"
                  value={detail.reviewDisposition}
                />
                <input
                  type="hidden"
                  name="idempotencyKey"
                  value={skipIdempotencyKey}
                />
                <input type="hidden" name="pass" value={queue.pass} />
                <input
                  type="hidden"
                  name="afterResultId"
                  value={queue.afterResultId ?? ""}
                />
                <Button
                  disabled={isApproving || isSkipping || rejectionPending}
                  type="submit"
                  variant="secondary"
                >
                  {isSkipping ? t("skip.saving") : t("skip.action")}
                </Button>
              </form>
              <CandidateRejectionDialog
                common={{
                  roleId,
                  runId: detail.runId,
                  resultId: detail.resultId,
                  candidacyId: detail.candidacyId!,
                  profileSnapshotId: detail.profileSnapshotId,
                  strategyVersionId: detail.strategyVersionId,
                  expectedLockVersion: detail.candidacyLockVersion!,
                  expectedReviewDisposition: detail.reviewDisposition as
                    "pending" | "skipped",
                }}
                reasons={detail.rejectionReasons}
                disabled={isApproving || isSkipping}
                onPending={setRejectionPending}
                onRecorded={handleRejectionRecorded}
              />
            </div>
          ) : null}
          {rejectionRecorded !== null ? (
            <p role="status">
              {rejectionRecorded.navigationUnavailable
                ? rejection("navigationUnavailable")
                : rejection("saved")}
            </p>
          ) : null}
          {detail.decision ? (
            <p role="status" className="text-sm">
              {detail.decision.action === "approve"
                ? t("approval.saved")
                : t("approval.rejected")}
              {detail.decision.action === "reject" &&
              detail.decision.feedback !== null ? (
                <span className="mt-1 block text-muted-foreground">
                  {detail.decision.feedback.sourceText}
                  {detail.decision.feedback.note
                    ? t("approval.savedReasonWithNote", {
                        note: detail.decision.feedback.note,
                      })
                    : ""}
                </span>
              ) : null}
            </p>
          ) : null}
          {detail.decision === null && detail.latestSkip !== null ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("skip.previous")}
            </p>
          ) : null}
          {approvalState.status === "error" ? (
            <Alert variant="destructive" className="mt-3">
              <AlertTitle>
                {approvalState.code === "conflict"
                  ? t("approval.conflictTitle")
                  : approvalState.code === "superseded"
                    ? t("approval.supersededTitle")
                    : t("approval.errorTitle")}
              </AlertTitle>
              <AlertDescription>
                {approvalState.existingDecision?.action === "reject"
                  ? t("approval.existingRejected", {
                      reason:
                        approvalState.existingDecision.reason ??
                        t("approval.savedReasonUnavailable"),
                    })
                  : approvalState.existingDecision?.action === "approve"
                    ? t("approval.existingApproved")
                    : approvalState.code === "conflict"
                      ? t("approval.conflictDescription")
                      : approvalState.code === "superseded"
                        ? t("approval.supersededDescription")
                        : t("approval.errorDescription")}
                {approvalState.code === "superseded" ? (
                  <span className="block">
                    <Link href={`/roles/${roleId}/sourcing` as Route}>
                      {t("approval.supersededLink")}
                    </Link>
                  </span>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {approvalState.status === "success" ? (
            <p role="status">
              {approvalState.navigationUnavailable
                ? t("approval.navigationUnavailable")
                : t("approval.success")}
            </p>
          ) : null}
          {skipState.status === "error" ? (
            <Alert variant="destructive" className="mt-3">
              <AlertTitle>
                {skipState.code === "conflict"
                  ? t("approval.conflictTitle")
                  : skipState.code === "superseded"
                    ? t("approval.supersededTitle")
                    : skipState.code === "unavailable"
                      ? t("skip.errorTitle")
                      : t("skip.refusedTitle")}
              </AlertTitle>
              <AlertDescription>
                {skipState.code === "conflict"
                  ? t("approval.conflictDescription")
                  : skipState.code === "superseded"
                    ? t("approval.supersededDescription")
                    : skipState.code === "unavailable"
                      ? t("skip.errorDescription")
                      : t("skip.refusedDescription")}
                {skipState.code === "superseded" ? (
                  <span className="block">
                    <Link href={`/roles/${roleId}/sourcing` as Route}>
                      {t("approval.supersededLink")}
                    </Link>
                  </span>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {skipState.status === "success" ? (
            <p role="status">
              {skipState.navigationUnavailable
                ? t("skip.navigationUnavailable")
                : t("skip.saved")}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
export function ReviewScreen({
  companyName,
  roleId,
  roleTitle,
  data,
}: {
  companyName: string;
  roleId: string;
  roleTitle: string;
  data: CandidateReviewData;
}) {
  const t = useTranslations("Product.Role.review");
  const [decisionPending, setDecisionPending] = useState(false);
  const finishHeading = useRef<HTMLHeadingElement>(null);
  const showAnchoredTerminalFinish =
    data.queue.outcome === "selected_not_reviewable" &&
    data.queue.queue.nextResultId === null &&
    data.detail?.outcome === "loaded" &&
    data.detail.detail.decision !== null;
  useEffect(() => {
    if (
      data.queue.outcome === "no_pending_candidates" ||
      data.queue.outcome === "pass_exhausted" ||
      showAnchoredTerminalFinish
    )
      finishHeading.current?.focus();
  }, [data.queue.outcome, showAnchoredTerminalFinish]);
  const runStatusDescription = (status: string) => {
    switch (status) {
      case "queued":
        return t("states.runStatuses.queued");
      case "running":
        return t("states.runStatuses.running");
      case "evaluating":
        return t("states.runStatuses.evaluating");
      case "partially_completed":
        return t("states.runStatuses.partially_completed");
      case "completed":
        return t("states.runStatuses.completed");
      case "failed":
        return t("states.runStatuses.failed");
      case "cancelled":
        return t("states.runStatuses.cancelled");
      default:
        return t("states.runStatuses.unknown");
    }
  };
  const q = data.queue;
  if (q.outcome === "unavailable")
    return (
      <div className="p-4">
        <EmptyState
          title={t("states.unavailableTitle")}
          description={t("states.unavailableDescription")}
        />
      </div>
    );
  if (
    q.outcome === "actor_forbidden" ||
    q.outcome === "role_not_found" ||
    q.outcome === "run_not_found" ||
    q.outcome === "result_not_found" ||
    q.outcome === "cursor_not_found" ||
    q.outcome === "invalid_request"
  )
    return (
      <div className="p-4">
        <EmptyState
          title={t("states.notFoundTitle")}
          description={t("states.notFoundDescription")}
        />
      </div>
    );
  if (!("queue" in q)) return null;
  const queue = q.queue;
  const href = (id: string) =>
    candidateReviewHref(roleId, {
      runId: queue.runId,
      pass: queue.pass,
      afterResultId: queue.afterResultId,
      candidateId: id,
    }) as Route;
  const exit = `/roles/${roleId}/sourcing?run=${queue.runId}` as Route;
  const skipped = candidateReviewHref(roleId, {
    runId: queue.runId,
    pass: "skipped",
    afterResultId: null,
    candidateId: null,
  }) as Route;
  const pending = candidateReviewHref(roleId, {
    runId: queue.runId,
    pass: "pending",
    afterResultId: null,
    candidateId: null,
  }) as Route;
  const outreach = `/roles/${roleId}/outreach` as Route;
  const finishTitle =
    queue.pendingCount > 0
      ? t("finish.pendingRemainsTitle")
      : queue.skippedCount > 0
        ? queue.pass === "pending"
          ? t("finish.pendingCompleteTitle")
          : t("finish.skippedPassTitle")
        : t("finish.allDecidedTitle");
  const finishDescription =
    queue.pendingCount > 0
      ? t("finish.pendingRemainsDescription")
      : queue.skippedCount > 0
        ? queue.pass === "pending"
          ? t("finish.pendingCompleteDescription")
          : t("finish.skippedPassDescription")
        : t("finish.allDecidedDescription");
  const skippedButtonVariant = queue.pendingCount > 0 ? "outline" : "default";
  const showFinish =
    q.outcome === "no_pending_candidates" ||
    q.outcome === "pass_exhausted" ||
    showAnchoredTerminalFinish;
  return (
    <section
      aria-labelledby="review-screen-title"
      className="flex min-h-full min-w-0 flex-col bg-muted/40"
    >
      <header className="flex flex-col gap-3 bg-background px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {decisionPending ? (
              <Button disabled variant="ghost">
                <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
                {t("topbar.exit", { run: queue.runNumber })}
              </Button>
            ) : (
              <Link
                href={exit}
                data-slot="button"
                className={buttonVariants({ size: "sm", variant: "ghost" })}
              >
                <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
                {t("topbar.exit", { run: queue.runNumber })}
              </Link>
            )}
            {!showFinish && q.outcome !== "run_not_finished" ? (
              decisionPending ? (
                <Button
                  disabled
                  variant="ghost"
                  className="h-auto min-h-7 max-w-full py-1 whitespace-normal"
                >
                  {t("topbar.outreach", { count: queue.readyCount })}
                </Button>
              ) : (
                <Link
                  href={outreach}
                  data-slot="button"
                  className={buttonVariants({
                    size: "sm",
                    variant: "ghost",
                    className:
                      "h-auto min-h-7 max-w-full py-1 whitespace-normal",
                  })}
                >
                  {t("topbar.outreach", { count: queue.readyCount })}
                </Link>
              )
            ) : null}
          </div>
          <span className="truncate text-sm text-muted-foreground">
            {t("topbar.breadcrumb", { company: companyName, role: roleTitle })}
          </span>
        </div>
        <h1
          id="review-screen-title"
          className="font-heading font-semibold"
          aria-live="polite"
        >
          {t("topbar.title", { run: queue.runNumber })}
        </h1>
      </header>
      <Separator />
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
        {q.outcome !== "run_not_finished" ? (
          <dl
            aria-label={t("counts.label")}
            aria-live="polite"
            aria-atomic="true"
            className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3"
          >
            {(
              [
                [t("counts.stored"), queue.storedCount],
                [t("counts.pending"), queue.pendingCount],
                [t("counts.approved"), queue.approvedCount],
                [t("counts.rejected"), queue.rejectedCount],
                [t("counts.skipped"), queue.skippedCount],
                [t("counts.unavailable"), queue.unavailableCount],
                [t("counts.ready"), queue.readyCount],
              ] as const
            ).map(([label, count]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-semibold">{count}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {q.outcome === "run_not_finished" ? (
          <EmptyState
            title={t("states.notFinishedTitle")}
            description={t("states.notFinishedDescription", {
              status: runStatusDescription(queue.runStatus),
            })}
          />
        ) : q.outcome === "empty_run" ? (
          <EmptyState
            title={t("states.emptyTitle")}
            description={t("states.emptyDescription")}
          />
        ) : showFinish ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 ref={finishHeading} tabIndex={-1}>
                    {finishTitle}
                  </h2>
                </CardTitle>
                <CardDescription>{finishDescription}</CardDescription>
                <CardDescription>{t("finish.publishGuidance")}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {queue.pendingCount > 0 && decisionPending ? (
                  <Button disabled>
                    {t("finish.resumePending", { count: queue.pendingCount })}
                  </Button>
                ) : queue.pendingCount > 0 ? (
                  <Link className={buttonVariants()} href={pending}>
                    {t("finish.resumePending", { count: queue.pendingCount })}
                  </Link>
                ) : null}
                {queue.skippedCount > 0 && decisionPending ? (
                  <Button disabled variant={skippedButtonVariant}>
                    {t("finish.reviewSkipped", { count: queue.skippedCount })}
                  </Button>
                ) : queue.skippedCount > 0 ? (
                  <Link
                    className={buttonVariants({
                      variant: skippedButtonVariant,
                    })}
                    href={skipped}
                  >
                    {t("finish.reviewSkipped", { count: queue.skippedCount })}
                  </Link>
                ) : null}
                {decisionPending ? (
                  <>
                    <Button
                      disabled
                      variant="outline"
                      className="h-auto min-h-8 max-w-full py-2 whitespace-normal"
                    >
                      {t("finish.outreach", { count: queue.readyCount })}
                    </Button>
                    <Button disabled variant="ghost">
                      {t("finish.exit")}
                    </Button>
                  </>
                ) : (
                  <>
                    <Link
                      className={buttonVariants({
                        variant: "outline",
                        className:
                          "h-auto min-h-8 max-w-full py-2 whitespace-normal",
                      })}
                      href={outreach}
                    >
                      {t("finish.outreach", { count: queue.readyCount })}
                    </Link>
                    <Link
                      className={buttonVariants({ variant: "ghost" })}
                      href={exit}
                    >
                      {t("finish.exit")}
                    </Link>
                  </>
                )}
              </CardContent>
            </Card>
            {data.detail?.outcome === "loaded" &&
            data.detail.detail.decision !== null ? (
              <Profile
                key={`${data.detail.detail.resultId}:${data.detail.detail.candidacyId}:${data.detail.detail.candidacyLockVersion}:${data.detail.detail.profileSnapshotId}:${data.detail.detail.strategyVersionId}:${data.detail.detail.reviewDisposition}`}
                detail={data.detail.detail}
                queue={queue}
                roleId={roleId}
                onPending={setDecisionPending}
              />
            ) : null}
          </>
        ) : q.outcome === "no_reviewable_candidates" ? (
          <EmptyState
            title={t("states.noReviewableTitle")}
            description={t("states.noReviewableDescription")}
          />
        ) : data.detail?.outcome === "loaded" ? (
          <Profile
            key={`${data.detail.detail.resultId}:${data.detail.detail.candidacyId}:${data.detail.detail.candidacyLockVersion}:${data.detail.detail.profileSnapshotId}:${data.detail.detail.strategyVersionId}:${data.detail.detail.reviewDisposition}`}
            detail={data.detail.detail}
            queue={queue}
            roleId={roleId}
            onPending={setDecisionPending}
          />
        ) : q.outcome === "selected_not_reviewable" ? (
          <EmptyState
            title={t("states.changedTitle")}
            description={t("states.changedDescription")}
          />
        ) : (
          <EmptyState
            title={t("states.detailTitle")}
            description={
              data.detail?.outcome === "unsupported_profile"
                ? t("states.unsupportedDescription")
                : t("states.detailDescription")
            }
          />
        )}
        <nav
          aria-label={t("navigation.label")}
          className="flex flex-wrap justify-between gap-2"
        >
          {queue.previousResultId === null || decisionPending ? (
            <Button disabled variant="outline">
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              {t("navigation.previous")}
            </Button>
          ) : (
            <Link
              href={href(queue.previousResultId)}
              data-slot="button"
              className={buttonVariants({ variant: "outline" })}
            >
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              {t("navigation.previous")}
            </Link>
          )}
          {queue.nextResultId === null || decisionPending ? (
            <Button disabled variant="outline">
              {t("navigation.next")}
              <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
            </Button>
          ) : (
            <Link
              href={href(queue.nextResultId)}
              data-slot="button"
              className={buttonVariants({ variant: "outline" })}
            >
              {q.outcome === "selected_not_reviewable"
                ? t("navigation.nextAvailable")
                : t("navigation.next")}
              <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
            </Link>
          )}
        </nav>
      </div>
    </section>
  );
}
