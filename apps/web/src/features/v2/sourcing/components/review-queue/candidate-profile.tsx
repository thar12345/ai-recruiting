import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { SampleSourcingResult } from "../../../sample-data/sourcing";

function Initial({ name }: Readonly<{ name: string }>) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] bg-v2-track type-v2-label font-semibold text-v2-track-foreground"
    >
      {name.charAt(0)}
    </span>
  );
}

function Block({
  children,
  title,
}: Readonly<{ children: ReactNode; title: string }>) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="font-semibold">{title}</h4>
      {children}
    </div>
  );
}

/** The candidate's own profile: about, experience, education and skills. */
export function CandidateProfile({
  result,
}: Readonly<{ result: SampleSourcingResult }>) {
  const t = useTranslations("V2.Sourcing.queue");

  return (
    <div className="flex flex-col gap-4">
      <Block title={t("about")}>
        <p>{result.about}</p>
      </Block>
      <Block title={t("experience")}>
        <ul className="flex flex-col gap-3">
          {result.experience.map((entry) => (
            <li key={`${entry.company}-${entry.dates}`} className="flex gap-3">
              <Initial name={entry.company} />
              <span className="flex min-w-0 flex-col">
                <strong>{entry.title}</strong>
                <span>{entry.company}</span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {t("experienceMeta", {
                    dates: entry.dates,
                    length: entry.length,
                    location: entry.location,
                  })}
                </span>
                <span className="type-v2-small">{entry.description}</span>
              </span>
            </li>
          ))}
        </ul>
      </Block>
      <Block title={t("education")}>
        <ul className="flex flex-col gap-3">
          {result.education.map((entry) => (
            <li key={entry.school} className="flex gap-3">
              <Initial name={entry.school} />
              <span className="flex min-w-0 flex-col">
                <strong>{entry.school}</strong>
                <span>{entry.degree}</span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {entry.years}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Block>
      <Block title={t("skills")}>
        <ul className="flex flex-wrap gap-2">
          {result.skills.map((skill) => (
            <li
              key={skill}
              className="rounded-full bg-v2-track px-2.5 py-0.5 type-v2-label font-medium text-v2-track-foreground"
            >
              {skill}
            </li>
          ))}
        </ul>
      </Block>
    </div>
  );
}
