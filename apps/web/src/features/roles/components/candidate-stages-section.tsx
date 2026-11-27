import { CircleAlertIcon, UsersRoundIcon } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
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
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CandidateStagesData } from "@/features/roles/candidate-stages-data";
import {
  candidateStageCopyKey,
  type CandidateStageRowView,
} from "@/features/roles/candidate-stages-view-model";

import { CandidateStageControls } from "./candidate-stage-controls";

const stageBadgeVariants = {
  hired: "success",
  interviewing: "info",
  introduced: "secondary",
  offer: "success",
  offer_declined: "secondary",
  rejected_by_client: "destructive",
  scheduled: "info",
} as const satisfies Record<
  CandidateStageRowView["currentState"],
  "destructive" | "info" | "secondary" | "success"
>;

export type CandidateStagesSectionProps = Readonly<{
  roleId: string;
  data: Exclude<CandidateStagesData, { status: "not_found" }>;
  /** Each candidacy's latest kept cal.com booking; empty when none is known. */
  bookings?: Readonly<
    Record<string, Readonly<{ startAt: string; cancelled: boolean }>>
  >;
}>;

/**
 * Candidates at or past the introduction, and what a Member can record next
 * for each: the next stage and the outcomes the pipeline allows from there. A
 * recorded outcome is final and shows a caption instead. It reads the live
 * candidacy state, as does the pipeline table below it.
 */
export function CandidateStagesSection({
  roleId,
  data,
  bookings = {},
}: CandidateStagesSectionProps) {
  const t = useTranslations("Product.Role.candidates.progress");
  const states = useTranslations("Product.Role.candidates.states");
  const format = useFormatter();

  return (
    <Card aria-labelledby="candidate-stages-title" role="region">
      <CardHeader>
        <CardTitle id="candidate-stages-title">{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {data.status === "unavailable" ? (
          <Alert role="status">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("unavailableTitle")}</AlertTitle>
            <AlertDescription>{t("unavailableDescription")}</AlertDescription>
          </Alert>
        ) : data.view.rows.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersRoundIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table scrollRegionLabel={t("scrollRegionLabel")}>
            <TableCaption className="sr-only">{t("caption")}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.candidate")}</TableHead>
                <TableHead>{t("columns.stage")}</TableHead>
                <TableHead>{t("columns.since")}</TableHead>
                <TableHead>{t("columns.action")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.view.rows.map((row) => (
                <TableRow key={row.candidacyId}>
                  <TableCell className="font-medium whitespace-normal">
                    {row.fullName}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={stageBadgeVariants[row.currentState]}>
                        {states(candidateStageCopyKey[row.currentState])}
                      </Badge>
                      <MeetingNote booking={bookings[row.candidacyId]} />
                    </div>
                  </TableCell>
                  <TableCell>
                    {format.dateTime(new Date(row.stateSince), "shortDateTime")}
                  </TableCell>
                  <TableCell>
                    {row.outcomeKey !== null ? (
                      <span className="type-caption text-muted-foreground">
                        {t(`outcome.${row.outcomeKey}`)}
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-start gap-2">
                        {row.nextStates.map((nextState, index) => (
                          <CandidateStageControls
                            // The first control is the next stage; it keeps
                            // its instance, and its saved confirmation, as the
                            // row advances.
                            key={index === 0 ? row.candidacyId : nextState}
                            roleId={roleId}
                            candidacyId={row.candidacyId}
                            fullName={row.fullName}
                            expectedLockVersion={row.lockVersion}
                            nextState={nextState}
                          />
                        ))}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function MeetingNote({
  booking,
}: Readonly<{
  booking: Readonly<{ startAt: string; cancelled: boolean }> | undefined;
}>) {
  const t = useTranslations("Product.Role.candidates.progress");
  const format = useFormatter();
  if (booking === undefined) return null;
  return booking.cancelled ? (
    <Badge variant="warning" data-calcom-meeting="cancelled">
      {t("meetingCancelled")}
    </Badge>
  ) : (
    <span
      className="type-caption text-muted-foreground"
      data-calcom-meeting="booked"
    >
      {t("meetingAt", {
        date: format.dateTime(new Date(booking.startAt), "shortDateTime"),
      })}
    </span>
  );
}

/** The section's Suspense fallback while the live read is in flight. */
export function CandidateStagesSkeleton() {
  const t = useTranslations("Product.Role.candidates.progress");

  return (
    <section aria-busy="true" aria-label={t("title")}>
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {[0, 1].map((row) => (
            <Skeleton
              aria-hidden="true"
              className="h-10 w-full motion-reduce:animate-none"
              key={row}
            />
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
