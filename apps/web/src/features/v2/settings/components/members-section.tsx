"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import { V2TextField } from "@/features/v2/kit/v2-text-field";

import { sampleAccount } from "../../sample-data/shared";
import type { SampleMember, SampleSettings } from "../../sample-data/settings";
import {
  addMember,
  isMemberFailure,
  removeMember,
  type MemberList,
  type MemberOutcome,
  type MemberResult,
} from "../settings-members";
import { SectionPanel } from "./section-panel";
import { SectionUnavailable } from "./section-unavailable";

type Pending =
  Readonly<{ kind: "add" }> | Readonly<{ kind: "remove"; email: string }>;

const focusAfter: readonly MemberOutcome[] = [
  "added",
  "reactivated",
  "alreadyActive",
  "revoked",
  "invalidEmail",
];

function initialsOf(member: SampleMember, currentEmail: string): string {
  return member.email === currentEmail
    ? sampleAccount.initials
    : member.email.slice(0, 2).toUpperCase();
}

/**
 * The member allowlist. Adding and removing run through the simulated requests
 * in `settings-members.ts`; the list lives in the screen so the section note
 * and a tab switch see the same members.
 */
export function MembersSection({
  list,
  onListChange,
  section,
}: Readonly<{
  list: MemberList;
  onListChange: (list: MemberList) => void;
  section: SampleSettings["members"];
}>) {
  const t = useTranslations("Product.Settings.members");
  const tAdded = useTranslations("V2.Settings.members");
  const tCommon = useTranslations("Product.Common");
  const [email, setEmail] = useState("");
  const [outcome, setOutcome] = useState<MemberOutcome | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);

  if (section.status === "unavailable") {
    return (
      <SectionPanel title={t("title")} description={t("description")}>
        <SectionUnavailable message={t("feedback.unavailable")} />
      </SectionPanel>
    );
  }

  const { currentEmail } = section;

  function finish(result: MemberResult) {
    onListChange(result.list);
    setOutcome(result.outcome);
    setPending(null);
    if (result.outcome === "added" || result.outcome === "reactivated") {
      setEmail("");
    }
    if (focusAfter.includes(result.outcome)) emailInput.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending !== null) return;
    setOutcome(null);
    setPending({ kind: "add" });
    finish(await addMember(list, email));
  }

  async function handleRemove(member: SampleMember) {
    if (pending !== null) return;
    setOutcome(null);
    setPending({ kind: "remove", email: member.email });
    finish(await removeMember(list, member.email));
  }

  const busy = pending !== null;
  const fieldError = outcome === "invalidEmail";
  const banner = outcome === null || fieldError ? null : outcome;

  return (
    <SectionPanel title={t("title")} description={t("description")}>
      <form
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-col gap-2 px-5 pb-4 sm:flex-row sm:items-start"
      >
        <div className="sm:flex-1">
          <V2TextField
            ref={emailInput}
            label={t("form.email")}
            type="email"
            name="email"
            autoComplete="email"
            placeholder={t("form.placeholder")}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={fieldError ? t("feedback.invalidEmail") : undefined}
          />
        </div>
        <V2PillButton
          type="submit"
          focusableWhenDisabled
          disabled={busy}
          className="sm:mt-6.5 data-disabled:cursor-progress data-disabled:opacity-75"
        >
          {pending?.kind === "add" ? t("form.pending") : t("form.submit")}
        </V2PillButton>
      </form>
      <div role="status" className="empty:hidden">
        {banner === null || isMemberFailure(banner) ? null : (
          <p className="mx-5 mb-4 rounded-xl bg-v2-accent-tint px-4 py-2.5 text-v2-accent">
            {t(`feedback.${banner}`)}
          </p>
        )}
      </div>
      {banner !== null && isMemberFailure(banner) ? (
        <p
          role="alert"
          className="mx-5 mb-4 rounded-xl bg-v2-warning-tint px-4 py-2.5 text-v2-warning-foreground"
        >
          {t(`feedback.${banner}`)}
        </p>
      ) : null}
      <ul aria-label={tAdded("listLabel")}>
        {list.members.map((member) => {
          const isCurrent = member.email === currentEmail;
          const removing =
            pending?.kind === "remove" && pending.email === member.email;

          return (
            <li
              key={member.email}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-v2-border px-5 py-3"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  data-current={isCurrent ? "" : undefined}
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-v2-accent-tint type-v2-small font-semibold text-v2-accent data-current:bg-v2-accent data-current:text-v2-accent-foreground"
                >
                  {initialsOf(member, currentEmail)}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold wrap-anywhere">
                    {member.email}
                  </span>
                  <span className="type-v2-small text-v2-muted-foreground">
                    {member.addedAt === null
                      ? tAdded("addedJustNow")
                      : tAdded("added", { date: new Date(member.addedAt) })}
                  </span>
                </span>
              </span>
              {isCurrent ? (
                <V2Tag tone="positive">{t("current")}</V2Tag>
              ) : (
                <V2PillButton
                  variant="secondary"
                  size="compact"
                  focusableWhenDisabled
                  disabled={busy}
                  aria-label={
                    removing
                      ? t("removePendingLabel", { email: member.email })
                      : t("removeLabel", { email: member.email })
                  }
                  className="data-disabled:cursor-progress data-disabled:opacity-75"
                  onClick={() => void handleRemove(member)}
                >
                  {removing ? t("removePending") : tCommon("remove")}
                </V2PillButton>
              )}
            </li>
          );
        })}
      </ul>
    </SectionPanel>
  );
}
