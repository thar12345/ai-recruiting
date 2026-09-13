import type { ReactNode } from "react";
import type {
  StrategyWorkspaceSnapshot,
  StrategyWorkspaceUnavailableReason,
} from "@provena/application";
import { strategyRetrievalWarnings } from "@provena/domain";
import {
  AlertCircleIcon,
  CircleDashedIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  StrategyGenerationControls,
  type StrategyGenerationIntent,
} from "@/features/roles/strategy/strategy-generation-controls";
import { StrategyExecutionPanel } from "@/features/roles/strategy/strategy-execution-panel";
import type { StrategyExecutionPanelState } from "@/features/roles/strategy/strategy-execution-state";
import { StrategyReviewControls } from "@/features/roles/strategy/strategy-review-controls";

const versionHeadingId = "sourcing-strategy-title";

const stateMessageKeys = Object.freeze({
  approved: "approved",
  changed_unreviewed: "changedUnreviewed",
  conflict: "conflict",
  failed: "failed",
  generated_unreviewed: "generatedUnreviewed",
  not_started: "notStarted",
  processing: "processing",
  queued: "queued",
  retrying: "retrying",
  stale: "stale",
  unavailable: "unavailable",
} as const satisfies Record<StrategyWorkspaceSnapshot["state"], string>);

/** States in which an upstream-current version can be regenerated in place. */
const regenerationReviewStates: ReadonlySet<
  StrategyWorkspaceSnapshot["state"]
> = new Set(["approved", "changed_unreviewed", "generated_unreviewed"]);

const latestPromptMessageKeys = Object.freeze({
  contract_superseded: Object.freeze({
    description: "latestPrompt.contractSupersededDescription",
    title: "latestPrompt.contractSupersededTitle",
  }),
  prompt_superseded: Object.freeze({
    description: "latestPrompt.promptSupersededDescription",
    title: "latestPrompt.promptSupersededTitle",
  }),
} as const satisfies Record<
  NonNullable<StrategyWorkspaceSnapshot["regenerationReason"]>,
  Readonly<{ description: string; title: string }>
>);

const unavailableMessageKeys = Object.freeze({
  brain_schema_unavailable: Object.freeze({
    description: "unavailable.brainSchemaDescription",
    title: "unavailable.brainSchemaTitle",
  }),
  company_brain_unavailable: Object.freeze({
    description: "unavailable.companyBrainDescription",
    title: "unavailable.companyBrainTitle",
  }),
  prompt_unavailable: Object.freeze({
    description: "unavailable.promptDescription",
    title: "unavailable.promptTitle",
  }),
  role_brain_not_approved: Object.freeze({
    description: "unavailable.roleBrainDescription",
    title: "unavailable.roleBrainTitle",
  }),
  role_or_company_inactive: Object.freeze({
    description: "unavailable.inactiveDescription",
    title: "unavailable.inactiveTitle",
  }),
  strategy_root_missing: Object.freeze({
    description: "unavailable.rootDescription",
    title: "unavailable.rootTitle",
  }),
} as const satisfies Record<
  StrategyWorkspaceUnavailableReason,
  Readonly<{ description: string; title: string }>
>);

const generationStatusMessageKeys = Object.freeze({
  cancelled: "cancelled",
  dead_lettered: "deadLettered",
  failed: "failed",
  pending: "pending",
  processing: "processing",
  succeeded: "succeeded",
} as const satisfies Record<
  NonNullable<StrategyWorkspaceSnapshot["latestGeneration"]>["status"],
  string
>);

const coverageMessageKeys = Object.freeze({
  all_supported: "allSupported",
  all_unknown: "allUnknown",
  partial: "partial",
  unavailable: "unavailable",
} as const satisfies Record<
  StrategyWorkspaceSnapshot["companyBrain"]["coverageState"],
  string
>);

const creationChannelMessageKeys = Object.freeze({
  agent_confirmed: "agentConfirmed",
  brain_generation: "brainGeneration",
  compatibility_review: "compatibilityReview",
  direct_edit: "directEdit",
  expansion_confirmed: "expansionConfirmed",
  feedback_confirmed: "feedbackConfirmed",
} as const satisfies Record<
  NonNullable<
    NonNullable<StrategyWorkspaceSnapshot["currentVersion"]>["creationChannel"]
  >,
  string
>);

