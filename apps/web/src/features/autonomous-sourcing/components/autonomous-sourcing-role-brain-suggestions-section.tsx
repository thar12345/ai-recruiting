"use client";

import { ChevronDownIcon, LightbulbIcon, PencilIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  idleAutonomousSourcingRoleBrainSuggestionActionState,
  type AutonomousSourcingRoleBrainSuggestionActionErrorCode,
  type AutonomousSourcingRoleBrainSuggestionActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-action-state";
import { resolveAutonomousSourcingRoleBrainSuggestionAction } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions";
import type {
  AutonomousSourcingRoleBrainSuggestionsState,
  AutonomousSourcingRoleBrainSuggestionView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-state";
import { cn } from "@/lib/utils";

import { AutonomousSourcingRoleBrainSuggestionCard } from "./autonomous-sourcing-role-brain-suggestion-card";

const errorKeys = {
  already_resolved: "alreadyResolved",
  conflict: "conflict",
  invalid: "invalid",
  not_found: "notFound",
  out_of_date: "outOfDate",
  stale: "stale",
  unavailable: "unavailable",
} as const satisfies Record<
  AutonomousSourcingRoleBrainSuggestionActionErrorCode,
  string
>;

const notReadyKeys = {
  not_found: "suggestions.errors.notFound",
  unavailable: "suggestions.unavailable",
} as const;

type Said = Readonly<{ failed: boolean; sentence: string }>;

/**
 * Where the Members keep disagreeing with the judge, as suggestions for the Role
 * Brain: the open ones with the way to the Role Overview, where a Member changes the
 * Role Brain, and Dismiss and Mark done; the ten earlier ones behind a disclosure;
 * and a sentence about an edit that waits for approval. Nothing here edits the Role
 * Brain, and no sentence is written by an agent. Each press holds one idempotency key
 * for as long as its answer is unknown, so pressing the same button again after a
 * failure repeats the request instead of making a new one. One status region says what
 * the last press did, and focus returns to the heading when the card it was on leaves
 * the open list.
 */
export function AutonomousSourcingRoleBrainSuggestionsSection({
  state,
}: Readonly<{ state: AutonomousSourcingRoleBrainSuggestionsState }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<Said | null>(null);
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const keys = useRef(new Map<string, string>());

  const heading = (
    <h2
      className="type-section-title outline-none"
      id={headingId}
      ref={headingRef}
      tabIndex={-1}
    >
      {t("suggestions.title")}
    </h2>
  );

  if (state.status !== "ready") {
    return (
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        {heading}
        <Alert variant="destructive">
          <AlertDescription>{t(notReadyKeys[state.status])}</AlertDescription>
        </Alert>
      </section>
    );
  }

  const { view } = state;

  function keyFor(intentId: string): string {
    const key = keys.current.get(intentId) ?? crypto.randomUUID();
    keys.current.set(intentId, key);
    return key;
  }

  function resolve(
    suggestion: AutonomousSourcingRoleBrainSuggestionView,
    resolution: "dismissed" | "done",
  ) {
    const intentId = `${suggestion.suggestionId}:${suggestion.lockVersion}:${resolution}`;
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("suggestionId", suggestion.suggestionId);
    formData.set("resolution", resolution);
    formData.set("expectedLockVersion", suggestion.lockVersion);
    formData.set("idempotencyKey", keyFor(intentId));
    startTransition(async () => {
      let result: AutonomousSourcingRoleBrainSuggestionActionState;
      try {
        result = await resolveAutonomousSourcingRoleBrainSuggestionAction(
          idleAutonomousSourcingRoleBrainSuggestionActionState,
          formData,
        );
      } catch {
        result = { code: "unavailable", status: "error" };
      }
      if (result.status === "idle") return;
      if (result.status === "success" || result.code !== "unavailable") {
        keys.current.delete(intentId);
      }
      if (result.status === "error") {
        setSaid({
          failed: true,
          sentence: t(`suggestions.errors.${errorKeys[result.code]}`),
        });
        return;
      }
      setSaid({
        failed: false,
        sentence: t(`suggestions.saved.${result.resolution}`),
      });
      headingRef.current?.focus();
    });
  }

  const actionable = view.open.some((suggestion) => !suggestion.outOfDate);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {heading}
        <p className="type-body text-muted-foreground">
          {t("suggestions.description")}
        </p>
        <p className="type-body text-muted-foreground">
          {t("suggestions.threshold", { count: view.threshold })}
        </p>
      </div>
      {view.editPending ? (
        <Alert role="status" variant="warning">
          <PencilIcon aria-hidden="true" />
          <AlertDescription>{t("suggestions.editPending")}</AlertDescription>
        </Alert>
      ) : null}
      <div role="status">
        {said === null ? null : (
          <p
            className={cn("type-body", {
              "text-destructive": said.failed,
              "text-muted-foreground": !said.failed,
            })}
          >
            {said.sentence}
          </p>
        )}
      </div>
      {view.open.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LightbulbIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("suggestions.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("suggestions.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {actionable ? (
            <div className="flex flex-col gap-1">
              <p className="type-body text-muted-foreground">
                {t("suggestions.howToAccept")}
              </p>
              <p className="type-body text-muted-foreground">
                {t("suggestions.pauseNote")}
              </p>
            </div>
          ) : null}
          <ul
            aria-label={t("suggestions.openLabel")}
            className="divide-y rounded-lg border bg-card px-4"
          >
            {view.open.map((suggestion) => (
              <AutonomousSourcingRoleBrainSuggestionCard
                key={suggestion.suggestionId}
                onResolve={(resolution) => resolve(suggestion, resolution)}
                pending={pending}
                roleId={view.roleId}
                suggestion={suggestion}
              />
            ))}
          </ul>
        </>
      )}
      {view.earlier.length === 0 ? null : (
        <Collapsible>
          <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
            <ChevronDownIcon data-icon="inline-start" aria-hidden="true" />
            {t("suggestions.earlier.toggle", { count: view.earlier.length })}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul
              aria-label={t("suggestions.earlier.listLabel")}
              className="mt-2 divide-y rounded-lg border bg-card px-4"
            >
              {view.earlier.map((suggestion) => (
                <AutonomousSourcingRoleBrainSuggestionCard
                  key={suggestion.suggestionId}
                  pending={pending}
                  roleId={view.roleId}
                  suggestion={suggestion}
                />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}
