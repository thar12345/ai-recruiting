import { useTranslations } from "next-intl";
import { BuildingIcon } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  AutonomousSourcingCompaniesView,
  AutonomousSourcingUnidentifiedCompanyView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";

type GroupKey = "identified" | "notIdentified" | "pending";

function Reason({
  reason,
}: Readonly<{
  reason: AutonomousSourcingUnidentifiedCompanyView["reason"];
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const key = reason ?? "unknown";
  return t(`reasons.${key}`);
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
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const headingId = `autonomous-sourcing-companies-${groupKey}`;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2
          className="font-heading type-section-title font-semibold"
          id={headingId}
        >
          {t("groupTitle", { count, group: t(groupKey) })}
        </h2>
        <p className="type-body text-muted-foreground">
          {t(`${groupKey}Hint`)}
        </p>
      </div>
      <div className="rounded-lg border bg-card">{children}</div>
    </section>
  );
}

/**
 * The companies of the latest cycle, read-only: those the provider identified,
 * those it did not (with why), and those still waiting for their lookup.
 */
export function AutonomousSourcingCompanyList({
  companies,
}: Readonly<{ companies: AutonomousSourcingCompaniesView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { identified, pending, truncated, unidentified } = companies;

  if (identified.length + unidentified.length + pending.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BuildingIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("empty.title")}</EmptyTitle>
          <EmptyDescription>{t("empty.description")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {identified.length === 0 ? null : (
        <Group count={identified.length} groupKey="identified">
          <Table
            scrollRegionLabel={t("tableLabel", { group: t("identified") })}
          >
            <TableHeader>
              <TableRow>
                <TableHead>{t("companyColumn")}</TableHead>
                <TableHead>{t("websiteColumn")}</TableHead>
                <TableHead>{t("textColumn")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {identified.map((company) => (
                <TableRow key={company.targetCompanyId}>
                  <TableCell className="font-medium whitespace-normal">
                    {company.name}
                  </TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    {company.domain ?? t("noWebsite")}
                  </TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    {company.sourceText}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Group>
      )}
      {unidentified.length === 0 ? null : (
        <Group count={unidentified.length} groupKey="notIdentified">
          <Table
            scrollRegionLabel={t("tableLabel", { group: t("notIdentified") })}
          >
            <TableHeader>
              <TableRow>
                <TableHead>{t("textColumn")}</TableHead>
                <TableHead>{t("reasonColumn")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {unidentified.map((company) => (
                <TableRow key={company.targetCompanyId}>
                  <TableCell className="font-medium whitespace-normal">
                    {company.sourceText}
                  </TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">
                    <Reason reason={company.reason} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Group>
      )}
      {pending.length === 0 ? null : (
        <Group count={pending.length} groupKey="pending">
          <Table scrollRegionLabel={t("tableLabel", { group: t("pending") })}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("textColumn")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pending.map((company) => (
                <TableRow key={company.targetCompanyId}>
                  <TableCell className="whitespace-normal">
                    {company.sourceText}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Group>
      )}
      {truncated ? (
        <p className="type-body text-muted-foreground">{t("truncated")}</p>
      ) : null}
    </div>
  );
}