type StrategyWorkspaceProps = Readonly<{
  workspace: StrategyWorkspaceSnapshot;
}>;

function stateBadgeVariant(state: StrategyWorkspaceSnapshot["state"]) {
  if (state === "approved") return "success" as const;
  if (state === "failed" || state === "conflict") {
    return "destructive" as const;
  }
  if (
    state === "generated_unreviewed" ||
    state === "changed_unreviewed" ||
    state === "retrying" ||
    state === "stale"
  ) {
    return "warning" as const;
  }
  if (state === "processing") return "info" as const;
  return "secondary" as const;
}

function Identifier({ children }: Readonly<{ children: string }>) {
  return (
    <code className="font-mono type-caption break-all text-foreground">
      {children}
    </code>
  );
}

function DefinitionItem({
  label,
  value,
}: Readonly<{ label: ReactNode; value: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}

function CurrentInputs({ workspace }: StrategyWorkspaceProps) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const roleBrainApproved =
    workspace.roleBrain.currentVersionId !== null &&
    workspace.roleBrain.latestApprovedVersionId ===
      workspace.roleBrain.currentVersionId;

  return (
    <section
      aria-labelledby="strategy-current-inputs-title"
      className="flex flex-col gap-3"
    >
      <h3
        className="font-heading type-card-title font-semibold"
        id="strategy-current-inputs-title"
      >
        {t("inputs.title")}
      </h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DefinitionItem
          label={t("inputs.roleBrainVersion")}
          value={
            workspace.roleBrain.currentVersionId === null ? (
              t("inputs.unavailable")
            ) : (
              <Identifier>{workspace.roleBrain.currentVersionId}</Identifier>
            )
          }
        />
        <DefinitionItem
          label={t("inputs.roleBrainApproval")}
          value={
            roleBrainApproved ? t("inputs.approved") : t("inputs.notApproved")
          }
        />
        <DefinitionItem
          label={t("inputs.companyBrainVersion")}
          value={
            workspace.companyBrain.currentVersionId === null ? (
              t("inputs.unavailable")
            ) : (
              <Identifier>{workspace.companyBrain.currentVersionId}</Identifier>
            )
          }
        />
        <DefinitionItem
          label={t("inputs.companyBrainCoverage")}
          value={t(
            `inputs.coverage.${coverageMessageKeys[workspace.companyBrain.coverageState]}` as const,
          )}
        />
      </dl>
    </section>
  );
}

