"use client";
import type { SuppressionMutationState } from "../suppression-action-state";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { PlusIcon, SearchIcon, ShieldBanIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { AddSuppressionDialog } from "@/features/companies/components/add-suppression-dialog";
import {
  searchSuppressionEntries,
  submitSuppressionEntry,
  suppressionErrorField,
  type SuppressionEntry,
  type SuppressionFormFields,
} from "@/features/companies/suppression-entries";
import type { ManualSuppressionError } from "@provena/domain";

export type CompanySuppressionCardProps = Readonly<{
  mutationState?: SuppressionMutationState;
  pending?: boolean;
  companyId: string;
  companyName: string;
  entries: readonly SuppressionEntry[];
  openDialogByDefault?: boolean;
  /**
   * Record the addition durably. When present the card renders the list its
   * caller supplies, because the Server Action revalidates the page and the
   * stored list is then the only one that can be right. Without it the card
   * keeps its own list, which is what the fixture screens and the component
   * tests exercise.
   */
  persist?: (form: {
    displayName: string;
    email: string;
    linkedInUrl: string;
    reasonNote: string;
  }) => Promise<SuppressionMutationState>;
}>;

type Feedback = Readonly<{
  code: "already_suppressed" | "created" | "identifiers_added" | "reactivated";
  name: string;
}>;

function reasonVariant(reason: SuppressionEntry["reason"]) {
  switch (reason) {
    case "bounce":
      return "warning" as const;
    case "client_dnc":
    case "manual":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
}

/**
 * Screen `2k`, bottom section — the Company's suppression list: the full list,
 * searchable, with the manual-add form behind screen `2y`'s modal.
 *
 * The list lives on the Company because suppression is a Company-scope asset
 * like the sending domain; a role's Outreach card is only a contextual entry
 * point that links here.
 */
export function CompanySuppressionCard({
  companyId,
  companyName,
  entries: initialEntries,
  openDialogByDefault = false,
  persist,
  mutationState,
  pending = false,
}: CompanySuppressionCardProps) {
  const t = useTranslations("Product.Company.suppression");
  const searchId = useId();
  const [localEntries, setLocalEntries] = useState<readonly SuppressionEntry[]>(
    () => initialEntries,
  );
  const entries = persist === undefined ? localEntries : initialEntries;
  const [query, setQuery] = useState("");
  const [error, setError] = useState<ManualSuppressionError | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const visible = searchSuppressionEntries(entries, query);
  const errorField: SuppressionFormFields | null =
    error === null ? null : suppressionErrorField(error);

  function errorMessage(): string | null {
    if (error === null)
      return mutationState?.status === "error"
        ? t(
            mutationState.code === "linkedin-control-incomplete"
              ? "errors.linkedinControlIncomplete"
              : "errors.saveUnavailable",
          )
        : null;
    switch (error.code) {
      case "invalid_suppression_email":
        return t("errors.email");
      case "invalid_suppression_linkedin_url":
        return t("errors.linkedInUrl");
      case "invalid_suppression_name":
        return t("errors.name");
      case "invalid_suppression_note":
        return t("errors.reason");
      case "suppression_identifier_required":
      case "suppression_subject_required":
        return t("errors.identifierRequired");
    }
  }

  function feedbackMessage(current: Feedback): string {
    switch (current.code) {
      case "already_suppressed":
        return t("feedback.alreadySuppressed", { name: current.name });
      case "created":
        return t("feedback.added", { name: current.name });
      case "identifiers_added":
        return t("feedback.identifiersAdded", { name: current.name });
      case "reactivated":
        return t("feedback.reactivated", { name: current.name });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
        <CardAction>
          <AddSuppressionDialog
            companyName={companyName}
            defaultOpen={openDialogByDefault}
            errorField={errorField}
            pending={pending}
            errorMessage={errorMessage()}
            onDismissError={() => setError(null)}
            onSubmit={(form) => {
              const result = submitSuppressionEntry(
                companyId,
                entries,
                form,
                () => crypto.randomUUID(),
              );
              if (result.ok) {
                setError(null);
                setFeedback(null);
                if (persist !== undefined) {
                  return persist(form).then((stored) => {
                    if (stored.status !== "success") return null;
                    setFeedback({
                      code: stored.outcome,
                      name: form.displayName.trim(),
                    });
                    return result;
                  });
                }
                setLocalEntries(result.entries);
                setFeedback({
                  code: result.outcome,
                  name: form.displayName.trim(),
                });
              } else {
                setError(result.error);
                setFeedback(null);
              }
              return result;
            }}
            trigger={
              <>
                <PlusIcon data-icon="inline-start" aria-hidden="true" />
                {t("add")}
              </>
            }
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="type-caption text-muted-foreground">
          {t("count", { count: entries.length })}
        </p>

        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            id={searchId}
            aria-label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>

        {feedback === null ? null : (
          <Alert variant="success" role="status" aria-live="polite">
            <ShieldBanIcon aria-hidden="true" />
            <AlertDescription>{feedbackMessage(feedback)}</AlertDescription>
          </Alert>
        )}

        {visible.length === 0 ? (
          <Empty className="min-h-36 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldBanIcon />
              </EmptyMedia>
              <EmptyTitle>
                {entries.length === 0 ? t("empty.title") : t("noResults.title")}
              </EmptyTitle>
              <EmptyDescription>
                {entries.length === 0
                  ? t("empty.description")
                  : t("noResults.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {visible.map((entry) => (
              <li
                key={entry.suppressionId}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{entry.displayName}</span>
                  {entry.identifiers.map((identifier) => (
                    <span
                      key={identifier.normalizedValue}
                      className="truncate type-caption text-muted-foreground"
                    >
                      {identifier.rawValue}
                    </span>
                  ))}
                </div>
                <Badge variant={reasonVariant(entry.reason)}>
                  {t(`reasons.${entry.reason}`)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
