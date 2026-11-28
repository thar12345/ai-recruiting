"use client";

import type { ReactNode, Ref } from "react";

import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeftIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { TriageThreadViewModel } from "../view-model";
import { TriageStatePillBadge } from "./state-pill";

/** TS56: the neutral pill with the raw code beneath it, never a guess. */
export function TriageRawStateCode({
  model,
}: {
  model: TriageThreadViewModel;
}) {
  const t = useTranslations("Product.Triage");
  if (model.statePill?.kind !== "status_unavailable") return null;
  return (
    <p className="font-mono type-caption text-muted-foreground">
      {t("thread.rawCode", { code: model.statePill.rawCode })}
    </p>
  );
}

/** The narrow-screen way back to the list; wide screens show both panes. */
export function ThreadBackLink({ href }: { href: Route }) {
  const t = useTranslations("Product.Triage");
  return (
    <Link
      className={cn(
        buttonVariants({ size: "sm", variant: "ghost" }),
        "self-start split:hidden",
      )}
      href={href}
    >
      <ArrowLeftIcon aria-hidden="true" />
      {t("thread.back")}
    </Link>
  );
}

function MetaLine({ model }: { model: TriageThreadViewModel }) {
  const t = useTranslations("Product.Triage");
  const { candidate, companyName, roleId, roleTitle } = model.thread;
  if (roleId === null || roleTitle === null || companyName === null) {
    return null;
  }
  // The Role is named, not linked. Every Role route still draws fixture people
  // and counts beside the Role's real identity — the Candidates tab wholly,
  // the overview in its metrics, pipeline and Submissions cards — so a link
  // from a real thread would show invented candidates under this Role's name.
  // Link again once a Role destination reads only persisted truth.
  const role = (chunks: ReactNode) => (
    <span className="text-foreground">{chunks}</span>
  );
  const title = candidate?.currentTitle ?? null;
  const company = candidate?.currentCompanyName ?? null;
  const values = { companyName, role, roleTitle };
  return (
    <p className="type-body text-muted-foreground">
      {title !== null && company !== null
        ? t.rich("thread.meta.full", { ...values, company, title })
        : title !== null
          ? t.rich("thread.meta.titleOnly", { ...values, title })
          : company !== null
            ? t.rich("thread.meta.companyOnly", { ...values, company })
            : t.rich("thread.meta.roleOnly", values)}
    </p>
  );
}

/** §C: the candidate's name, the Email pill, the meta line and the label. */
export function ThreadHeader({
  backHref,
  headingId,
  headingRef,
  labelControl,
  model,
  overflow,
}: {
  backHref: Route;
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  labelControl: ReactNode;
  model: TriageThreadViewModel;
  overflow: ReactNode;
}) {
  const t = useTranslations("Product.Triage");
  return (
    <header className="flex flex-col gap-3">
      <ThreadBackLink href={backHref} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className="type-section-title break-words outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              id={headingId}
              ref={headingRef}
              tabIndex={-1}
            >
              {/* One state, one name: the list row for this same thread reads
                  "Unknown sender", so the heading uses that key rather than
                  the pane's region name. */}
              {model.thread.candidate?.name ?? t("list.row.unnamed")}
            </h2>
            <Badge variant="outline">
              {model.thread.channel === "linkedin"
                ? t("thread.channelLinkedIn")
                : t("thread.channelEmail")}
            </Badge>
            {model.statePill === null ? null : (
              <TriageStatePillBadge pill={model.statePill} />
            )}
          </div>
          <MetaLine model={model} />
          <TriageRawStateCode model={model} />
        </div>
        <div className="flex items-start gap-2">
          {labelControl}
          {overflow}
        </div>
      </div>
    </header>
  );
}
