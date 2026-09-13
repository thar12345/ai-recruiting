import { useFormatter, useTranslations } from "next-intl";

import type { SourcingRunResultEvaluation } from "@provena/contracts/browser";

import { Badge } from "@/components/ui/badge";
import type { SourcingEnrichmentView } from "@/features/roles/sourcing-results/sourcing-results-state";

type BadgeVariant = "info" | "secondary" | "success" | "warning";

function stateVariant(state: SourcingEnrichmentView["state"]): BadgeVariant {
  switch (state) {
    case "loaded":
      return "success";
    case "pending":
    case "calling":
      return "info";
    case "unknown":
    case "failed":
    case "identity_mismatch":
      return "warning";
    default:
      return "secondary";
  }
}

type Stage2FailureSubCode = NonNullable<
  SourcingEnrichmentView["stage2FailureSubCode"]
>;

/** Closed sub-codes grouped into the causes a Member can act on. */
function stage2FailureFamily(
  code: Stage2FailureSubCode,
): "database" | "evidence" | "output" | "provider" {
  if (code === "database_validation_refused") return "database";
  if (code.startsWith("sourcing_scoring_output_")) return "output";
  if (code.startsWith("sourcing_scoring_")) return "evidence";
  return "provider";
}

const explainedReasons = new Set<SourcingEnrichmentView["requestReason"]>([
  "not_latest",
  "policy_unavailable",
  "replacement_exhausted",
  "run_active",
]);

/** Which evidence produced the accepted score; unscored rows show nothing. */
export function SourcingEvidenceStageBadge({
  evaluation,
}: Readonly<{ evaluation: SourcingRunResultEvaluation }>) {
  const t = useTranslations("Product.Role.sourcing.surface.enrichment.stage");
  if (evaluation.outcome !== "available") return null;
  const enriched = evaluation.evidenceStage === 2;
  return (
    <Badge
      data-evidence-stage={evaluation.evidenceStage}
      variant={enriched ? "info" : "secondary"}
    >
      {enriched ? t("enriched") : t("search")}
    </Badge>
  );
}

/** Persisted enrichment and rescoring state, labelled in words, never colour alone. */
export function SourcingEnrichmentStatus({
  enrichment,
}: Readonly<{ enrichment: SourcingEnrichmentView | null }>) {
  const t = useTranslations("Product.Role.sourcing.surface.enrichment");
  if (enrichment === null) return null;
  const requested = enrichment.state !== "not_requested";
  const explained =
    enrichment.request === null &&
    explainedReasons.has(enrichment.requestReason);
  if (!requested && !explained) return null;
  return (
    <div
      className="flex flex-col gap-1 rounded-md border p-3 text-sm"
      data-enrichment-state={enrichment.state}
      data-slot="sourcing-result-enrichment"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="type-label">{t("stateLabel")}</p>
        <Badge variant={stateVariant(enrichment.state)}>
          {t(`states.${enrichment.state}`)}
        </Badge>
      </div>
      {requested && enrichment.source !== null ? (
        <p className="type-caption text-muted-foreground">
          {t(`sources.${enrichment.source}`)}
        </p>
      ) : null}
      {requested && enrichment.generation !== null ? (
        <p className="type-caption text-muted-foreground">
          {t("attempt", { generation: enrichment.generation })}
        </p>
      ) : null}
      {requested ? (
        <p className="type-caption text-muted-foreground">
          {t(`stage2.${enrichment.stage2Status}`)}
        </p>
      ) : null}
      {requested &&
      enrichment.stage2Status === "failed" &&
      enrichment.stage2FailureSubCode !== null ? (
        <p
          className="type-caption text-muted-foreground"
          data-stage2-failure-sub-code={enrichment.stage2FailureSubCode}
        >
          {t(
            `stage2Failure.${stage2FailureFamily(enrichment.stage2FailureSubCode)}`,
          )}
        </p>
      ) : null}
      {explained ? (
        <p className="type-caption text-muted-foreground">
          {t(
            `unavailable.${enrichment.requestReason as "not_latest" | "policy_unavailable" | "replacement_exhausted" | "run_active"}`,
          )}
        </p>
      ) : null}
    </div>
  );
}

/** Enriched summary, skills and identity-free GitHub totals from Stage 2. */
export function SourcingEnrichedEvidence({
  enrichment,
  headingLevel,
  idPrefix,
}: Readonly<{
  enrichment: SourcingEnrichmentView | null;
  headingLevel: 3 | 4;
  idPrefix: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.surface.enrichment");
  const format = useFormatter();
  const profile = enrichment?.enrichedProfile ?? null;
  if (profile === null) return null;
  const headingId = `${idPrefix}-enriched-evidence`;
  const Heading = headingLevel === 3 ? "h3" : "h4";
  const devPlatform = profile.devPlatform;
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-md border p-3"
      data-slot="sourcing-enriched-evidence"
    >
      <Heading className="font-semibold" id={headingId}>
        {t("evidence.title")}
      </Heading>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="type-label">{t("evidence.summary")}</dt>
          <dd className="text-sm">
            {profile.profileSummary.value ?? t("evidence.notRecorded")}
          </dd>
        </div>
        <div>
          <dt className="type-label">{t("evidence.skills")}</dt>
          <dd className="text-sm">
            {profile.skills.values.length === 0 ? (
              t("evidence.skillsUnavailable")
            ) : (
              <ul className="flex flex-wrap gap-1">
                {profile.skills.values.slice(0, 20).map((skill) => (
                  <li key={skill}>
                    <Badge variant="secondary">{skill}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="type-label">{t("evidence.github")}</dt>
          {devPlatform === null ? (
            <dd className="text-sm text-muted-foreground">
              {t("evidence.githubNotRequested")}
            </dd>
          ) : devPlatform.availability === "absent" ? (
            <dd className="text-sm text-muted-foreground">
              {t("evidence.githubAbsent")}
            </dd>
          ) : (
            <>
              {devPlatform.repositoryCount === null ||
              devPlatform.totalStars === null ? null : (
                <dd className="text-sm">
                  {t("evidence.githubValue", {
                    repositories: devPlatform.repositoryCount,
                    stars: devPlatform.totalStars,
                  })}
                </dd>
              )}
              {devPlatform.primaryLanguages.length === 0 ? null : (
                <dd className="text-sm">
                  {t("evidence.githubLanguages", {
                    languages: format.list(devPlatform.primaryLanguages, {
                      type: "conjunction",
                    }),
                  })}
                </dd>
              )}
              {devPlatform.lastPushedOn === null ? null : (
                <dd className="type-caption text-muted-foreground">
                  {t("evidence.githubLastPush", {
                    date: format.dateTime(
                      new Date(`${devPlatform.lastPushedOn}T00:00:00.000Z`),
                      "shortDate",
                    ),
                  })}
                </dd>
              )}
            </>
          )}
        </div>
      </dl>
    </section>
  );
}
