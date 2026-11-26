"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  Link2Icon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";

import type { RoleBrainSeniorityBand } from "@provena/domain";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { idleRoleBrainGenerationActionState } from "@/features/roles/role-brain/generation-action-state";
import { requestRoleBrainGenerationAction } from "@/features/roles/role-brain/generation-actions";
import { idleRoleBrainDiffActionState } from "@/features/roles/role-brain/diff-action-state";
import {
  applyRoleBrainDiffAction,
  decideRoleBrainDiffAction,
  requestRoleBrainDiffAction,
  retryRoleBrainDiffAction,
} from "@/features/roles/role-brain/diff-actions";
import { idleRoleBrainReviewActionState } from "@/features/roles/role-brain/review-action-state";
import {
  approveRoleBrainAction,
  editRoleBrainAction,
} from "@/features/roles/role-brain/review-actions";
import {
  SeniorityBandFields,
  SeniorityBandSummary,
} from "@/features/roles/role-brain/seniority-band";
import {
  emptySeniorityBandDraft,
  evaluateSeniorityBandDraft,
  seniorityBandDraftOf,
  type SeniorityBandDraft,
} from "@/features/roles/role-brain/seniority-band-draft";

export const roleBrainSectionIds = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
] as const;

export type RoleBrainSectionId = (typeof roleBrainSectionIds)[number];

type RoleBrainDiffDecision = "accepted" | "pending" | "rejected";

const acceptedDiffDecision = "accepted";
const diffDecisionOptions = ["rejected", "accepted"] as const;

function diffDecisionBadgeVariant(decision: RoleBrainDiffDecision) {
  if (decision === acceptedDiffDecision) return "success" as const;
  if (decision === "rejected") return "secondary" as const;
  return "outline" as const;
}

function diffDecisionButtonVariant(decision: RoleBrainDiffDecision) {
  return decision === acceptedDiffDecision
    ? ("default" as const)
    : ("outline" as const);
}

type RoleBrainEvidenceView = Readonly<{
  lineId: string;
  lineNumber: number;
  speakerLabel: string | null;
  text: string;
}>;

type RoleBrainItemView = Readonly<{
  createdByMemberId: string | null;
  displayText: string;
  evidence: readonly RoleBrainEvidenceView[];
  evidenceExemptionReason: string | null;
  id: string;
  ordinal: number;
  originKind: "ai_extracted" | "human_authored";
  parentItemId: string | null;
  section: RoleBrainSectionId;
  stableKey: string;
}>;

export type RoleBrainLiveView = Readonly<{
  currentVersion: Readonly<{
    coverage: Readonly<Record<RoleBrainSectionId, "covered" | "not_covered">>;
    createdAt: string;
    id: string;
    items: readonly RoleBrainItemView[];
    source: "ai" | "human_edit" | "import";
    versionNumber: number;
  }> | null;
  generation: Readonly<{
    createdAt: string;
    errorCode: string | null;
    jobId: string;
    status:
      | "cancelled"
      | "dead_lettered"
      | "failed"
      | "pending"
      | "processing"
      | "succeeded";
    transcriptId: string;
  }> | null;
  latestApprovedVersionId: string | null;
  lockVersion: number;
  /** The seniority band of the current version; null when it has none. */
  seniorityBand: RoleBrainSeniorityBand | null;
  diff: Readonly<{
    brainLockVersion: number;
    currentVersionId: string | null;
    currentVersionTranscriptId: string | null;
    latestChangeSet: Readonly<{
      appliedVersionId: string | null;
      baseVersionId: string;
      changeSetId: string;
      createdAt: string;
      errorCode: string | null;
      lockVersion: number;
      proposals: readonly Readonly<{
        beforeDisplayText: string | null;
        decision: RoleBrainDiffDecision;
        evidence: readonly RoleBrainEvidenceView[];
        operation: "add" | "change" | "remove";
        ordinal: number;
        proposalId: string;
        proposedDisplayText: string | null;
        section: RoleBrainSectionId;
        targetStableKey: string | null;
      }>[];
      status:
        | "applied"
        | "dead_lettered"
        | "failed"
        | "pending"
        | "processing"
        | "reviewable"
        | "stale";
      transcriptId: string;
    }> | null;
    recovery: Readonly<{
      action:
        | "fresh_newer_transcript"
        | "fresh_obsolete_base"
        | "none"
        | "retry_exact"
        | "retry_exhausted";
      attemptNumber: number | null;
      latestTranscriptId: string | null;
      retryChangeSetId: string | null;
    }>;
    roleId: string;
  }>;
}>;

