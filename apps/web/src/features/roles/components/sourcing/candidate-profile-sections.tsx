"use client";

import type { CandidateReviewProfile } from "@provena/application";
import { Building2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  groupEmployerStints,
  type CandidateCardDuration,
  type CandidateCardRole,
} from "@/features/roles/candidate-card-view-model";
import { formatCandidateReviewDate } from "@/features/roles/candidate-profile-view-model";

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

/** The profile's employment history, grouped by employer, shared by the
 * Cards view's card and the Focus view's detail pane. */
export function CandidateExperience({
  asOfUtc,
  profile,
}: Readonly<{
  asOfUtc: string;
  profile: CandidateReviewProfile;
}>) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const locale = useLocale();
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
    <section className="space-y-2">
      <h4 className="type-section-title">{tc("experience")}</h4>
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
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted type-caption font-semibold text-muted-foreground"
                >
                  {group.initials ?? <Building2Icon className="size-3.5" />}
                </span>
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
                    <p className="type-caption text-muted-foreground">
                      {roleRange(role)}
                    </p>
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
  profile,
}: Readonly<{ profile: CandidateReviewProfile }>) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const locale = useLocale();
  return (
    <section className="space-y-2">
      <h4 className="type-section-title">{tc("education")}</h4>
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
