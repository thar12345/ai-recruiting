"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useState } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2FocusChips, type V2Focus } from "@/features/v2/kit/v2-focus-chips";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";
import {
  sampleAccount,
  sampleRoles,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import {
  sampleSourcingByRole,
  type SourcingView,
} from "../../sample-data/sourcing";
import type { SourcingPreviewState } from "../sourcing-focus";
import {
  awaitingReview,
  createInitialSourcingState,
  hasExclusion,
  hasTarget,
  sourcingReducer,
  type SourcingAction,
  type SourcingState,
} from "../sourcing-state";
import { CyclesView } from "./cycles-view";
import { LearningsView } from "./learnings-view";
import { PersonasView } from "./personas/personas-view";
import { ReviewQueueView } from "./review-queue/review-queue-view";
import { SettingsView } from "./settings/settings-view";
import { SourcingBanner } from "./sourcing-banner";
import { SourcingSummary } from "./sourcing-summary";
import { SourcingViewTabs } from "./sourcing-view-tabs";
import { TargetsView } from "./targets/targets-view";
import { ViewLoading, ViewUnavailable } from "./view-state";

function firstRoleOf(companyId: NonNullable<V2Focus["companyId"]>) {
  return sampleRoles.find((role) => role.companyId === companyId)?.id ?? null;
}

/** Keeps the address in step with the focus and view, and any preview state. */
function writeAddress(
  focus: V2Focus,
  view: SourcingView,
  previewState: SourcingPreviewState | null,
) {
  const href = v2Href(v2Routes.sourcing, {
    company: focus.companyId ?? undefined,
    role: focus.roleId ?? undefined,
    view,
  });
  const separator = href.includes("?") ? "&" : "?";

  history.replaceState(
    null,
    "",
    previewState === null ? href : `${href}${separator}state=${previewState}`,
  );
}

/**
 * The Sourcing screen. Everything here is sample data held in client state:
 * decisions, edits and resumes are simulated and are lost on reload.
 */
export function SourcingScreen({
  initialFocus,
  initialView,
  previewState,
}: Readonly<{
  initialFocus: V2Focus;
  initialView: SourcingView;
  previewState: SourcingPreviewState | null;
}>) {
  const t = useTranslations("V2.Sourcing.focus");
  const [focus, setFocus] = useState<V2Focus>(initialFocus);
  const [view, setView] = useState<SourcingView>(initialView);
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );
  const [retrying, setRetrying] = useState<readonly string[]>([]);

  useEffect(() => {
    writeAddress(focus, view, previewState);
  }, [focus, view, previewState]);

  function changeFocus(next: V2Focus) {
    const companyChanged =
      next.companyId !== null &&
      next.companyId !== focus.companyId &&
      next.roleId === null;

    setFocus(
      companyChanged && next.companyId !== null
        ? { companyId: next.companyId, roleId: firstRoleOf(next.companyId) }
        : next,
    );
  }

  const chips = <V2FocusChips value={focus} onValueChange={changeFocus} />;
  const roleId = focus.roleId;

  if (roleId === null) {
    const companyHasRoles =
      focus.companyId === null || firstRoleOf(focus.companyId) !== null;

    return (
      <div className="flex flex-col gap-6">
        {chips}
        {companyHasRoles ? (
          <V2EmptyState
            title={t("pickRole.title")}
            description={t("pickRole.description")}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {chips}
      <RoleSourcing
        key={roleId}
        roleId={roleId}
        state={state}
        dispatch={dispatch}
        view={view}
        onViewChange={setView}
        previewState={previewState}
        retrying={retrying}
        onRetry={(retryRoleId, retryView) => {
          const key = `${retryRoleId}:${retryView}`;
          setRetrying((current) => [...current, key]);
          void simulateSampleRequest(undefined).then(() => {
            dispatch({
              roleId: retryRoleId,
              type: "retryView",
              view: retryView,
            });
            setRetrying((current) => current.filter((entry) => entry !== key));
          });
        }}
      />
    </div>
  );
}

function RoleSourcing({
  dispatch,
  onRetry,
  onViewChange,
  previewState,
  retrying,
  roleId,
  state,
  view,
}: Readonly<{
  dispatch: (action: SourcingAction) => void;
  onRetry: (roleId: SampleRoleId, view: SourcingView) => void;
  onViewChange: (view: SourcingView) => void;
  previewState: SourcingPreviewState | null;
  retrying: readonly string[];
  roleId: SampleRoleId;
  state: SourcingState;
  view: SourcingView;
}>) {
  const role = state[roleId];
  const sample = sampleSourcingByRole[roleId];
  const queue = awaitingReview(role);
  const decided = role.decisions.flatMap((decision) => {
    const result = role.queue.find((entry) => entry.id === decision.resultId);
    return result === undefined ? [] : [{ decision, result }];
  });
  const approvedNow = role.decisions.filter(
    (decision) => decision.outcome === "approved",
  ).length;

  const unavailable =
    (previewState === "unavailable" ||
      sample.unavailableViews.includes(view)) &&
    !role.retriedViews.includes(view);
  const loading =
    previewState === "loading" || retrying.includes(`${roleId}:${view}`);

  function content() {
    if (loading) return <ViewLoading />;
    if (unavailable)
      return <ViewUnavailable onRetry={() => onRetry(roleId, view)} />;

    switch (view) {
      case "queue":
        return (
          <ReviewQueueView
            queue={queue}
            decided={decided}
            onApprove={(resultId, shownAtMs) =>
              dispatch({
                roleId,
                type: "decide",
                input: {
                  resultId,
                  outcome: "approved",
                  quickPicks: [],
                  note: "",
                  shownAtMs,
                  nowMs: Date.now(),
                },
              })
            }
            onReject={(resultId, quickPicks, note, shownAtMs) =>
              dispatch({
                roleId,
                type: "decide",
                input: {
                  resultId,
                  outcome: "rejected",
                  quickPicks,
                  note,
                  shownAtMs,
                  nowMs: Date.now(),
                },
              })
            }
            onUndo={(resultId) => dispatch({ roleId, type: "undo", resultId })}
          />
        );
      case "personas":
        return (
          <PersonasView
            personas={role.personas}
            onSave={(personaId, fields) =>
              dispatch({
                roleId,
                type: "savePersona",
                personaId,
                fields,
                editor: sampleAccount.name,
              })
            }
          />
        );
      case "targets":
        return (
          <TargetsView
            targets={role.targets}
            hasCompany={(company) => hasTarget(role, company)}
            onAdd={(company, reason) =>
              dispatch({ roleId, type: "addTarget", company, reason })
            }
            onPin={(targetId) =>
              dispatch({ roleId, type: "pinTarget", targetId })
            }
            onRemove={(targetId) =>
              dispatch({ roleId, type: "removeTarget", targetId })
            }
          />
        );
      case "cycles":
        return <CyclesView cycles={sample.cycles} />;
      case "learnings":
        return (
          <LearningsView
            learnings={sample.learnings}
            suggestion={sample.suggestion}
            suggestionOutcome={role.suggestionOutcome}
            onResolveSuggestion={(outcome) =>
              dispatch({ roleId, type: "resolveSuggestion", outcome })
            }
          />
        );
      case "settings":
        return (
          <SettingsView
            enabled={role.enabled}
            pause={role.pause}
            monthlyCapUsd={role.monthlyCapUsd}
            weeklyApprovalTarget={role.weeklyApprovalTarget}
            exclusions={role.exclusions}
            hasExclusion={(company) => hasExclusion(role, company)}
            onEnabledChange={(enabled) =>
              dispatch({ roleId, type: "setEnabled", enabled })
            }
            onCapChange={(monthlyCapUsd) =>
              dispatch({ roleId, type: "setCap", monthlyCapUsd })
            }
            onTargetChange={(value) =>
              dispatch({ roleId, type: "setTarget", value })
            }
            onAddExclusion={(company, note) =>
              dispatch({ roleId, type: "addExclusion", company, note })
            }
          />
        );
    }
  }

  return (
    <>
      <SourcingSummary
        enabled={role.enabled}
        pause={role.pause}
        latestCycle={sample.cycles[0]}
        awaitingReview={queue.length}
        approvedThisWeek={sample.approvedThisWeek + approvedNow}
        weeklyApprovalTarget={role.weeklyApprovalTarget}
        monthlyCapUsd={role.monthlyCapUsd}
        spendThisMonthUsd={sample.spendThisMonthUsd}
      />
      <SourcingBanner
        enabled={role.enabled}
        pause={role.pause}
        onTurnOn={() => dispatch({ roleId, type: "setEnabled", enabled: true })}
        onResume={() => dispatch({ roleId, type: "resume" })}
      />
      <SourcingViewTabs
        view={view}
        onViewChange={onViewChange}
        counts={{
          queue: queue.length,
          personas: role.personas.length,
          targets: role.targets.length,
          cycles: sample.cycles.length,
          learnings: sample.learnings.length,
        }}
      />
      {content()}
    </>
  );
}
