"use client";

import type { ComponentProps } from "react";

import { CircleAlertIcon, ExternalLinkIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import type { CandidateReviewProfile } from "@provena/application";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  candidateHeaderFromRow,
  type CandidateDetailView,
  type CandidateHistoryActor,
  type CandidateSheetHeader,
} from "@/features/roles/candidate-detail-view-model";
import { personInitials } from "@/features/roles/candidate-card-view-model";
import { CandidateFoundBy } from "@/features/roles/components/candidate-found-by";
import { CandidatePipelineSteps } from "@/features/roles/components/candidate-pipeline-steps";
import { CandidateTierBadge } from "@/features/roles/components/candidate-tier-badge";
import {
  CandidateEducation,
  CandidateExperience,
} from "@/features/roles/components/candidate-review/candidate-profile-card";
import { useCandidateDetail } from "@/features/roles/components/use-candidate-detail";
import {
  candidatePipelineStateBadgeVariant,
  candidatePipelineStateCopyKey,
  type CandidateFoundByView,
  type CandidateRowView,
} from "@/features/roles/role-candidates-view-model";
import { cn } from "@/lib/utils";

const actorCopyKey = {
  external_user: "externalUser",
  person: "person",
  provider: "provider",
  system: "system",
} as const;

function SheetBadges({ header }: Readonly<{ header: CandidateSheetHeader }>) {
  const t = useTranslations("Product.Role.candidates");
  const states = useTranslations("Product.Role.candidates.states");

  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      <Badge variant={candidatePipelineStateBadgeVariant[header.state]}>
        {states(candidatePipelineStateCopyKey[header.state])}
      </Badge>
      <CandidateTierBadge score={header.score} tier={header.tier} />
      {header.linkedinOnly ? (
        <Badge variant="destructive">{t("delivery.linkedinOnly")}</Badge>
      ) : null}
    </div>
  );
}

