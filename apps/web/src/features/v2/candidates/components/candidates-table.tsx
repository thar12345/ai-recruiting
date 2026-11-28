import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableCard,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "../../kit/v2-table-card";
import { contactKinds } from "../../sample-data/candidates";
import {
  companyOf,
  effectiveMethods,
  roleOf,
  summarise,
  type CandidateRecord,
  type EnrichStates,
} from "../lib/candidates-view";
import { CheckedOnText } from "./checked-on-text";
import { ContactStatusTag } from "./contact-status-tag";
import { StageTag } from "./stage-tag";

export function nameButtonId(candidateId: string): string {
  return `v2-candidate-name-${candidateId}`;
}

export const candidateDetailId = "v2-candidate-detail";

export function CandidatesTable({
  candidates,
  enrichStates,
  onToggle,
  selectedId,
}: Readonly<{
  candidates: readonly CandidateRecord[];
  enrichStates: EnrichStates;
  onToggle: (candidateId: string) => void;
  selectedId: string | null;
}>) {
  const t = useTranslations("V2.Candidates.table");
  const summary = summarise(candidates, enrichStates);

  return (
    <V2TableCard
      title={t("title")}
      count={candidates.length}
      action={
        <p className="type-v2-small text-v2-muted-foreground">
          {t("summary", {
            approved: summary.approved,
            enriched: summary.enriched,
            verified: summary.verifiedEmails,
          })}
        </p>
      }
    >
      <V2Table className="min-w-[70rem]">
        <V2TableHeader>
          <tr>
            <V2TableHead>{t("columns.candidate")}</V2TableHead>
            <V2TableHead>{t("columns.role")}</V2TableHead>
            <V2TableHead>{t("columns.stage")}</V2TableHead>
            <V2TableHead>{t("columns.email")}</V2TableHead>
            <V2TableHead>{t("columns.phone")}</V2TableHead>
            <V2TableHead>{t("columns.linkedin")}</V2TableHead>
            <V2TableHead>{t("columns.x")}</V2TableHead>
            <V2TableHead>{t("columns.enriched")}</V2TableHead>
          </tr>
        </V2TableHeader>
        <V2TableBody>
          {candidates.map((candidate) => {
            const state = enrichStates[candidate.id];
            const methods = effectiveMethods(candidate, state);
            const selected = selectedId === candidate.id;

            return (
              <V2TableRow
                key={candidate.id}
                data-selected={selected}
                className="data-[selected=true]:bg-v2-subtle"
              >
                <V2TableCell>
                  <div className="flex flex-col gap-0.5">
                    <button
                      id={nameButtonId(candidate.id)}
                      type="button"
                      aria-expanded={selected}
                      aria-controls={candidateDetailId}
                      onClick={() => onToggle(candidate.id)}
                      className="min-h-7 cursor-pointer self-start text-left font-semibold underline decoration-v2-input underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
                    >
                      {candidate.name}
                    </button>
                    <span className="type-v2-small text-v2-muted-foreground">
                      {candidate.headline}
                    </span>
                  </div>
                </V2TableCell>
                <V2TableCell>
                  {t("roleAtCompany", {
                    role: roleOf(candidate).title,
                    company: companyOf(candidate).name,
                  })}
                </V2TableCell>
                <V2TableCell>
                  <StageTag stage={candidate.stage} />
                </V2TableCell>
                {contactKinds.map((kind) => (
                  <V2TableCell key={kind}>
                    <ContactStatusTag status={methods[kind].status} />
                  </V2TableCell>
                ))}
                <V2TableCell className="type-v2-small text-v2-muted-foreground">
                  <CheckedOnText checked={methods.email.checked} />
                </V2TableCell>
              </V2TableRow>
            );
          })}
        </V2TableBody>
      </V2Table>
    </V2TableCard>
  );
}
