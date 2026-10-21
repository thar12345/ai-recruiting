"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlertIcon, UserRoundIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { CandidatePipelineState } from "@provena/domain";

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
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import type { RoleCandidatesData } from "@/features/roles/role-candidates-data";
import {
  candidatePipelineStateBadgeVariant,
  candidatePipelineStateCopyKey,
  candidatesHref,
  moreFilterStates,
  primaryFilterStates,
  type CandidateRowView,
} from "@/features/roles/role-candidates-view-model";

const allFilterValue = "all";

export type CandidatesTableProps = Readonly<{
  data: Exclude<RoleCandidatesData, { status: "not_found" }>;
  roleId: string;
}>;

function CompanyRole({ row }: { row: CandidateRowView }) {
  const t = useTranslations("Product.Role.candidates.table");
  const { currentCompanyName: company, currentTitle: title } = row;

  if (company !== null && title !== null) {
    return <>{t("companyRole", { company, role: title })}</>;
  }
  return <>{company ?? title ?? t("unknownCompanyRole")}</>;
}

function TierScore({ row }: { row: CandidateRowView }) {
  const t = useTranslations("Product.Role.candidates");

  if (row.tier === null) {
    return <Badge variant="secondary">{t("table.notScored")}</Badge>;
  }
  return (
    <Badge variant={row.tier === 1 ? "info" : "secondary"}>
      {row.score === null
        ? t("tierOnly", { tier: row.tier })
        : t("tierScore", { score: row.score, tier: row.tier })}
    </Badge>
  );
}

