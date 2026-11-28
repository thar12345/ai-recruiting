"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import { ContactRow, type ContactRowView } from "./contact-row";
import {
  contactChannels,
  type ContactChannel,
  type ContactDetailsData,
} from "./schema";

function byChannel<T extends Readonly<{ channel: ContactChannel }>>(
  rows: readonly T[],
): T[] {
  return [...rows].sort(
    (a, b) =>
      contactChannels.indexOf(a.channel) - contactChannels.indexOf(b.channel),
  );
}

/** Reads a suppressed person's rows without ever touching a value. */
function rowViews(data: ContactDetailsData): readonly ContactRowView[] {
  if (data.doNotContact) {
    return byChannel(data.rows).map(({ channel, checkedAt, status }) => ({
      channel,
      status,
      value: null,
      hidden: true,
      checkedAt,
    }));
  }

  return byChannel(data.rows).map((row) => ({
    channel: row.channel,
    status: row.status,
    value: "value" in row ? row.value : null,
    hidden: false,
    checkedAt: "checkedAt" in row ? row.checkedAt : null,
  }));
}

export function ContactDetailsPart({
  actions,
  data,
}: V2ChatPartProps<ContactDetailsData>) {
  const t = useTranslations("V2.Chat.parts.contactDetails");
  const id = useId();
  const headingId = `${id}-heading`;
  const noteRef = useRef<HTMLParagraphElement>(null);
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    if (requested) noteRef.current?.focus();
  }, [requested]);

  const canEnrich =
    !data.doNotContact &&
    data.enrichProposalId !== undefined &&
    data.rows.some(({ status }) => status === "pending");
  const enrichProposalId = data.doNotContact
    ? undefined
    : data.enrichProposalId;

  function enrich() {
    if (requested || actions.busy || enrichProposalId === undefined) return;
    actions.openConfirmation(enrichProposalId);
    setRequested(true);
  }

  return (
    <V2ChatCard role="group" aria-labelledby={headingId}>
      <div className="flex flex-col gap-0.5">
        <h3
          id={headingId}
          className="type-v2-label font-semibold tracking-wide text-v2-muted-foreground uppercase"
        >
          {t("label")}
        </h3>
        <p className="type-v2-body font-semibold text-v2-foreground">
          {t("byline", { name: data.name, headline: data.headline })}
        </p>
      </div>
      <ul
        aria-label={t("rowsLabel", { name: data.name })}
        className="divide-y divide-v2-border overflow-hidden rounded-xl border border-v2-border"
      >
        {rowViews(data).map((row) => (
          <ContactRow key={row.channel} row={row} />
        ))}
      </ul>
      <p className="type-v2-small text-v2-foreground">
        <span className="font-semibold">{t("doNotContact.label")}</span>{" "}
        {data.doNotContact
          ? t("doNotContact.listed", { date: new Date(data.listedSince) })
          : t("doNotContact.clear")}
      </p>
      {canEnrich ? (
        requested ? (
          <p
            ref={noteRef}
            tabIndex={-1}
            role="status"
            className="type-v2-small text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
          >
            {t("enrichRequested")}
          </p>
        ) : (
          <div>
            <V2PillButton
              variant="secondary"
              disabled={actions.busy}
              focusableWhenDisabled
              className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
              onClick={enrich}
            >
              {t("enrichNow")}
            </V2PillButton>
          </div>
        )
      ) : null}
    </V2ChatCard>
  );
}
