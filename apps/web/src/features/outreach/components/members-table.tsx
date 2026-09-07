"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MembersView } from "../members-view-model";
import { MemberDetail, MemberStatus } from "./members-status";

export function MembersTable({ view }: { view: MembersView }) {
  const t = useTranslations("Product.Outreach.members");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  function pageHref(page: number) {
    const query = new URLSearchParams(searchParams.toString());
    if (page === 1) query.delete("membersPage");
    else query.set("membersPage", String(page));
    return { pathname, search: query.toString() };
  }
  const previousPage = Math.max(1, Math.min(view.page - 1, view.pageCount));
  return (
    <div className="@container/members min-w-0 space-y-3">
      <Table className="block table-fixed @2xl/members:table" role="table">
        <TableCaption className="sr-only">{t("tableCaption")}</TableCaption>
        <TableHeader
          className="sr-only @2xl/members:not-sr-only @2xl/members:table-header-group"
          role="rowgroup"
        >
          <TableRow role="row">
            <TableHead scope="col" role="columnheader" className="w-1/3">
              {t("columns.candidate")}
            </TableHead>
            <TableHead scope="col" role="columnheader">
              {t("columns.status")}
            </TableHead>
            <TableHead
              scope="col"
              role="columnheader"
              className="hidden @2xl/members:table-cell"
            >
              {t("columns.detail")}
            </TableHead>
            <TableHead scope="col" role="columnheader">
              {t("columns.whatNow")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          className="block @2xl/members:table-row-group"
          role="rowgroup"
        >
          {view.rows.map((member) => (
            <TableRow
              key={member.id}
              data-membership-id={member.id}
              role="row"
              className="block py-3 motion-reduce:transition-none @2xl/members:table-row @2xl/members:py-0"
            >
              <TableCell
                role="cell"
                className="block min-w-0 break-words whitespace-normal @2xl/members:table-cell"
              >
                <p className="font-medium">{member.fullName}</p>
                {member.title !== null || member.company !== null ? (
                  <p className="type-caption text-muted-foreground">
                    {member.title !== null && member.company !== null
                      ? t("candidateMeta", {
                          title: member.title,
                          company: member.company,
                        })
                      : (member.title ?? member.company)}
                  </p>
                ) : null}
              </TableCell>
              <TableCell
                role="cell"
                className="block min-w-0 space-y-2 break-words whitespace-normal @2xl/members:table-cell"
              >
                <MemberStatus member={member} />
                <div className="@2xl/members:hidden">
                  <MemberDetail member={member} />
                </div>
              </TableCell>
              <TableCell
                role="cell"
                className="hidden min-w-0 break-words whitespace-normal @2xl/members:table-cell"
              >
                <MemberDetail member={member} />
              </TableCell>
              <TableCell
                role="cell"
                className="block whitespace-normal @2xl/members:table-cell"
              >
                <span className="sr-only @2xl/members:hidden">
                  {t("columns.whatNow")}
                </span>
                <span className="text-muted-foreground">{t("noAction")}</span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {view.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-muted-foreground">
          {t("emptyPage")}
        </p>
      ) : null}
      <nav
        aria-label={t("paginationLabel")}
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <p className="type-caption text-muted-foreground">
          {t("page", {
            page: view.page,
            pages: Math.max(1, view.pageCount),
            total: view.total,
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            role="link"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            render={
              <Link
                href={pageHref(previousPage)}
                prefetch={false}
                scroll={false}
                aria-disabled={view.page <= 1}
                onClick={(event) => {
                  if (view.page <= 1) event.preventDefault();
                }}
              />
            }
          >
            {t("previousPage")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            role="link"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            render={
              <Link
                href={pageHref(view.page + 1)}
                prefetch={false}
                scroll={false}
                aria-disabled={view.page >= view.pageCount}
                onClick={(event) => {
                  if (view.page >= view.pageCount) event.preventDefault();
                }}
              />
            }
          >
            {t("nextPage")}
          </Button>
        </div>
      </nav>
    </div>
  );
}