export function CandidatesTable({ data, roleId }: CandidatesTableProps) {
  const t = useTranslations("Product.Role.candidates");
  const states = useTranslations("Product.Role.candidates.states");
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();

  if (data.status === "unavailable") {
    return (
      <Card>
        <CardHeader>
          <CardTitle id="candidates-table-title">{t("table.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Alert role="status">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("table.unavailableTitle")}</AlertTitle>
            <AlertDescription>
              {t("table.unavailableDescription")}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  const { view } = data;
  const stateLabel = (state: CandidatePipelineState) =>
    states(candidatePipelineStateCopyKey[state]);
  const filterLabel = (state: CandidatePipelineState) =>
    t("filters.state", {
      count: view.stateCounts[state],
      state: stateLabel(state),
    });

  function filterTo(state: CandidatePipelineState | null) {
    startNavigation(() => {
      router.push(candidatesHref(roleId, state, 1), { scroll: false });
    });
  }

  const moreItems = [
    { id: "more", label: t("filters.more"), value: null },
    ...moreFilterStates.map((state) => ({
      id: state,
      label: filterLabel(state),
      value: state,
    })),
  ];
  const pressedChip =
    view.activeState === null
      ? allFilterValue
      : (primaryFilterStates as readonly string[]).includes(view.activeState)
        ? view.activeState
        : null;
  const moreActive =
    view.activeState !== null &&
    (moreFilterStates as readonly string[]).includes(view.activeState)
      ? view.activeState
      : null;
  const previousPage = Math.max(1, Math.min(view.page - 1, view.pageCount));
  const nextPage = Math.min(view.page + 1, Math.max(view.pageCount, 1));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label={t("filters.label")}
          value={pressedChip === null ? [] : [pressedChip]}
          spacing={2}
          variant="outline"
          size="sm"
          className="flex-wrap"
          onValueChange={(values) => {
            const next = values.at(-1);
            if (next === undefined || next === pressedChip) return;
            filterTo(
              next === allFilterValue ? null : (next as CandidatePipelineState),
            );
          }}
        >
          <ToggleGroupItem value={allFilterValue}>
            {t("filters.all", { count: view.total })}
          </ToggleGroupItem>
          {primaryFilterStates.map((state) => (
            <ToggleGroupItem key={state} value={state}>
              {filterLabel(state)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <Select
          items={moreItems}
          value={moreActive}
          onValueChange={(value) => {
            if (value) filterTo(value as CandidatePipelineState);
          }}
        >
          <SelectTrigger size="sm" aria-label={t("filters.moreLabel")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {moreItems.map((option) => (
                <SelectItem key={option.id} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <Card
        aria-busy={navigating}
        className="aria-busy:opacity-60 motion-reduce:transition-none"
      >
        <CardHeader>
          <CardTitle id="candidates-table-title">{t("table.title")}</CardTitle>
          <CardDescription>
            {view.activeState === null
              ? t("table.descriptionAll")
              : t("table.descriptionFiltered", {
                  state: stateLabel(view.activeState),
                })}
          </CardDescription>
          <CardAction>
            <Badge variant="secondary">
              {t("table.total", { count: view.total })}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <Table scrollRegionLabel={t("table.scrollRegionLabel")}>
            <TableCaption className="sr-only">
              {t("table.caption")}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.columns.candidate")}</TableHead>
                <TableHead>{t("table.columns.companyRole")}</TableHead>
                <TableHead>{t("table.columns.tier")}</TableHead>
                <TableHead>{t("table.columns.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.rows.length > 0 ? (
                view.rows.map((row) => (
                  <TableRow key={row.candidacyId}>
                    <TableCell className="font-medium whitespace-normal">
                      {row.fullName}
                    </TableCell>
                    <TableCell className="whitespace-normal text-muted-foreground">
                      <CompanyRole row={row} />
                    </TableCell>
                    <TableCell>
                      <TierScore row={row} />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge
                          variant={
                            candidatePipelineStateBadgeVariant[row.state]
                          }
                        >
                          {stateLabel(row.state)}
                        </Badge>
                        {row.linkedinOnly ? (
                          <Badge variant="destructive">
                            {t("delivery.linkedinOnly")}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={4}>
                    <Empty className="border">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <UserRoundIcon aria-hidden="true" />
                        </EmptyMedia>
                        <EmptyTitle>
                          {view.activeState === null
                            ? t("table.emptyAllTitle")
                            : t("table.emptyTitle")}
                        </EmptyTitle>
                        <EmptyDescription>
                          {view.activeState === null
                            ? t("table.emptyAllDescription")
                            : t("table.emptyDescription")}
                        </EmptyDescription>
                      </EmptyHeader>
                      {view.activeState === null ? null : (
                        <EmptyContent>
                          <Button
                            variant="outline"
                            size="sm"
                            nativeButton={false}
                            role="link"
                            render={
                              <Link
                                href={candidatesHref(roleId, null, 1)}
                                prefetch={false}
                                scroll={false}
                              />
                            }
                          >
                            {t("table.clearFilter")}
                          </Button>
                        </EmptyContent>
                      )}
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-3">
          <span className="text-sm text-muted-foreground">
            {t("table.showingOf", {
              count: view.rows.length,
              total: view.filteredTotal,
            })}
          </span>
          {view.pageCount > 1 ? (
            <nav
              aria-label={t("pagination.label")}
              className="flex flex-wrap items-center gap-3"
            >
              <span className="text-sm text-muted-foreground">
                {t("pagination.page", {
                  page: view.page,
                  pages: view.pageCount,
                })}
              </span>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                role="link"
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                render={
                  <Link
                    href={candidatesHref(
                      roleId,
                      view.activeState,
                      previousPage,
                    )}
                    prefetch={false}
                    scroll={false}
                    aria-disabled={view.page <= 1}
                    onClick={(event) => {
                      if (view.page <= 1) event.preventDefault();
                    }}
                  />
                }
              >
                {t("pagination.previous")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                role="link"
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                render={
                  <Link
                    href={candidatesHref(roleId, view.activeState, nextPage)}
                    prefetch={false}
                    scroll={false}
                    aria-disabled={view.page >= view.pageCount}
                    onClick={(event) => {
                      if (view.page >= view.pageCount) event.preventDefault();
                    }}
                  />
                }
              >
                {t("pagination.next")}
              </Button>
            </nav>
          ) : null}
        </CardFooter>
      </Card>
    </>
  );
}
