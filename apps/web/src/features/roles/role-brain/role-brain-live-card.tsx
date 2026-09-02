"use client";

import { useActionState, useEffect, useRef } from "react";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  Link2Icon,
  LoaderCircleIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";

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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { requestRoleBrainGenerationAction } from "@/features/roles/role-brain/generation-actions";
import { idleRoleBrainGenerationActionState } from "@/features/roles/role-brain/generation-action-state";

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

type RoleBrainEvidenceView = Readonly<{
  lineId: string;
  lineNumber: number;
  speakerLabel: string | null;
  text: string;
}>;

export type RoleBrainLiveView = Readonly<{
  currentVersion: Readonly<{
    coverage: Readonly<Record<RoleBrainSectionId, "covered" | "not_covered">>;
    createdAt: string;
    id: string;
    items: readonly Readonly<{
      displayText: string;
      evidence: readonly RoleBrainEvidenceView[];
      id: string;
      ordinal: number;
      originKind: "ai_extracted" | "human_authored";
      section: RoleBrainSectionId;
      stableKey: string;
    }>[];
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
}>;

type RoleBrainLiveCardProps = Readonly<{
  generationIdempotencyKey: string;
  latestTranscriptId: string | null;
  roleBrain: RoleBrainLiveView;
  roleId: string;
}>;

const terminalFailureStates = new Set(["cancelled", "dead_lettered", "failed"]);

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
  generationIdempotencyKey,
  latestTranscriptId,
  roleBrain,
  roleId,
}: RoleBrainLiveCardProps) {
  const t = useTranslations("Product.Role.overview.brain");
  const format = useFormatter();
  const router = useRouter();
  const pollCount = useRef(0);
  const [actionState, action, pending] = useActionState(
    requestRoleBrainGenerationAction,
    idleRoleBrainGenerationActionState,
  );
  const generationActive =
    roleBrain.generation?.status === "pending" ||
    roleBrain.generation?.status === "processing";

  useEffect(() => {
    if (actionState.status === "success") router.refresh();
  }, [actionState, router]);

  useEffect(() => {
    if (!generationActive) {
      pollCount.current = 0;
      return;
    }
    const timer = setInterval(() => {
      pollCount.current += 1;
      if (pollCount.current <= 60) router.refresh();
      else clearInterval(timer);
    }, 2_000);
    return () => clearInterval(timer);
  }, [generationActive, router]);

  const current = roleBrain.currentVersion;
  const generationFailed =
    roleBrain.generation !== null &&
    terminalFailureStates.has(roleBrain.generation.status);
  const canRequest =
    latestTranscriptId !== null && !generationActive && current === null;
  const isApproved =
    current !== null && roleBrain.latestApprovedVersionId === current.id;
  const approvalBadgeVariant = isApproved
    ? ("success" as const)
    : ("secondary" as const);
  const generationError = (() => {
    switch (roleBrain.generation?.errorCode) {
      case "configuration_unavailable":
        return t("generation.errors.configuration");
      case "provider_rate_limited":
        return t("generation.errors.rateLimited");
      case "provider_timeout":
        return t("generation.errors.timeout");
      case "provider_refused":
        return t("generation.errors.refused");
      case "role_brain_output_invalid":
      case "role_brain_evidence_invalid":
        return t("generation.errors.invalidOutput");
      default:
        return t("generation.errors.provider");
    }
  })();
  const requestError =
    actionState.status !== "error"
      ? null
      : actionState.code === "conflict"
        ? t("generation.requestErrors.conflict")
        : actionState.code === "not_found"
          ? t("generation.requestErrors.not_found")
          : actionState.code === "transcript_not_found"
            ? t("generation.requestErrors.transcript_not_found")
            : t("generation.requestErrors.unavailable");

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
          <CardAction>
            <Badge variant={approvalBadgeVariant}>
              {isApproved
                ? t("approvedBadge", { version: current.versionNumber })
                : t("draftVersionBadge", { version: current.versionNumber })}
            </Badge>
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
        {actionState.status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>{t("generation.requestFailedTitle")}</AlertTitle>
            <AlertDescription>{requestError}</AlertDescription>
          </Alert>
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
              return (
                <div key={section} className="flex flex-col gap-3">
                  {index > 0 ? <Separator /> : null}
                  <section className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-heading type-card-title font-semibold">
                        {t(`sections.${section}`)}
                      </h2>
                      <Badge variant="outline">
                        {t(`coverage.${current.coverage[section]}`)}
                      </Badge>
                    </div>
                    {items.length === 0 ? (
                      <p className="text-muted-foreground">{t("notCovered")}</p>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {items.map((item) => (
                          <li key={item.id} className="flex items-start gap-1">
                            <span className="min-w-0 flex-1">
                              {item.displayText}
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
      {latestTranscriptId !== null && current === null ? (
        <CardFooter className="flex-col items-start gap-2">
          <form action={action}>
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
            <Button type="submit" disabled={!canRequest || pending}>
              {generationFailed ? (
                <RefreshCwIcon aria-hidden="true" />
              ) : (
                <SparklesIcon aria-hidden="true" />
              )}
              {pending
                ? t("generation.queueing")
                : generationFailed
                  ? t("generation.retry")
                  : t("generation.extract")}
            </Button>
          </form>
          <p className="text-muted-foreground">{t("generation.help")}</p>
        </CardFooter>
      ) : null}
    </Card>
  );
}