function StrategyProvenance({ workspace }: StrategyWorkspaceProps) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const format = useFormatter();
  const version = workspace.currentVersion;
  if (version === null) return null;
  const evidenceReferenceCount =
    version.grounding?.entries.reduce(
      (count, entry) => count + entry.sources.length,
      0,
    ) ?? 0;

  return (
    <section
      aria-labelledby="strategy-provenance-title"
      className="flex flex-col gap-3"
    >
      <h3
        className="font-heading type-card-title font-semibold"
        id="strategy-provenance-title"
      >
        {t("metadata.title")}
      </h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {workspace.strategy === null ? null : (
          <DefinitionItem
            label={t("metadata.strategyId")}
            value={<Identifier>{workspace.strategy.id}</Identifier>}
          />
        )}
        <DefinitionItem
          label={t("metadata.versionId")}
          value={<Identifier>{version.id}</Identifier>}
        />
        <DefinitionItem
          label={t("metadata.createdAt")}
          value={format.dateTime(version.createdAt, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        />
        <DefinitionItem
          label={t("metadata.roleBrainVersion")}
          value={<Identifier>{version.roleBrainVersionId}</Identifier>}
        />
        <DefinitionItem
          label={t("metadata.companyBrainVersion")}
          value={
            version.companyBrainVersionId === null ? (
              t("inputs.unavailable")
            ) : (
              <Identifier>{version.companyBrainVersionId}</Identifier>
            )
          }
        />
        {version.creationChannel === null ? null : (
          <DefinitionItem
            label={t("metadata.creationChannel")}
            value={t(
              `metadata.channels.${creationChannelMessageKeys[version.creationChannel]}` as const,
            )}
          />
        )}
        {version.initiatedByMemberId === null ? null : (
          <DefinitionItem
            label={t("metadata.createdBy")}
            value={<Identifier>{version.initiatedByMemberId}</Identifier>}
          />
        )}
        {version.reason === null ? null : (
          <DefinitionItem
            label={t("metadata.changeReason")}
            value={version.reason}
          />
        )}
        {version.grounding === null ? null : (
          <DefinitionItem
            label={t("metadata.grounding")}
            value={t("metadata.groundingReferences", {
              count: evidenceReferenceCount,
            })}
          />
        )}
        {version.aiRun === null ? null : (
          <>
            <DefinitionItem
              label={t("metadata.promptVersion")}
              value={<Identifier>{version.aiRun.promptVersionId}</Identifier>}
            />
            <DefinitionItem
              label={t("metadata.provider")}
              value={version.aiRun.provider}
            />
            <DefinitionItem
              label={t("metadata.model")}
              value={version.aiRun.model}
            />
            <DefinitionItem
              label={t("metadata.tokenUsageLabel")}
              value={
                version.aiRun.usageMeasurementStatus === "unknown"
                  ? t("metadata.tokenUsageUnknown")
                  : t("metadata.tokenUsage", {
                      input: version.aiRun.inputTokenCount,
                      output: version.aiRun.outputTokenCount,
                    })
              }
            />
          </>
        )}
        {workspace.latestApproval === null ? null : (
          <>
            <DefinitionItem
              label={t("metadata.approvedVersion")}
              value={
                <Identifier>{workspace.latestApproval.versionId}</Identifier>
              }
            />
            <DefinitionItem
              label={t("metadata.approvedBy")}
              value={
                <Identifier>
                  {workspace.latestApproval.approvedByMemberId}
                </Identifier>
              }
            />
            <DefinitionItem
              label={t("metadata.approvedAt")}
              value={format.dateTime(workspace.latestApproval.approvedAt, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            />
          </>
        )}
      </dl>
    </section>
  );
}

import { namedStrategyGenerationRefusalCode } from "@/features/roles/strategy/strategy-generation-refusal-reason";

function LatestGeneration({ workspace }: StrategyWorkspaceProps) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const refusalReasons = useTranslations(
    "Product.Role.sourcing.strategy.generationRefusals",
  );
  const refusalReason = (
    refusal: Readonly<{
      errorCode: string;
      validationErrorCode: string | null;
    }>,
  ) => {
    if (refusal.validationErrorCode === null)
      return refusalReasons("provider", { code: refusal.errorCode });
    const named = namedStrategyGenerationRefusalCode(
      refusal.validationErrorCode,
    );
    return named === null
      ? refusalReasons("validation", { code: refusal.validationErrorCode })
      : refusalReasons(`codes.${named}`);
  };
  const format = useFormatter();
  const generation = workspace.latestGeneration;
  if (generation === null) return null;

  return (
    <section
      aria-labelledby="strategy-generation-metadata-title"
      className="flex flex-col gap-3"
    >
      <h3
        className="font-heading type-card-title font-semibold"
        id="strategy-generation-metadata-title"
      >
        {t("generation.title")}
      </h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <DefinitionItem
          label={t("generation.jobId")}
          value={<Identifier>{generation.jobId}</Identifier>}
        />
        <DefinitionItem
          label={t("generation.correlationId")}
          value={<Identifier>{generation.correlationId}</Identifier>}
        />
        <DefinitionItem
          label={t("generation.requestedAt")}
          value={format.dateTime(generation.createdAt, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        />
        <DefinitionItem
          label={t("generation.status")}
          value={t(
            `generation.statuses.${generationStatusMessageKeys[generation.status]}` as const,
          )}
        />
        <DefinitionItem
          label={t("generation.requestAttempt")}
          value={t("generation.requestAttemptValue", {
            attempt: generation.attemptNumber,
          })}
        />
        {generation.startedAt === null ? null : (
          <DefinitionItem
            label={t("generation.startedAt")}
            value={format.dateTime(generation.startedAt, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          />
        )}
        <DefinitionItem
          label={t("generation.executionAttempts")}
          value={t("generation.executionAttemptsValue", {
            count: generation.executionAttemptCount,
          })}
        />
        {generation.completedAt === null ? null : (
          <DefinitionItem
            label={t("generation.completedAt")}
            value={format.dateTime(generation.completedAt, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          />
        )}
        {generation.errorCode === null ? null : (
          <DefinitionItem
            label={t("generation.errorCode")}
            value={<Identifier>{generation.errorCode}</Identifier>}
          />
        )}
        {generation.refusals.length === 0 ? null : (
          <DefinitionItem
            label={t("generation.refusals")}
            value={
              <ul className="flex flex-col gap-1">
                {generation.refusals.map((refusal) => (
                  <li key={refusal.executionAttemptNumber}>
                    {t("generation.refusalAttempt", {
                      attempt: refusal.executionAttemptNumber,
                      reason: refusalReason(refusal),
                    })}
                  </li>
                ))}
              </ul>
            }
          />
        )}
      </dl>
    </section>
  );
}

function UnavailableNotice({
  reason,
}: Readonly<{ reason: StrategyWorkspaceUnavailableReason | null }>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const keys = reason === null ? null : unavailableMessageKeys[reason];
  return (
    <Alert variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>
        {keys === null ? t("unavailable.genericTitle") : t(keys.title)}
      </AlertTitle>
      <AlertDescription>
        {keys === null
          ? t("unavailable.genericDescription")
          : t(keys.description)}
      </AlertDescription>
    </Alert>
  );
}

function WorkspaceNotices({ workspace }: StrategyWorkspaceProps) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const stateKey = stateMessageKeys[workspace.state];
  const generation = workspace.latestGeneration;
  const terminalFailure =
    generation?.status === "failed" || generation?.status === "dead_lettered";

  return (
    <>
      {workspace.state === "unavailable" ? (
        <UnavailableNotice reason={workspace.unavailableReason} />
      ) : null}
      {workspace.state === "queued" ||
      workspace.state === "processing" ||
      workspace.state === "retrying" ? (
        <Alert aria-atomic="true" aria-live="polite" role="status">
          <InfoIcon aria-hidden="true" />
          <AlertTitle>{t(`states.${stateKey}.title`)}</AlertTitle>
          <AlertDescription>
            {t(`states.${stateKey}.description`)}
          </AlertDescription>
        </Alert>
      ) : null}
      {workspace.state === "stale" ? (
        <Alert id="strategy-stale-notice" tabIndex={-1} variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("states.stale.title")}</AlertTitle>
          <AlertDescription>{t("states.stale.description")}</AlertDescription>
        </Alert>
      ) : null}
      {workspace.state === "conflict" ? (
        <Alert variant="destructive">
          <AlertCircleIcon aria-hidden="true" />
          <AlertTitle>{t("states.conflict.title")}</AlertTitle>
          <AlertDescription>
            {t("states.conflict.description")}
          </AlertDescription>
        </Alert>
      ) : null}
      {terminalFailure &&
      (workspace.state === "failed" || workspace.state === "stale") ? (
        <Alert id="strategy-generation-failure" variant="destructive">
          <AlertCircleIcon aria-hidden="true" />
          <AlertTitle>
            {generation.status === "dead_lettered"
              ? t("states.deadLettered.title")
              : t("states.failed.title")}
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-1">
            <span>
              {generation.status === "dead_lettered"
                ? t("states.deadLettered.description")
                : t("states.failed.description")}
            </span>
            {generation.retryEligible ? null : (
              <span>{t("generation.retryUnavailable")}</span>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {workspace.companyBrain.coverageState === "partial" ? (
        <Alert role="note" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("coverage.partialTitle")}</AlertTitle>
          <AlertDescription>
            {t("coverage.partialDescription")}
          </AlertDescription>
        </Alert>
      ) : null}
      {workspace.companyBrain.coverageState === "all_unknown" ? (
        <Alert role="note" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("coverage.unknownTitle")}</AlertTitle>
          <AlertDescription>
            {t("coverage.unknownDescription")}
          </AlertDescription>
        </Alert>
      ) : null}
      {workspace.regenerationReason !== null &&
      regenerationReviewStates.has(workspace.state) ? (
        <Alert id="strategy-latest-prompt-notice" role="note" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertTitle>
            {t(latestPromptMessageKeys[workspace.regenerationReason].title)}
          </AlertTitle>
          <AlertDescription>
            {t(
              latestPromptMessageKeys[workspace.regenerationReason].description,
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {workspace.currentVersion?.schemaVersion === 1 ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("legacy.title")}</AlertTitle>
          <AlertDescription>{t("legacy.description")}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** A visible review warning for an unbounded location rule; never a rejection. */
function RetrievalWarnings({
  executionState,
  workspace,
}: StrategyWorkspaceProps &
  Readonly<{ executionState: StrategyExecutionPanelState }>) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const version = workspace.currentVersion;
  if (
    executionState.status !== "ready" ||
    executionState.locationRuleCoverage === null ||
    version === null ||
    version.content === null ||
    executionState.locationRuleCoverage.strategyVersionId !== version.id
  ) {
    return null;
  }
  const warnings = strategyRetrievalWarnings({
    filters: version.content.filters,
    locationRuleCovered:
      executionState.locationRuleCoverage.locationRuleCovered,
  });
  if (!warnings.includes("strategy_location_rule_uncovered")) return null;
  return (
    <Alert role="note" variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>
        {t("retrievalWarnings.locationRuleUncoveredTitle")}
      </AlertTitle>
      <AlertDescription>
        {t("retrievalWarnings.locationRuleUncoveredDescription")}
      </AlertDescription>
    </Alert>
  );
}

function generationIntent(
  workspace: StrategyWorkspaceSnapshot,
): StrategyGenerationIntent {
  const generation = workspace.latestGeneration;
  const strategy = workspace.strategy;
  const roleBrainVersionId = workspace.roleBrain.currentVersionId;
  const companyBrainVersionId = workspace.companyBrain.currentVersionId;

  if (
    (workspace.state === "queued" ||
      workspace.state === "processing" ||
      workspace.state === "retrying") &&
    generation !== null
  ) {
    return Object.freeze({ jobId: generation.jobId, kind: workspace.state });
  }
  if (
    strategy === null ||
    roleBrainVersionId === null ||
    companyBrainVersionId === null
  ) {
    return Object.freeze({ kind: "none" });
  }

  const common = Object.freeze({
    expectedCompanyBrainVersionId: companyBrainVersionId,
    expectedRoleBrainVersionId: roleBrainVersionId,
    expectedStrategyLockVersion: strategy.lockVersion,
    roleId: workspace.role.id,
  });
  if (
    generation !== null &&
    (generation.status === "failed" || generation.status === "dead_lettered") &&
    generation.retryEligible
  ) {
    const currentVersion = workspace.currentVersion;
    return currentVersion === null
      ? Object.freeze({
          ...common,
          expectedStrategySnapshotChecksum: null,
          expectedStrategyVersionId: null,
          kind: "retry" as const,
          terminalJobId: generation.jobId,
        })
      : Object.freeze({
          ...common,
          expectedStrategySnapshotChecksum: currentVersion.snapshotChecksum,
          expectedStrategyVersionId: currentVersion.id,
          kind: "retry" as const,
          terminalJobId: generation.jobId,
        });
  }
  if (workspace.state === "not_started" && workspace.generationEligible) {
    return Object.freeze({
      ...common,
      expectedStrategyVersionId: null,
      kind: "generate" as const,
    });
  }
  if (
    workspace.state === "stale" &&
    workspace.generationEligible &&
    workspace.currentVersion !== null
  ) {
    return Object.freeze({
      ...common,
      expectedStrategyVersionId: workspace.currentVersion.id,
      kind: "regenerate" as const,
    });
  }
  if (
    workspace.generationEligible &&
    workspace.regenerationReason !== null &&
    workspace.currentVersion !== null &&
    regenerationReviewStates.has(workspace.state)
  ) {
    return Object.freeze({
      ...common,
      expectedStrategyVersionId: workspace.currentVersion.id,
      kind: "regenerate_latest_prompt" as const,
    });
  }
  return Object.freeze({ kind: "none" });
}

type StrategyPanelProps = StrategyWorkspaceProps &
  Readonly<{
    approvalIdempotencyKey?: string;
    compatibilityIdempotencyKey?: string;
    editIdempotencyKey?: string;
    executionState?: StrategyExecutionPanelState;
    initialIdempotencyKey: string;
  }>;

export function StrategyPanel({
  approvalIdempotencyKey,
  compatibilityIdempotencyKey,
  editIdempotencyKey,
  executionState = Object.freeze({ status: "unavailable" }),
  initialIdempotencyKey,
  workspace,
}: StrategyPanelProps) {
  const t = useTranslations("Product.Role.sourcing.strategy");
  const stateKey = stateMessageKeys[workspace.state];
  const version = workspace.currentVersion;
  const intent = generationIntent(workspace);

  return (
    <Card aria-labelledby={versionHeadingId}>
      <CardHeader>
        <CardTitle>
          <h2
            className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            id={versionHeadingId}
            tabIndex={-1}
          >
            {version === null
              ? t("title")
              : t("versionTitle", { version: version.versionNumber })}
          </h2>
        </CardTitle>
        <CardDescription>{t(`states.${stateKey}.description`)}</CardDescription>
        <CardAction>
          <Badge variant={stateBadgeVariant(workspace.state)}>
            {workspace.state === "failed" &&
            workspace.latestGeneration?.status === "dead_lettered"
              ? t("states.deadLettered.label")
              : version?.schemaVersion === 1
                ? t("legacy.label")
                : t(`states.${stateKey}.label`)}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <WorkspaceNotices workspace={workspace} />
        <RetrievalWarnings
          executionState={executionState}
          workspace={workspace}
        />
        <CurrentInputs workspace={workspace} />
        {version === null ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleDashedIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("empty.title")}</EmptyTitle>
              <EmptyDescription>{t("empty.description")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <StrategyProvenance workspace={workspace} />
            <LatestGeneration workspace={workspace} />
            <StrategyReviewControls
              approvalIdempotencyKey={
                approvalIdempotencyKey ?? initialIdempotencyKey
              }
              editIdempotencyKey={editIdempotencyKey ?? initialIdempotencyKey}
              workspace={workspace}
            />
            <StrategyExecutionPanel
              roleId={workspace.role.id}
              idempotencyKey={
                compatibilityIdempotencyKey ?? initialIdempotencyKey
              }
              state={executionState}
            />
          </>
        )}
        {version === null ? <LatestGeneration workspace={workspace} /> : null}
        <StrategyGenerationControls
          contextDescriptionId={
            intent.kind === "retry"
              ? "strategy-generation-failure"
              : intent.kind === "regenerate_latest_prompt"
                ? "strategy-latest-prompt-notice"
                : undefined
          }
          currentVersionId={version?.id ?? null}
          initialIdempotencyKey={initialIdempotencyKey}
          intent={intent}
          versionHeadingId={versionHeadingId}
        />
      </CardContent>
    </Card>
  );
}

export function StrategyPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.strategy");
  return (
    <Card
      aria-busy="true"
      aria-label={t("loading")}
      aria-live="polite"
      role="status"
    >
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("summary")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div className="flex flex-col gap-2" key={index}>
              <Skeleton className="h-3 w-28 motion-reduce:animate-none" />
              <Skeleton className="h-4 w-full motion-reduce:animate-none" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }, (_, index) => (
            <div
              className="flex flex-col gap-3 rounded-lg border p-4"
              key={index}
            >
              <Skeleton className="h-4 w-40 motion-reduce:animate-none" />
              <Skeleton className="h-16 w-full motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
