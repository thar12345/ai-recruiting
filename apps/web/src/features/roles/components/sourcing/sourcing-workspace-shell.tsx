"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import {
  sourcingStepHref,
  type SourcingStep,
} from "@/features/roles/sourcing-step-view-model";
import { cn } from "@/lib/utils";

import { useSourcingRoutePoller } from "./sourcing-route-poller";
import { StepNavigationPendingContext } from "./sourcing-step-navigation";

const maximumRunPollTicks = 90;
const currentPageAriaValue = "page" as const;

/**
 * PRO-358. The Sourcing tab's two steps: "1 Set up search" and "2 Review
 * candidates". The server picks the step (an explicit `?step=` wins, then the
 * default rule) and renders only that step's panel as `children`, so the
 * results are never read while the Member is setting up a search. Each step is
 * a link, so reload, Back and Forward restore it.
 *
 * The Role's search poller lives here rather than in the Set up cards so the
 * run's counts and the "to review" figure stay fresh on either step.
 *
 * `pinStep` is true when the URL named neither a step nor a run: the step the
 * server chose is then written into the address bar with `replaceState` (no
 * request), so a reload keeps it even after the data that chose it has
 * changed.
 */
export function SourcingWorkspaceShell({
  children,
  pinStep,
  reviewCount,
  roleId,
  runActive,
  step,
}: Readonly<{
  children: ReactNode;
  pinStep: boolean;
  reviewCount: number;
  roleId: string;
  runActive: boolean;
  step: SourcingStep;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const search = useSearchParams()?.toString() ?? "";

  useSourcingRoutePoller(runActive, maximumRunPollTicks);

  // Set by a plain click on the other step's link, cleared once the URL or the
  // step changes. See `StepNavigationPendingContext`.
  const stepNavigationPending = useRef(false);
  useEffect(() => {
    stepNavigationPending.current = false;
  }, [search, step]);

  useEffect(() => {
    if (!pinStep) return;
    // The address bar, not `search`: the results write their canonical URL
    // into it in this same effect pass, before `search` has synced, and the
    // step must be added to that URL rather than to the one rendered.
    const current = new URLSearchParams(location.search);
    if (current.has("step")) return;
    // `step` leads, as in `sourcingStepHref`, so the results canonicalizer
    // finds the URL already canonical and does not navigate.
    const pinned = new URLSearchParams({ step });
    for (const [key, value] of current) pinned.append(key, value);
    history.replaceState(
      null,
      "",
      `/roles/${roleId}/sourcing?${pinned.toString()}`,
    );
  }, [pinStep, roleId, search, step]);

  const steps = [
    {
      id: "setup" as const,
      label: t("steps.setup"),
    },
    {
      id: "review" as const,
      label:
        reviewCount > 0
          ? t("steps.reviewWithCount", { count: reviewCount })
          : t("steps.review"),
    },
  ];

  return (
    <StepNavigationPendingContext value={stepNavigationPending}>
      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label={t("steps.navLabel")}>
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {steps.map((item, index) => {
              const isSelected = step === item.id;
              return (
                <Link
                  key={item.id}
                  href={sourcingStepHref(roleId, search, item.id) as Route}
                  aria-current={isSelected ? currentPageAriaValue : undefined}
                  onClick={(event) => {
                    const plain =
                      event.button === 0 &&
                      !(event.metaKey || event.ctrlKey || event.shiftKey) &&
                      !event.altKey;
                    if (plain && !isSelected) {
                      stepNavigationPending.current = true;
                    }
                  }}
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    "rounded-none border-x-0 border-t-0 border-b-2 border-transparent",
                    { "border-primary": isSelected },
                  )}
                >
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-full type-caption",
                      {
                        "bg-primary text-primary-foreground": isSelected,
                        "bg-muted text-muted-foreground": !isSelected,
                      },
                    )}
                  >
                    {t("steps.number", { number: index + 1 })}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
        {children}
      </div>
    </StepNavigationPendingContext>
  );
}
