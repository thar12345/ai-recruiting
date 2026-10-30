import type {
  CompanyBrainFailureKind,
  CompanyBrainResearchView,
  CompanyBrainSectionSnapshot,
  CompanyBrainView,
} from "@provena/application";
import {
  companyBrainSections,
  type CompanyBrainSection,
} from "@provena/domain";
import { InfoIcon, LoaderCircleIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import type { CompanyBrainPanelState } from "@/features/company-brain/company-brain-data";
import { CompanyBrainRecoveryControls } from "@/features/company-brain/company-brain-recovery-controls";
import { CompanyBrainEditor } from "@/features/company-brain/components/company-brain-editor";

const sectionMessageKeys = Object.freeze({
  competitor: "competitors",
  customers_and_business_model: "customersBusinessModel",
  technology_and_engineering: "technologyEngineering",
  growth_and_momentum: "growthMomentum",
  founders_and_team: "foundersTeam",
  selling_point: "sellPoints",
  stage_and_funding: "stageFunding",
  talent_source: "talentPool",
  what_they_do: "whatTheyDo",
} as const satisfies Record<CompanyBrainSection, string>);

const failureMessageKeys = Object.freeze({
  authentication: "authentication",
  configuration: "configuration",
  credits: "credits",
  delivery: "delivery",
  exhausted: "exhausted",
  permission: "permission",
  refused: "refused",
  unknown: "unknown",
  validation: "validation",
} as const satisfies Record<CompanyBrainFailureKind, string>);

function originKey(section: CompanyBrainSectionSnapshot) {
  if (section.provenance === "cpl_edited") return "cplEdited" as const;
  if (section.provenance === "mixed") return "mixed" as const;
  if (section.provenance === "legacy_unverified") return "legacy" as const;
  return "machineResearched" as const;
}

function researchIsActive(research: CompanyBrainResearchView) {
  return (
    research.state === "pending" ||
    research.state === "processing" ||
    research.state === "retrying"
  );
}

function ResearchNotice({
  research,
  initialResearch = false,
}: {
  research: CompanyBrainResearchView;
  initialResearch?: boolean;
}) {
  const format = useFormatter();
  const t = useTranslations("Product.Company.brain");
  if (research.state === "idle") return null;

  const title = initialResearch
    ? t("research.preparing.title")
    : t(`research.states.${research.state}.title`);
  let description = initialResearch
    ? t("research.preparing.description")
    : t(`research.states.${research.state}.description`);
  if (
    (research.state === "failed" || research.state === "dead_lettered") &&
    research.failureKind !== null
  ) {
    description = t(
      `research.failures.${failureMessageKeys[research.failureKind]}`,
    );
  }

  return (
    <Alert
      role={researchIsActive(research) ? "status" : "alert"}
      variant={
        research.state === "failed" || research.state === "dead_lettered"
          ? "destructive"
          : "default"
      }
    >
      {researchIsActive(research) ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="motion-safe:animate-spin"
        />
      ) : (
        <InfoIcon />
      )}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <span>{description}</span>
        {research.submittedAt === null ? null : (
          <span className="type-caption text-muted-foreground">
            {t("research.submitted", {
              date: format.dateTime(research.submittedAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </span>
        )}
        {research.lastAttemptAt === null ? null : (
          <span className="type-caption text-muted-foreground">
            {t("research.lastAttempt", {
              date: format.dateTime(research.lastAttemptAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}

function ItemSources({
  item,
  sectionLabel,
}: {
  item: CompanyBrainSectionSnapshot["items"][number];
  sectionLabel: string;
}) {
  const t = useTranslations("Product.Company.brain");
  if (item.sources.length === 0) return null;
  return (
    <div
      aria-label={t("sources.label", { section: sectionLabel })}
      className="mt-1 flex flex-col gap-1"
      role="group"
    >
      {item.sources.map((source) => (
        <a
          className="text-link type-caption break-words underline-offset-4 hover:underline"
          href={source.url}
          key={source.sourceId}
          rel="noreferrer noopener"
          target="_blank"
        >
          {source.publisher === null
            ? source.title
            : t("sources.named", {
                publisher: source.publisher,
                title: source.title,
              })}
        </a>
      ))}
    </div>
  );
}

function BrainSection({
  section,
  unavailable = false,
}: {
  section: CompanyBrainSectionSnapshot;
  unavailable?: boolean;
}) {
  const format = useFormatter();
  const t = useTranslations("Product.Company.brain");
  const label = t(`sections.${sectionMessageKeys[section.section]}`);

  return (
    <section
      aria-labelledby={`company-brain-${section.section}`}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="type-section-title font-semibold"
          id={`company-brain-${section.section}`}
        >
          {label}
        </h2>
        <Badge variant="outline">
          {unavailable
            ? t("origins.unavailable")
            : t(`origins.${originKey(section)}`)}
        </Badge>
      </div>
      {section.coverage === "unknown" ? (
        <p className="text-muted-foreground">{t("unknown")}</p>
      ) : (
        <ul
          aria-label={t("factsLabel", { section: label })}
          className="flex list-disc flex-col gap-3 pl-5"
        >
          {section.items.map((item) => (
            <li className="break-words whitespace-pre-line" key={item.itemId}>
              <p>{item.text}</p>
              <ItemSources item={item} sectionLabel={label} />
            </li>
          ))}
        </ul>
      )}
      {section.researchedAt === null ? null : (
        <p className="type-caption text-muted-foreground">
          {t("researched", {
            date: format.dateTime(section.researchedAt, {
              dateStyle: "medium",
            }),
          })}
        </p>
      )}
    </section>
  );
}

function unavailableSections(): readonly CompanyBrainSectionSnapshot[] {
  return Object.freeze(
    companyBrainSections.map((section) =>
      Object.freeze({
        coverage: "unknown" as const,
        items: Object.freeze([]),
        provenance: "legacy_unverified" as const,
        researchedAt: null,
        section,
      }),
    ),
  );
}

function CompanyBrainContent({
  companySlug,
  view,
}: {
  companySlug: string;
  view: CompanyBrainView;
}) {
  const format = useFormatter();
  const t = useTranslations("Product.Company.brain");
  const sections =
    view.content.state === "absent"
      ? unavailableSections()
      : view.content.sections;
  const visibleSections = sections.filter(
    (section) => section.section !== "talent_source",
  );
  if (view.content.state === "absent" && researchIsActive(view.research)) {
    return (
      <>
        <ResearchNotice research={view.research} initialResearch />
        <div
          role="region"
          aria-label={t("research.preparing.sections")}
          aria-busy="true"
          className="flex flex-col gap-6"
        >
          {visibleSections.map((section) => (
            <div
              key={section.section}
              aria-hidden="true"
              className="flex flex-col gap-3"
            >
              <p className="type-section-title font-semibold">
                {t(`sections.${sectionMessageKeys[section.section]}`)}
              </p>
              <Skeleton className="h-4 w-full motion-reduce:animate-none" />
              <Skeleton className="h-4 w-3/4 motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </>
    );
  }
  const canRefresh =
    view.content.state !== "absent" &&
    (view.refresh.state === "due" ||
      view.refresh.state === "legacy_available" ||
      view.refresh.state === "retryable");
  return (
    <>
      <ResearchNotice research={view.research} />
      {view.content.state === "absent" &&
      view.research.state === "not_started" ? (
        <CompanyBrainRecoveryControls
          companyId={view.companyId}
          companySlug={companySlug}
          kind="start"
        />
      ) : null}
      {view.content.state === "absent" &&
      (view.research.state === "failed" ||
        view.research.state === "dead_lettered") &&
      view.brainId !== null &&
      view.lockVersion !== null &&
      view.research.jobId !== null ? (
        <CompanyBrainRecoveryControls
          companyId={view.companyId}
          companySlug={companySlug}
          expectedLockVersion={view.lockVersion}
          expectedTerminalJobId={view.research.jobId}
          kind="retry"
        />
      ) : null}
      {view.content.state === "legacy_unverified" ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>{t("legacy.title")}</AlertTitle>
          <AlertDescription>{t("legacy.description")}</AlertDescription>
        </Alert>
      ) : null}
      {view.content.state === "empty" ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>{t("empty.title")}</AlertTitle>
          <AlertDescription>{t("empty.description")}</AlertDescription>
        </Alert>
      ) : null}
      {view.content.state === "absent" ? null : (
        <div className="flex flex-col items-start gap-2">
          <p className="type-caption text-muted-foreground">
            {view.refresh.state === "not_due" && view.refresh.dueAt !== null
              ? t("research.refresh.notDue", {
                  date: format.dateTime(view.refresh.dueAt, {
                    dateStyle: "medium",
                  }),
                })
              : t(`research.refresh.states.${view.refresh.state}`)}
          </p>
          {canRefresh ? (
            <CompanyBrainRecoveryControls
              companyId={view.companyId}
              companySlug={companySlug}
              expectedCurrentVersionId={view.content.versionId}
              expectedLockVersion={view.lockVersion ?? 0}
              expectedTerminalRefreshJobId={view.refresh.terminalJobId}
              kind="refresh"
            />
          ) : null}
        </div>
      )}
      {view.content.state === "absent" ? null : (
        <CompanyBrainEditor
          companyId={view.companyId}
          companySlug={companySlug}
          expectedCurrentVersionId={view.content.versionId}
          expectedLockVersion={view.lockVersion ?? 0}
          key={view.content.versionId}
          sections={view.content.sections}
        />
      )}
      <div className="flex flex-col gap-3">
        {visibleSections.map((section, index) => (
          <div className="flex flex-col gap-3" key={section.section}>
            {index === 0 ? null : <Separator />}
            <BrainSection
              section={section}
              unavailable={view.content.state === "absent"}
            />
          </div>
        ))}
      </div>
    </>
  );
}

export function CompanyBrainPanel({
  companySlug,
  state,
}: {
  companySlug: string;
  state: CompanyBrainPanelState;
}) {
  const t = useTranslations("Product.Company.brain");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6">
        {state.status === "unavailable" ? (
          <Alert variant="destructive">
            <InfoIcon />
            <AlertTitle>{t("unavailable.title")}</AlertTitle>
            <AlertDescription>{t("unavailable.description")}</AlertDescription>
          </Alert>
        ) : (
          <CompanyBrainContent companySlug={companySlug} view={state.view} />
        )}
      </CardContent>
    </Card>
  );
}

export function CompanyBrainPanelSkeleton() {
  const t = useTranslations("Product.Company.brain");
  return (
    <Card aria-label={t("loading")}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6">
        {companyBrainSections
          .filter((section) => section !== "talent_source")
          .map((section) => (
            <div className="flex flex-col gap-2" key={section}>
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
      </CardContent>
    </Card>
  );
}