type RoleBrainLiveCardProps = Readonly<{
  diffIdempotencyKey: string;
  generationIdempotencyKey: string;
  latestTranscriptId: string | null;
  readOnly?: boolean;
  reviewIdempotencyKey: string;
  roleBrain: RoleBrainLiveView;
  roleId: string;
}>;

type EditableItem = Readonly<{
  displayText: string;
  evidenceExemptionReason: string;
  evidenceLineIds: readonly string[];
  localKey: string;
  sourceItemId: string | null;
}>;

const terminalFailureStates = new Set(["cancelled", "dead_lettered", "failed"]);

function editableItem(item: RoleBrainItemView): EditableItem {
  return Object.freeze({
    displayText: item.displayText,
    evidenceExemptionReason: item.evidenceExemptionReason ?? "",
    evidenceLineIds: item.evidence.map((evidence) => evidence.lineId),
    localKey: item.id,
    sourceItemId: item.id,
  });
}

function snapshotJson(
  currentItems: readonly RoleBrainItemView[],
  editingSection: RoleBrainSectionId | null,
  editedItems: readonly EditableItem[],
): string {
  return JSON.stringify(
    roleBrainSectionIds.map((section) => {
      const items =
        section === editingSection
          ? editedItems.map((item) => ({
              displayText: item.displayText.trim(),
              evidenceExemptionReason:
                item.evidenceLineIds.length > 0
                  ? null
                  : item.evidenceExemptionReason.trim() || null,
              evidenceLineIds: item.evidenceLineIds,
              sourceItemId: item.sourceItemId,
            }))
          : currentItems
              .filter((item) => item.section === section)
              .sort((left, right) => left.ordinal - right.ordinal)
              .map((item) => ({
                displayText: item.displayText,
                evidenceExemptionReason: item.evidenceExemptionReason,
                evidenceLineIds: item.evidence.map(
                  (evidence) => evidence.lineId,
                ),
                sourceItemId: item.id,
              }));
      return {
        coverage: items.length > 0 ? "covered" : "not_covered",
        items,
        section,
      };
    }),
  );
}

function EvidenceButton({
  evidence,
  item,
}: Readonly<{
  evidence: RoleBrainEvidenceView;
  item: string;
}>) {
  const t = useTranslations("Product.Role.overview.brain");
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("sourceLabel", { item })}
          />
        }
      >
        <Link2Icon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{t("source.title")}</PopoverTitle>
          <PopoverDescription>
            {evidence.speakerLabel === null
              ? t("source.line", { line: evidence.lineNumber })
              : t("source.speakerLine", {
                  line: evidence.lineNumber,
                  speaker: evidence.speakerLabel,
                })}
          </PopoverDescription>
        </PopoverHeader>
        <p className="text-muted-foreground">{evidence.text}</p>
      </PopoverContent>
    </Popover>
  );
}