function SheetFoundBy({
  foundBy,
  linkFoundBy,
  roleId,
}: Readonly<{
  foundBy: CandidateFoundByView;
  linkFoundBy: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.candidates.foundBy");

  return (
    <dl className="flex flex-wrap gap-x-1.5 pt-1 type-caption text-muted-foreground">
      <dt>{t("column")}</dt>
      <dd className="min-w-0 break-words">
        <CandidateFoundBy
          foundBy={foundBy}
          linkFoundBy={linkFoundBy}
          roleId={roleId}
        />
      </dd>
    </dl>
  );
}

function SheetIdentity({
  header,
  linkFoundBy,
  profile,
  roleId,
}: Readonly<{
  header: CandidateSheetHeader | null;
  linkFoundBy: boolean;
  profile: CandidateReviewProfile | null;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.candidates");
  const detail = useTranslations("Product.Role.candidates.detail");
  const sourcing = useTranslations("Product.Role.sourcing");
  const card = useTranslations("Product.Role.sourcing.candidateCard");

  if (header === null) {
    return (
      <SheetHeader className="p-4 pr-12">
        <SheetTitle>{detail("title")}</SheetTitle>
      </SheetHeader>
    );
  }
  const { currentCompanyName: company, currentTitle: title } = header;
  const companyRole =
    company !== null && title !== null
      ? t("table.companyRole", { company, role: title })
      : (company ?? title ?? t("table.unknownCompanyRole"));
  const linkedinUrl = profile?.linkedinUrl ?? null;

  return (
    <SheetHeader className="p-4 pr-12">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar size="lg">
          <AvatarImage
            alt=""
            referrerPolicy="no-referrer"
            src={profile?.photoUrl ?? undefined}
          />
          <AvatarFallback>{personInitials(header.fullName)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <SheetTitle className="min-w-0 break-words">
              {header.fullName}
            </SheetTitle>
            {linkedinUrl === null ? null : (
              <a
                aria-label={sourcing("results.linkedinLink", {
                  name: header.fullName,
                })}
                className={cn(
                  buttonVariants({ size: "sm", variant: "outline" }),
                  "shrink-0",
                )}
                href={linkedinUrl}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLinkIcon aria-hidden="true" />
                {card("linkedin")}
              </a>
            )}
          </div>
          <SheetDescription className="break-words">
            {header.headline ?? companyRole}
          </SheetDescription>
          {profile === null || profile.location === null ? null : (
            <p className="type-caption break-words text-muted-foreground">
              {profile.location}
            </p>
          )}
          <SheetBadges header={header} />
          <SheetFoundBy
            foundBy={header.foundBy}
            linkFoundBy={linkFoundBy}
            roleId={roleId}
          />
        </div>
      </div>
    </SheetHeader>
  );
}

function actorLabel(
  actor: CandidateHistoryActor,
  t: ReturnType<typeof useTranslations<"Product.Role.candidates.detail">>,
): string {
  if (actor.kind === "member") {
    return actor.name ?? t("history.actor.member");
  }
  return t(`history.actor.${actorCopyKey[actor.kind]}`);
}

function PipelineSection({ view }: Readonly<{ view: CandidateDetailView }>) {
  const t = useTranslations("Product.Role.candidates.detail");
  const states = useTranslations("Product.Role.candidates.states");
  const format = useFormatter();

  return (
    <section className="space-y-3">
      <h3 className="type-section-title">{t("pipeline.title")}</h3>
      <p className="text-sm text-muted-foreground">
        {t("pipeline.since", {
          date: format.dateTime(view.stateSince, "shortDateTime"),
          state: states(candidatePipelineStateCopyKey[view.header.state]),
        })}
      </p>
      <CandidatePipelineSteps steps={view.steps} />
    </section>
  );
}

function HistorySection({ view }: Readonly<{ view: CandidateDetailView }>) {
  const t = useTranslations("Product.Role.candidates.detail");
  const states = useTranslations("Product.Role.candidates.states");
  const format = useFormatter();

  return (
    <section className="space-y-2">
      <h3 className="type-section-title">{t("history.title")}</h3>
      <ul className="space-y-1.5 text-muted-foreground">
        {view.history.map((item) => (
          <li className="break-words" key={item.sequenceNumber}>
            {t.rich("history.line", {
              actor: actorLabel(item.actor, t),
              date: format.dateTime(item.occurredAt, "shortDateTime"),
              emphasis: (chunks) => (
                <span className="font-medium text-foreground">{chunks}</span>
              ),
              state: states(candidatePipelineStateCopyKey[item.state]),
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProfileSections({ view }: Readonly<{ view: CandidateDetailView }>) {
  const card = useTranslations("Product.Role.sourcing.candidateCard");

  if (view.profile === null) {
    return (
      <section className="space-y-2">
        <h3 className="type-section-title">{card("experience")}</h3>
        <p className="text-sm text-muted-foreground">
          {card("profileUnavailable")}
        </p>
      </section>
    );
  }
  return (
    <>
      <CandidateExperience
        asOfUtc={view.asOfUtc}
        headingLevel="h3"
        profile={view.profile}
      />
      <CandidateEducation headingLevel="h3" profile={view.profile} />
    </>
  );
}

function LoadingBody() {
  const t = useTranslations("Product.Role.candidates.detail");

  return (
    <>
      <p className="sr-only" role="status">
        {t("loading")}
      </p>
      <div aria-hidden="true" className="space-y-6">
        <div className="space-y-3">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-28 w-full" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-12 w-full" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    </>
  );
}

export type CandidateDetailSheetProps = Readonly<{
  /** The chosen candidate; kept while the sheet closes so its content stays
   * for the exit animation. */
  candidacyId: string | null;
  /** Where focus goes when the sheet closes. */
  finalFocus?: ComponentProps<typeof SheetContent>["finalFocus"];
  /** Whether the chat that found the candidate is a link; see CandidateFoundBy. */
  linkFoundBy: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  roleId: string;
  /** The candidate's row on the page, which draws the header while the detail
   * loads; null when the candidate is not on the page. */
  row: CandidateRowView | null;
}>;

/**
 * PRO-469. The Candidates tab's slide-over for one candidate: the saved
 * profile as the Sourcing card draws it and where the candidacy stands in the
 * pipeline. It reads the detail route when it opens, and is read-only.
 */
export function CandidateDetailSheet({
  candidacyId,
  finalFocus,
  linkFoundBy,
  onOpenChange,
  open,
  roleId,
  row,
}: CandidateDetailSheetProps) {
  const t = useTranslations("Product.Role.candidates.detail");
  const { retry, state } = useCandidateDetail({
    active: open,
    candidacyId,
    roleId,
  });
  const view = state.status === "loaded" ? state.view : null;
  const header =
    view?.header ?? (row === null ? null : candidateHeaderFromRow(row));

  return (
    <Sheet onOpenChange={(next) => onOpenChange(next)} open={open}>
      <SheetContent
        className="data-[side=right]:w-full motion-reduce:transition-none data-[side=right]:sm:max-w-xl"
        closeLabel={t("close")}
        {...(finalFocus === undefined ? {} : { finalFocus })}
      >
        <SheetIdentity
          header={header}
          linkFoundBy={linkFoundBy}
          profile={view?.profile ?? null}
          roleId={roleId}
        />
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-6 px-4 pb-4">
            {state.status === "loading" ? <LoadingBody /> : null}
            {state.status === "unavailable" ? (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>{t("unavailable.title")}</AlertTitle>
                <AlertDescription>
                  {t("unavailable.description")}
                </AlertDescription>
                <div className="col-start-2 pt-2">
                  <Button onClick={retry} size="sm" variant="outline">
                    {t("unavailable.retry")}
                  </Button>
                </div>
              </Alert>
            ) : null}
            {state.status === "not_found" ? (
              <Alert role="status">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>{t("notFound")}</AlertDescription>
              </Alert>
            ) : null}
            {view === null ? null : (
              <>
                <PipelineSection view={view} />
                <HistorySection view={view} />
                <ProfileSections view={view} />
              </>
            )}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
