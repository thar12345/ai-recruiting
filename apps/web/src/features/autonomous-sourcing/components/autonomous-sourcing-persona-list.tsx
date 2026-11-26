import { SearchIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type {
  AutonomousSourcingPersonaView,
  AutonomousSourcingReadyCompanyView,
  AutonomousSourcingSearchesCompanyView,
  AutonomousSourcingSearchesView,
  AutonomousSourcingSkippedCompanyView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-searches-state";

type GroupKey = "ready" | "waiting" | "skipped" | "notReached";

function CompanyHeading({
  company,
}: Readonly<{ company: AutonomousSourcingSearchesCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches");
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 className="font-heading type-card-title font-semibold">
        {company.name}
      </h3>
      <span className="type-body text-muted-foreground">
        {company.domain ?? t("noWebsite")}
      </span>
      <Badge variant="outline">
        {t(`sourceGroups.${company.sourceGroup}`)}
      </Badge>
    </div>
  );
}

/**
 * The persona as plain sentences: who is looked for at the company, where, with
 * how much experience and how long in the role, then why, and which version it
 * is. Nothing here changes a persona; a change would be a new version.
 */
function PersonaSentences({
  company,
  persona,
}: Readonly<{
  company: AutonomousSourcingReadyCompanyView;
  persona: AutonomousSourcingPersonaView;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches.persona");
  const format = useFormatter();
  const ending =
    persona.experienceMaxYears === null
      ? "open"
      : persona.experienceMaxYears === persona.experienceMinYears
        ? "same"
        : "range";

  return (
    <div className="flex flex-col gap-1">
      <p className="type-reading">
        {t("employment", {
          company: company.name,
          employment: persona.employment,
        })}
      </p>
      <p className="type-reading">
        {t("titles", {
          count: persona.titles.length,
          titles: format.list(persona.titles, { type: "disjunction" }),
        })}
      </p>
      <p className="type-reading">
        {t("locations", {
          count: persona.locations.length,
          locations: format.list(persona.locations, { type: "disjunction" }),
        })}
      </p>
      <p className="type-reading">
        {t("experience", {
          ending,
          max: persona.experienceMaxYears ?? 0,
          min: persona.experienceMinYears,
        })}
      </p>
      <p className="type-reading">
        {t("tenure", { months: persona.minTenureMonths })}
      </p>
      {persona.education === null ? null : (
        <p className="type-reading">
          {t("education", { education: persona.education })}
        </p>
      )}
      <p className="type-body text-muted-foreground">
        {t("rationale", { rationale: persona.rationale })}
      </p>
    </div>
  );
}

function VersionLine({
  company,
}: Readonly<{ company: AutonomousSourcingReadyCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches.version");
  const { persona } = company;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="type-body text-muted-foreground">
        {t("line", {
          date: new Date(persona.writtenAt),
          origin: persona.origin,
          version: persona.versionNumber,
        })}
      </p>
      {!company.reused ? null : (
        <p className="type-body text-muted-foreground">
          {company.reusedFromCycle === null
            ? t("reusedEarlier")
            : t("reusedFromCycle", { cycle: company.reusedFromCycle })}
        </p>
      )}
    </div>
  );
}

function Group({
  children,
  count,
  groupKey,
}: Readonly<{
  children: React.ReactNode;
  count: number;
  groupKey: GroupKey;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches");
  const headingId = `autonomous-sourcing-searches-${groupKey}`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2
          className="font-heading type-section-title font-semibold"
          id={headingId}
        >
          {t("groupTitle", { count, group: t(`groups.${groupKey}`) })}
        </h2>
        <p className="type-body text-muted-foreground">
          {t(`groups.${groupKey}Hint`)}
        </p>
      </div>
      <ul className="flex flex-col gap-3">{children}</ul>
    </section>
  );
}

function Item({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      {children}
    </li>
  );
}

function SkippedReason({
  company,
}: Readonly<{ company: AutonomousSourcingSkippedCompanyView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches");
  return (
    <p className="type-body text-muted-foreground">
      {t(`skipReasons.${company.reason}`)}
    </p>
  );
}

/**
 * The personas of the latest cycle, read-only: those written, those still being
 * written, those skipped with why, and those the cycle never reached. An empty
 * page says which of "no cycle yet", "not available" or "no companies" it is.
 */
export function AutonomousSourcingPersonaList({
  view,
}: Readonly<{ view: AutonomousSourcingSearchesView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.searches");
  const { emptyKey, notReached, ready, skipped, truncated, waiting } = view;

  const intro = (
    <p className="type-body text-muted-foreground">{t("description")}</p>
  );
  const note = view.promptAvailable ? null : (
    <p className="type-body text-muted-foreground">{t("promptOff")}</p>
  );

  if (emptyKey !== null) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        {note}
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t(`empty.${emptyKey}.title`)}</EmptyTitle>
            <EmptyDescription>
              {t(`empty.${emptyKey}.description`)}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {intro}
      {note}
      {ready.length === 0 ? null : (
        <Group count={ready.length} groupKey="ready">
          {ready.map((company) => (
            <Item key={company.cyclePersonaId}>
              <CompanyHeading company={company} />
              <PersonaSentences company={company} persona={company.persona} />
              <VersionLine company={company} />
            </Item>
          ))}
        </Group>
      )}
      {waiting.length === 0 ? null : (
        <Group count={waiting.length} groupKey="waiting">
          {waiting.map((company) => (
            <Item key={company.cyclePersonaId}>
              <CompanyHeading company={company} />
            </Item>
          ))}
        </Group>
      )}
      {skipped.length === 0 ? null : (
        <Group count={skipped.length} groupKey="skipped">
          {skipped.map((company) => (
            <Item key={company.cyclePersonaId}>
              <CompanyHeading company={company} />
              <SkippedReason company={company} />
            </Item>
          ))}
        </Group>
      )}
      {notReached.length === 0 ? null : (
        <Group count={notReached.length} groupKey="notReached">
          {notReached.map((company) => (
            <Item key={company.cyclePersonaId}>
              <CompanyHeading company={company} />
            </Item>
          ))}
        </Group>
      )}
      {truncated ? (
        <p className="type-body text-muted-foreground">{t("truncated")}</p>
      ) : null}
    </div>
  );
}