export function RoleBrainLiveCard({
  diffIdempotencyKey,
  generationIdempotencyKey,
  latestTranscriptId,
  readOnly = false,
  reviewIdempotencyKey,
  roleBrain,
  roleId,
}: RoleBrainLiveCardProps) {
  const t = useTranslations("Product.Role.overview.brain");
  const format = useFormatter();
  const router = useRouter();
  const pollCount = useRef(0);
  const newItemCount = useRef(0);
  const [editingSection, setEditingSection] =
    useState<RoleBrainSectionId | null>(null);
  const [editedItems, setEditedItems] = useState<readonly EditableItem[]>([]);
  const [bandDraft, setBandDraft] = useState<SeniorityBandDraft>(
    emptySeniorityBandDraft,
  );
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [generationState, generationAction, generationPending] = useActionState(
    requestRoleBrainGenerationAction,
    idleRoleBrainGenerationActionState,
  );
  const [editState, editAction, editPending] = useActionState(
    editRoleBrainAction,
    idleRoleBrainReviewActionState,
  );
  const [approvalState, approvalAction, approvalPending] = useActionState(
    approveRoleBrainAction,
    idleRoleBrainReviewActionState,
  );
  const [diffRequestState, diffRequestAction, diffRequestPending] =
    useActionState(requestRoleBrainDiffAction, idleRoleBrainDiffActionState);
  const [diffRetryState, diffRetryAction, diffRetryPending] = useActionState(
    retryRoleBrainDiffAction,
    idleRoleBrainDiffActionState,
  );
  const [diffDecisionState, diffDecisionAction, diffDecisionPending] =
    useActionState(decideRoleBrainDiffAction, idleRoleBrainDiffActionState);
  const [diffApplyState, diffApplyAction, diffApplyPending] = useActionState(
    applyRoleBrainDiffAction,
    idleRoleBrainDiffActionState,
  );
  const generationActive =
    roleBrain.generation?.status === "pending" ||
    roleBrain.generation?.status === "processing";
  const changeSet = roleBrain.diff.latestChangeSet;
  const diffActive =
    changeSet?.status === "pending" || changeSet?.status === "processing";
  const backgroundActive = generationActive || diffActive;

  // Every action on this card revalidates the Role route, so a successful
  // response already commits the refreshed card; only polling refreshes.
  // Refreshing again on success would render the page twice and hold the
  // Member's next mutation behind that render.
  useEffect(() => {
    if (!backgroundActive) {
      pollCount.current = 0;
      return;
    }
    const timer = setInterval(() => {
      pollCount.current += 1;
      if (pollCount.current <= 60) router.refresh();
      else clearInterval(timer);
    }, 2_000);
    return () => clearInterval(timer);
  }, [backgroundActive, router]);

  const current = roleBrain.currentVersion;
  const generationFailed =
    roleBrain.generation !== null &&
    terminalFailureStates.has(roleBrain.generation.status);
  const canRequest =
    latestTranscriptId !== null && !generationActive && current === null;
  const diffRecovery = roleBrain.diff.recovery;
  const canRequestDiff =
    !readOnly &&
    (diffRecovery.action === "fresh_newer_transcript" ||
      diffRecovery.action === "fresh_obsolete_base") &&
    diffRecovery.latestTranscriptId !== null;
  const canRetryDiff =
    !readOnly &&
    diffRecovery.action === "retry_exact" &&
    diffRecovery.retryChangeSetId !== null;
  const isApproved =
    current !== null && roleBrain.latestApprovedVersionId === current.id;
  const approvalBadgeVariant = isApproved
    ? ("success" as const)
    : ("secondary" as const);
  const generationError = (() => {
    switch (roleBrain.generation?.errorCode) {
      case "configuration_unavailable":
        return t("generation.errors.configuration");
      case "provider_authentication_failed":
        return t("generation.errors.authentication");
      case "provider_credits_exhausted":
        return t("generation.errors.credits");
      case "provider_incomplete":
        return t("generation.errors.incomplete");
      case "provider_permission_denied":
        return t("generation.errors.permission");
      case "provider_rate_limited":
        return t("generation.errors.rateLimited");
      case "provider_timeout":
        return t("generation.errors.timeout");
      case "provider_refused":
        return t("generation.errors.refused");
      case "provider_unavailable":
        return t("generation.errors.unavailable");
      case "provider_unknown_failure":
        return t("generation.errors.unknown");
      case "role_brain_output_invalid":
      case "role_brain_evidence_invalid":
        return t("generation.errors.invalidOutput");
      case "stale_superseded":
        return t("generation.errors.superseded");
      case "claim_lease_expired":
        return t("generation.errors.expired");
      default:
        return t("generation.errors.provider");
    }
  })();
  const generationRequestError =
    generationState.status !== "error"
      ? null
      : generationState.code === "conflict"
        ? t("generation.requestErrors.conflict")
        : generationState.code === "not_found"
          ? t("generation.requestErrors.not_found")
          : generationState.code === "transcript_not_found"
            ? t("generation.requestErrors.transcript_not_found")
            : t("generation.requestErrors.unavailable");
  const reviewState =
    editState.status === "error"
      ? editState
      : approvalState.status === "error"
        ? approvalState
        : null;
  const reviewError =
    reviewState === null
      ? null
      : reviewState.code === "conflict"
        ? t("review.errors.conflict")
        : reviewState.code === "invalid"
          ? t("review.errors.invalid")
          : reviewState.code === "not_found"
            ? t("review.errors.notFound")
            : t("review.errors.unavailable");
  const diffState =
    diffRequestState.status === "error"
      ? diffRequestState
      : diffRetryState.status === "error"
        ? diffRetryState
        : diffDecisionState.status === "error"
          ? diffDecisionState
          : diffApplyState.status === "error"
            ? diffApplyState
            : null;
  const diffActionError =
    diffState === null ? null : t(`diff.errors.${diffState.code}`);
  const diffFailed =
    diffRecovery.action !== "retry_exhausted" &&
    (changeSet?.status === "failed" || changeSet?.status === "dead_lettered");
  const diffProviderError = (() => {
    switch (changeSet?.errorCode) {
      case "configuration_unavailable":
        return t("diff.providerErrors.configuration");
      case "provider_authentication_failed":
        return t("diff.providerErrors.authentication");
      case "provider_credits_exhausted":
        return t("diff.providerErrors.credits");
      case "provider_incomplete":
        return t("diff.providerErrors.incomplete");
      case "provider_permission_denied":
        return t("diff.providerErrors.permission");
      case "provider_rate_limited":
        return t("diff.providerErrors.rateLimited");
      case "provider_unavailable":
        return t("diff.providerErrors.unavailable");
      case "provider_unknown_failure":
        return t("diff.providerErrors.unknown");
      default:
        return t("diff.providerErrors.provider");
    }
  })();
  const diffStale = changeSet?.status === "stale";
  const allDiffProposalsDecided =
    changeSet?.status === "reviewable" &&
    changeSet.proposals.every((proposal) => proposal.decision !== "pending");
  const editSnapshot =
    current === null
      ? "[]"
      : snapshotJson(current.items, editingSection, editedItems);

  const bandState = evaluateSeniorityBandDraft(bandDraft);
  const editingBand = editingSection === "seniority";
  // Editing the Seniority section posts the band as drafted; any other section posts the
  // band the version already has, so a section edit never changes it.
  const bandJson = JSON.stringify(
    editingBand
      ? bandState.status === "complete"
        ? bandState.band
        : null
      : roleBrain.seniorityBand,
  );
  const bandBlocksSave = editingBand && bandState.status === "invalid";

  function beginEdit(section: RoleBrainSectionId) {
    if (current === null) return;
    setBandDraft(seniorityBandDraftOf(roleBrain.seniorityBand));
    setEditedItems(
      current.items
        .filter((item) => item.section === section)
        .sort((left, right) => left.ordinal - right.ordinal)
        .map(editableItem),
    );
    setEditingSection(section);
  }

  function updateEditedItem(
    localKey: string,
    patch: Partial<
      Pick<EditableItem, "displayText" | "evidenceExemptionReason">
    >,
  ) {
    setEditedItems((items) =>
      items.map((item) =>
        item.localKey === localKey
          ? Object.freeze({ ...item, ...patch })
          : item,
      ),
    );
  }

  return (
    <Card id="role-brain" size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>
          {current === null
            ? t("emptyDescription")
            : isApproved
              ? t("approvedDescription")
              : t("draftDescription")}
        </CardDescription>
        {current !== null ? (
          <CardAction className="flex items-center gap-2">
            <Badge variant={approvalBadgeVariant}>
              {isApproved
                ? t("approvedBadge", { version: current.versionNumber })
                : t("draftVersionBadge", { version: current.versionNumber })}
            </Badge>
            {!isApproved && !readOnly ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setApprovalOpen(true)}
              >
                <CheckCircle2Icon aria-hidden="true" />
                {t("approve")}
              </Button>
            ) : null}
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {generationActive ? (
          <Alert>
            <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
            <AlertTitle>{t("generation.processingTitle")}</AlertTitle>
            <AlertDescription>
              {t("generation.processingDescription")}
            </AlertDescription>
          </Alert>
        ) : null}
        {generationFailed ? (
          <Alert variant="destructive">
            <AlertTitle>
              {roleBrain.generation?.status === "dead_lettered"
                ? t("generation.deadLetteredTitle")
                : t("generation.failedTitle")}
            </AlertTitle>
            <AlertDescription>
              {roleBrain.generation?.status === "dead_lettered"
                ? t("generation.deadLetteredDescription")
                : generationError}
            </AlertDescription>
          </Alert>
        ) : null}
        {generationState.status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>{t("generation.requestFailedTitle")}</AlertTitle>
            <AlertDescription>{generationRequestError}</AlertDescription>
          </Alert>
        ) : null}
        {reviewError !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{t("review.failedTitle")}</AlertTitle>
            <AlertDescription>{reviewError}</AlertDescription>
          </Alert>
        ) : null}
        {diffActive ? (
          <Alert>
            <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
            <AlertTitle>{t("diff.processingTitle")}</AlertTitle>
            <AlertDescription>
              {t("diff.processingDescription")}
            </AlertDescription>
          </Alert>
        ) : null}
        {diffFailed ? (
          <Alert variant="destructive">
            <AlertTitle>{t("diff.failedTitle")}</AlertTitle>
            <AlertDescription>{diffProviderError}</AlertDescription>
          </Alert>
        ) : null}
        {diffStale ? (
          <Alert>
            <AlertTitle>{t("diff.staleTitle")}</AlertTitle>
            <AlertDescription>{t("diff.staleDescription")}</AlertDescription>
          </Alert>
        ) : null}
        {diffRecovery.action === "retry_exhausted" ? (
          <Alert variant="destructive">
            <AlertTitle>{t("diff.recovery.exhaustedTitle")}</AlertTitle>
            <AlertDescription>
              {t("diff.recovery.exhaustedDescription", {
                attempt: diffRecovery.attemptNumber ?? 6,
              })}
            </AlertDescription>
          </Alert>
        ) : null}
        {diffActionError !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{t("diff.actionFailedTitle")}</AlertTitle>
            <AlertDescription>{diffActionError}</AlertDescription>
          </Alert>
        ) : null}

        {changeSet?.status === "reviewable" ? (
          <section
            aria-labelledby="role-brain-weekly-diff-title"
            className="flex flex-col gap-3 rounded-lg border p-3"
          >
            <div>
              <h2
                id="role-brain-weekly-diff-title"
                className="font-heading type-card-title font-semibold"
              >
                {t("diff.title")}
              </h2>
              <p className="text-muted-foreground">{t("diff.description")}</p>
            </div>
            {changeSet.proposals.length === 0 ? (
              <p className="text-muted-foreground">{t("diff.noChanges")}</p>
            ) : (
              <ol className="flex flex-col gap-3">
                {changeSet.proposals.map((proposal) => {
                  const proposedItem =
                    proposal.proposedDisplayText ??
                    proposal.beforeDisplayText ??
                    t("diff.removedItem");
                  return (
                    <li
                      key={proposal.proposalId}
                      className="flex flex-col gap-2 rounded-md border p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">
                          {proposal.operation === "add" ? (
                            <PlusIcon aria-hidden="true" />
                          ) : proposal.operation === "change" ? (
                            <PencilIcon aria-hidden="true" />
                          ) : (
                            <Trash2Icon aria-hidden="true" />
                          )}
                          {t(`diff.operations.${proposal.operation}`)}
                        </Badge>
                        <Badge variant="secondary">
                          {t(`sections.${proposal.section}`)}
                        </Badge>
                        <Badge
                          variant={diffDecisionBadgeVariant(proposal.decision)}
                        >
                          {t(`diff.decisions.${proposal.decision}`)}
                        </Badge>
                      </div>
                      {proposal.beforeDisplayText !== null ? (
                        <p className="text-muted-foreground line-through">
                          <span className="sr-only">{t("diff.before")}</span>
                          {proposal.beforeDisplayText}
                        </p>
                      ) : null}
                      {proposal.proposedDisplayText !== null ? (
                        <p>
                          <span className="sr-only">{t("diff.after")}</span>
                          {proposal.proposedDisplayText}
                        </p>
                      ) : null}
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex">
                          {proposal.evidence.map((evidence) => (
                            <EvidenceButton
                              key={evidence.lineId}
                              evidence={evidence}
                              item={proposedItem}
                            />
                          ))}
                        </span>
                        {proposal.decision === "pending" && !readOnly ? (
                          <div className="flex gap-2">
                            {diffDecisionOptions.map((decision) => (
                              <form key={decision} action={diffDecisionAction}>
                                <input
                                  type="hidden"
                                  name="roleId"
                                  value={roleId}
                                />
                                <input
                                  type="hidden"
                                  name="changeSetId"
                                  value={changeSet.changeSetId}
                                />
                                <input
                                  type="hidden"
                                  name="proposalId"
                                  value={proposal.proposalId}
                                />
                                <input
                                  type="hidden"
                                  name="decision"
                                  value={decision}
                                />
                                <input
                                  type="hidden"
                                  name="expectedLockVersion"
                                  value={changeSet.lockVersion}
                                />
                                <Button
                                  type="submit"
                                  size="sm"
                                  variant={diffDecisionButtonVariant(decision)}
                                  disabled={diffDecisionPending}
                                >
                                  {decision === acceptedDiffDecision
                                    ? t("diff.accept")
                                    : t("diff.reject")}
                                </Button>
                              </form>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {readOnly ? null : (
              <form action={diffApplyAction}>
                <input type="hidden" name="roleId" value={roleId} />
                <input
                  type="hidden"
                  name="changeSetId"
                  value={changeSet.changeSetId}
                />
                <input
                  type="hidden"
                  name="expectedLockVersion"
                  value={changeSet.lockVersion}
                />
                <Button
                  type="submit"
                  disabled={!allDiffProposalsDecided || diffApplyPending}
                >
                  <CheckCircle2Icon aria-hidden="true" />
                  {diffApplyPending ? t("diff.applying") : t("diff.apply")}
                </Button>
              </form>
            )}
          </section>
        ) : null}

        {current === null ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SparklesIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            {roleBrainSectionIds.map((section, index) => {
              const items = current.items
                .filter((item) => item.section === section)
                .sort((left, right) => left.ordinal - right.ordinal);
              const sectionLabel = t(`sections.${section}`);
              return (
                <div key={section} className="flex flex-col gap-3">
                  {index > 0 ? <Separator /> : null}
                  <section className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-heading type-card-title font-semibold">
                        {sectionLabel}
                      </h2>
                      <div className="flex items-center gap-1">
                        <Badge variant="outline">
                          {t(`coverage.${current.coverage[section]}`)}
                        </Badge>
                        {readOnly ? null : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("editSection", {
                              section: sectionLabel,
                            })}
                            onClick={() => beginEdit(section)}
                          >
                            <PencilIcon aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {items.length === 0 ? (
                      <p className="text-muted-foreground">{t("notCovered")}</p>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {items.map((item) => (
                          <li key={item.id} className="flex items-start gap-1">
                            <span className="min-w-0 flex-1">
                              {item.displayText}
                              {item.evidence.length === 0 &&
                              item.evidenceExemptionReason !== null ? (
                                <span className="mt-1 block text-muted-foreground">
                                  {t("review.exemptionSummary", {
                                    reason: item.evidenceExemptionReason,
                                  })}
                                </span>
                              ) : null}
                            </span>
                            <span className="flex shrink-0">
                              {item.evidence.map((evidence) => (
                                <EvidenceButton
                                  key={evidence.lineId}
                                  evidence={evidence}
                                  item={item.displayText}
                                />
                              ))}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {section === "seniority" &&
                    !(readOnly && roleBrain.seniorityBand === null) ? (
                      <SeniorityBandSummary band={roleBrain.seniorityBand} />
                    ) : null}
                  </section>
                </div>
              );
            })}
            <p className="text-muted-foreground">
              <CheckCircle2Icon
                className="mr-1 inline size-4"
                aria-hidden="true"
              />
              {t("generatedAt", {
                date: format.dateTime(new Date(current.createdAt), "shortDate"),
              })}
            </p>
          </>
        )}
      </CardContent>
      {latestTranscriptId !== null && current === null && !readOnly ? (
        <CardFooter className="flex-col items-start gap-2">
          <form action={generationAction}>
            <input type="hidden" name="roleId" value={roleId} />
            <input
              type="hidden"
              name="transcriptId"
              value={latestTranscriptId}
            />
            <input
              type="hidden"
              name="idempotencyKey"
              value={generationIdempotencyKey}
            />
            <Button type="submit" disabled={!canRequest || generationPending}>
              {generationFailed ? (
                <RefreshCwIcon aria-hidden="true" />
              ) : (
                <SparklesIcon aria-hidden="true" />
              )}
              {generationPending
                ? t("generation.queueing")
                : generationFailed
                  ? t("generation.retry")
                  : t("generation.extract")}
            </Button>
          </form>
          <p className="text-muted-foreground">{t("generation.help")}</p>
        </CardFooter>
      ) : null}
      {current !== null ? (
        <CardFooter className="flex-col items-start gap-2">
          {canRequestDiff ? (
            <form action={diffRequestAction}>
              <input type="hidden" name="roleId" value={roleId} />
              <input
                type="hidden"
                name="transcriptId"
                value={diffRecovery.latestTranscriptId ?? ""}
              />
              <input
                type="hidden"
                name="expectedCurrentVersionId"
                value={current.id}
              />
              <input
                type="hidden"
                name="expectedLockVersion"
                value={roleBrain.diff.brainLockVersion}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={diffIdempotencyKey}
              />
              <Button type="submit" disabled={diffRequestPending}>
                <RefreshCwIcon aria-hidden="true" />
                {diffRequestPending ? t("diff.queueing") : t("diff.compare")}
              </Button>
            </form>
          ) : null}
          {canRetryDiff ? (
            <form action={diffRetryAction}>
              <input type="hidden" name="roleId" value={roleId} />
              <input
                type="hidden"
                name="predecessorChangeSetId"
                value={diffRecovery.retryChangeSetId ?? ""}
              />
              <input
                type="hidden"
                name="expectedCurrentVersionId"
                value={current.id}
              />
              <input
                type="hidden"
                name="expectedLockVersion"
                value={roleBrain.diff.brainLockVersion}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={diffIdempotencyKey}
              />
              <Button type="submit" disabled={diffRetryPending}>
                <RefreshCwIcon aria-hidden="true" />
                {diffRetryPending
                  ? t("diff.recovery.retrying")
                  : t("diff.recovery.retry")}
              </Button>
            </form>
          ) : null}
          {canRequestDiff ? (
            <p className="text-muted-foreground">
              {diffRecovery.action === "fresh_obsolete_base"
                ? t("diff.recovery.obsoleteBase")
                : t("diff.help")}
            </p>
          ) : null}
          {canRetryDiff ? (
            <p className="text-muted-foreground">
              {t("diff.recovery.retryHelp", {
                attempt: (diffRecovery.attemptNumber ?? 0) + 1,
              })}
            </p>
          ) : null}
          <p className="text-muted-foreground">
            {isApproved ? t("versionNote") : t("approveHelp")}
          </p>
        </CardFooter>
      ) : null}

      {current !== null ? (
        <Dialog
          open={editingSection !== null && editState.status !== "success"}
          onOpenChange={(open) => {
            if (!open && !editPending) setEditingSection(null);
          }}
        >
          <DialogContent
            className="sm:max-w-xl"
            closeDisabled={editPending}
            closeLabel={t("review.editDialog.close")}
          >
            <form action={editAction} className="contents">
              <DialogHeader>
                <DialogTitle>
                  {editingSection === null
                    ? t("review.editDialog.titleFallback")
                    : t("review.editDialog.title", {
                        section: t(`sections.${editingSection}`),
                      })}
                </DialogTitle>
                <DialogDescription>
                  {t("review.editDialog.description")}
                </DialogDescription>
              </DialogHeader>
              <input type="hidden" name="roleId" value={roleId} />
              <input
                type="hidden"
                name="expectedCurrentVersionId"
                value={current.id}
              />
              <input
                type="hidden"
                name="expectedLockVersion"
                value={roleBrain.lockVersion}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={reviewIdempotencyKey}
              />
              <input type="hidden" name="snapshot" value={editSnapshot} />
              <input type="hidden" name="seniorityBand" value={bandJson} />
              {editState.status === "error" ? (
                <Alert variant="destructive">
                  <AlertTitle>{t("review.failedTitle")}</AlertTitle>
                  <AlertDescription>{reviewError}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-col gap-4">
                {editedItems.length === 0 ? (
                  <p className="text-muted-foreground">
                    {t("review.editDialog.empty")}
                  </p>
                ) : null}
                {editedItems.map((item, index) => {
                  const inputId = `role-brain-item-${item.localKey}`;
                  const exemptionId = `role-brain-exemption-${item.localKey}`;
                  return (
                    <div
                      key={item.localKey}
                      className="flex flex-col gap-2 rounded-lg border p-3"
                    >
                      <div className="flex items-end gap-2">
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <Label htmlFor={inputId}>
                            {t("review.editDialog.itemLabel", {
                              number: index + 1,
                            })}
                          </Label>
                          <Input
                            id={inputId}
                            required
                            maxLength={5_000}
                            value={item.displayText}
                            onChange={(event) =>
                              updateEditedItem(item.localKey, {
                                displayText: event.target.value,
                              })
                            }
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("review.editDialog.removeItem", {
                            number: index + 1,
                          })}
                          onClick={() =>
                            setEditedItems((items) =>
                              items.filter(
                                (candidate) =>
                                  candidate.localKey !== item.localKey,
                              ),
                            )
                          }
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </div>
                      {item.evidenceLineIds.length > 0 ? (
                        <p className="text-muted-foreground">
                          {t("review.editDialog.evidencePreserved", {
                            count: item.evidenceLineIds.length,
                          })}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <Label htmlFor={exemptionId}>
                            {t("review.editDialog.exemptionLabel")}
                          </Label>
                          <Textarea
                            id={exemptionId}
                            required
                            maxLength={500}
                            placeholder={t(
                              "review.editDialog.exemptionPlaceholder",
                            )}
                            value={item.evidenceExemptionReason}
                            onChange={(event) =>
                              updateEditedItem(item.localKey, {
                                evidenceExemptionReason: event.target.value,
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() => {
                    newItemCount.current += 1;
                    setEditedItems((items) => [
                      ...items,
                      Object.freeze({
                        displayText: "",
                        evidenceExemptionReason: "",
                        evidenceLineIds: Object.freeze([]),
                        localKey: `new-${newItemCount.current}`,
                        sourceItemId: null,
                      }),
                    ]);
                  }}
                >
                  <PlusIcon aria-hidden="true" />
                  {t("review.editDialog.addItem")}
                </Button>
                {editingBand ? (
                  <SeniorityBandFields
                    draft={bandDraft}
                    onChange={setBandDraft}
                    state={bandState}
                  />
                ) : null}
              </div>
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("cancelEdit")}
                </DialogClose>
                <Button type="submit" disabled={editPending || bandBlocksSave}>
                  {editPending ? t("review.saving") : t("saveSection")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {current !== null ? (
        <Dialog
          open={approvalOpen && approvalState.status !== "success"}
          onOpenChange={(open) => {
            if (!approvalPending) setApprovalOpen(open);
          }}
        >
          <DialogContent
            closeDisabled={approvalPending}
            closeLabel={t("approvalDialog.close")}
          >
            <form action={approvalAction} className="contents">
              <DialogHeader>
                <DialogTitle>{t("approvalDialog.title")}</DialogTitle>
                <DialogDescription>
                  {t("approvalDialog.description", {
                    version: current.versionNumber,
                  })}
                </DialogDescription>
              </DialogHeader>
              <input type="hidden" name="roleId" value={roleId} />
              <input
                type="hidden"
                name="expectedCurrentVersionId"
                value={current.id}
              />
              <input
                type="hidden"
                name="expectedLockVersion"
                value={roleBrain.lockVersion}
              />
              {approvalState.status === "error" ? (
                <Alert variant="destructive">
                  <AlertTitle>{t("review.failedTitle")}</AlertTitle>
                  <AlertDescription>{reviewError}</AlertDescription>
                </Alert>
              ) : null}
              <p className="text-muted-foreground">{t("approveHelp")}</p>
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("approvalDialog.cancel")}
                </DialogClose>
                <Button type="submit" disabled={approvalPending}>
                  {approvalPending
                    ? t("review.approving")
                    : t("approvalDialog.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}
