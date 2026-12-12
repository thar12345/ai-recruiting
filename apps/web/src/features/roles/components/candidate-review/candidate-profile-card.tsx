"use client";

import { useId, type ReactNode } from "react";

import Link from "next/link";
import type { Route } from "next";
import type { CandidateReviewProfile } from "@provena/application";
import { Building2Icon, ExternalLinkIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import {
  groupEmployerStints,
  personInitials,
  type CandidateCardDuration,
  type CandidateCardRole,
} from "@/features/roles/candidate-card-view-model";
import { formatCandidateReviewDate } from "@/features/roles/candidate-profile-view-model";
import { cn } from "@/lib/utils";

type CandidateCardTranslate = ReturnType<
  typeof useTranslations<"Product.Role.sourcing.candidateCard">
>;

function CollectionNotes({
  evidence,
  tc,
}: Readonly<{
  evidence: readonly CandidateReviewProfile["collectionEvidence"][keyof CandidateReviewProfile["collectionEvidence"]][];
  tc: CandidateCardTranslate;
}>) {
  return (
    <>
      {evidence.map((block, index) => (
        <div key={index}>
          {block.omittedByLimitCount !== null &&
          block.omittedByLimitCount > 0 ? (
            <p className="text-sm text-muted-foreground">
              {tc("omittedHistory", { count: block.omittedByLimitCount })}
            </p>
          ) : null}
          {block.invalidWithinLimitCount !== null &&
          block.invalidWithinLimitCount > 0 ? (
            <p className="text-sm text-muted-foreground">
              {tc("invalidHistory", { count: block.invalidWithinLimitCount })}
            </p>
          ) : null}
        </div>
      ))}
    </>
  );
}

/** The profile's employment history, grouped by employer. The results card,
 * the Focus detail pane and the calibration card all show it. */
export function CandidateExperience({
  asOfUtc,
  headingLevel: Heading = "h4",
  profile,
  typography = "compact",
}: Readonly<{
  asOfUtc: string;
  /** The heading element, for a host whose own headings sit one level up. */
  headingLevel?: "h3" | "h4";
  profile: CandidateReviewProfile;
  /** `reading` sizes the section to the 16px a host such as the pack panel
   * reads at; `compact` is the size of the sheet and the calibration card. */
  typography?: "compact" | "reading";
}>) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const locale = useLocale();
  const reading = typography === "reading";
  const rangeClassName = reading
    ? "type-body text-muted-foreground"
    : "type-caption text-muted-foreground";
  const groups = groupEmployerStints(
    profile.currentEmployment,
    profile.pastEmployment,
    asOfUtc,
  );

  function durationText(duration: CandidateCardDuration | null): string | null {
    if (duration === null) return null;
    if (duration.years > 0 && duration.months > 0) {
      return tc("duration.yearsMonths", {
        months: duration.months,
        years: duration.years,
      });
    }
    if (duration.years > 0) {
      return tc("duration.years", { years: duration.years });
    }
    return tc("duration.months", { months: duration.months });
  }

  function roleRange(role: CandidateCardRole): string {
    const start =
      formatCandidateReviewDate(role.startDate, locale) ?? tc("unknownStart");
    let end: string;
    if (role.endDate !== null) {
      end = formatCandidateReviewDate(role.endDate, locale) ?? tc("unknownEnd");
    } else if (role.current) {
      end = tc("now");
    } else {
      end = tc("unknownEnd");
    }
    const duration = durationText(role.duration);
    return duration === null
      ? tc("range", { end, start })
      : tc("rangeWithDuration", { duration, end, start });
  }

  return (
    <section className={cn("space-y-2", reading && "type-reading")}>
      <Heading
        className={
          reading ? "type-reading font-semibold" : "type-section-title"
        }
      >
        {tc("experience")}
      </Heading>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tc("noWorkHistory")}</p>
      ) : (
        <ul className="space-y-3">
          {groups.map((group, index) => (
            <li
              className="min-w-0"
              key={`${group.employerName ?? ""}-${index}`}
            >
              <div className="flex items-center gap-2">
                <Avatar
                  aria-hidden="true"
                  className="rounded-md after:rounded-md"
                  size="sm"
                >
                  {group.logoUrl === null ? null : (
                    <AvatarImage
                      alt=""
                      className="rounded-md object-contain"
                      referrerPolicy="no-referrer"
                      src={group.logoUrl}
                    />
                  )}
                  <AvatarFallback className="rounded-md">
                    {group.initials === null ? (
                      <Building2Icon className="size-3.5" />
                    ) : (
                      <span className="type-caption font-semibold">
                        {group.initials}
                      </span>
                    )}
                  </AvatarFallback>
                </Avatar>
                <p className="min-w-0 font-medium break-words">
                  {group.employerName ?? tc("unknownCompany")}
                </p>
              </div>
              <ul className="mt-1 ml-3 space-y-1 border-l pl-4">
                {group.roles.map((role, roleIndex) => (
                  <li
                    className="min-w-0"
                    key={`${role.title ?? ""}-${roleIndex}`}
                  >
                    <p className="break-words">
                      {role.title ?? tc("unknownTitle")}
                    </p>
                    <p className={rangeClassName}>{roleRange(role)}</p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <CollectionNotes
        evidence={[
          profile.collectionEvidence.currentEmployment,
          profile.collectionEvidence.pastEmployment,
        ]}
        tc={tc}
      />
    </section>
  );
}

export function CandidateEducation({
  headingLevel: Heading = "h4",
  profile,
}: Readonly<{
  /** The heading element, for a host whose own headings sit one level up. */
  headingLevel?: "h3" | "h4";
  profile: CandidateReviewProfile;
}>) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const locale = useLocale();
  return (
    <section className="space-y-2">
      <Heading className="type-section-title">{tc("education")}</Heading>
      {profile.schools.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tc("noEducation")}</p>
      ) : (
        <ul className="space-y-3">
          {profile.schools.map((school, index) => (
            <li className="min-w-0" key={`${school.name}-${index}`}>
              <p className="font-medium break-words">{school.name}</p>
              {school.startDate === null && school.endDate === null ? null : (
                <p className="type-caption text-muted-foreground">
                  {tc("range", {
                    end:
                      formatCandidateReviewDate(school.endDate, locale) ??
                      tc("unknownEnd"),
                    start:
                      formatCandidateReviewDate(school.startDate, locale) ??
                      tc("unknownStart"),
                  })}
                </p>
              )}
              {school.degree === null ? null : (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {school.degree}
                </p>
              )}
              {school.location === null ? null : (
                <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                  {school.location}
                </p>
              )}
              {school.description === null ? null : (
                <p className="mt-1 text-sm break-words whitespace-pre-wrap">
                  {school.description}
                </p>
              )}
              {(school.degree !== null && school.degreeTruncated === true) ||
              (school.location !== null && school.locationTruncated === true) ||
              (school.description !== null &&
                school.descriptionTruncated === true) ? (
                <p className="type-caption text-muted-foreground">
                  {tc("shortenedText")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {profile.richerDetailsSaved ? null : (
        <p className="text-sm text-muted-foreground">{tc("detailsNotSaved")}</p>
      )}
      <CollectionNotes
        evidence={[profile.collectionEvidence.schools]}
        tc={tc}
      />
    </section>
  );
}

export type CandidateProfileCardProps = Readonly<{
  fullName: string;
  headline: string | null;
  linkedinUrl: string | null;
  /** The accessible name of the LinkedIn link, which names the person. */
  linkedinLabel: string;
  /** Makes the name a link, described by a screen-reader hint rather than
   * renamed by it (PRO-370). Absent where the name is plain text. */
  nameLink?: Readonly<{ href: string; hint: string }>;
  /** The saved, decoded profile, or null when it cannot be shown. */
  profile: CandidateReviewProfile | null;
  /** Today's UTC day, read once on the server (PRO-331, P-1). */
  asOfUtc: string;
  /** Rendered above the saved profile. The results card puts its match
   * evidence here; the calibration card puts nothing. */
  evidence?: ReactNode;
  /** Drawn where the profile goes while there is none, in place of the
   * profile-unavailable line. A host whose profile loads after the card shows
   * its loading and refusal states here. */
  profileFallback?: ReactNode;
  footer: ReactNode;
}>;

/**
 * The saved, run-pinned profile of one person as a card: header, recent
 * experience and education, with a footer the caller fills. PRO-331's
 * candidate card and PRO-351's calibration card share it, so the calibration
 * card shows exactly the profile a reviewer sees and none of the pipeline's
 * evidence.
 */
export function CandidateProfileCard({
  asOfUtc,
  evidence = null,
  footer,
  fullName,
  headline,
  linkedinLabel,
  linkedinUrl,
  nameLink,
  profile,
  profileFallback,
}: CandidateProfileCardProps) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const headingId = useId();
  const nameHintId = useId();

  return (
    <article
      aria-labelledby={headingId}
      className="@container flex h-full min-w-0 flex-col"
    >
      <Card className="h-full min-w-0 break-words">
        <CardHeader>
          <div className="flex min-w-0 items-start gap-3">
            <Avatar size="lg">
              <AvatarImage
                alt=""
                referrerPolicy="no-referrer"
                src={profile?.photoUrl ?? undefined}
              />
              <AvatarFallback>{personInitials(fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <h3 className="type-card-title break-words" id={headingId}>
                {nameLink === undefined ? (
                  fullName
                ) : (
                  <Link
                    aria-describedby={nameHintId}
                    className="underline-offset-2 hover:underline focus-visible:underline"
                    href={nameLink.href as Route}
                    prefetch={false}
                  >
                    {fullName}
                  </Link>
                )}
              </h3>
              {nameLink === undefined ? null : (
                <span className="sr-only" id={nameHintId}>
                  {nameLink.hint}
                </span>
              )}
              {headline === null ? null : (
                <p className="type-caption break-words text-muted-foreground">
                  {headline}
                </p>
              )}
              {profile === null || profile.location === null ? null : (
                <p className="type-caption break-words text-muted-foreground">
                  {profile.location}
                </p>
              )}
            </div>
            {linkedinUrl === null ? null : (
              <a
                aria-label={linkedinLabel}
                className={cn(
                  buttonVariants({ size: "sm", variant: "outline" }),
                  "shrink-0",
                )}
                href={linkedinUrl}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLinkIcon aria-hidden="true" />
                {/* The link already has its name; in a narrow column the word
                    would take the room the person's name needs. */}
                <span className="hidden @min-[20rem]:inline">
                  {tc("linkedin")}
                </span>
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          {evidence}
          {profile === null ? (
            (profileFallback ?? (
              <p className="text-sm text-muted-foreground">
                {tc("profileUnavailable")}
              </p>
            ))
          ) : (
            <>
              <CandidateExperience asOfUtc={asOfUtc} profile={profile} />
              <CandidateEducation profile={profile} />
            </>
          )}
        </CardContent>
        {/* The default muted footer fill drops the dark-mode Rejected badge's
            contrast under 4.5:1, so the footer takes the card surface. */}
        <CardFooter className="flex flex-wrap items-start gap-2 bg-card">
          {footer}
        </CardFooter>
      </Card>
    </article>
  );
}
