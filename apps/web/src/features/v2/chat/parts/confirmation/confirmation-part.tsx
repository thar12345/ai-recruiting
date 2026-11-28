import { useId } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { useResultFocus } from "../use-result-focus";
import { ConfirmationResult } from "./confirmation-result";
import type { ConfirmationData } from "./schema";

export function ConfirmationPart({
  actions,
  data,
}: V2ChatPartProps<ConfirmationData>) {
  const t = useTranslations("V2.Chat.parts.confirmation");
  const headingId = useId();
  const state = actions.confirmationState(data.proposalId);
  const noteRef = useResultFocus(state.status);
  const running = state.status === "running";

  return (
    <V2ChatCard
      role="group"
      aria-labelledby={headingId}
      className="bg-v2-table-header"
    >
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label font-semibold tracking-wide text-v2-muted-foreground uppercase">
          {t("label")}
        </p>
        <V2ChatCardHeading id={headingId}>{data.title}</V2ChatCardHeading>
      </div>
      <ul className="flex list-disc flex-col gap-1 ps-5 type-v2-body">
        {data.changes.map((change, index) => (
          <li key={`${index}-${change}`} className="min-w-0 break-words">
            {change}
          </li>
        ))}
      </ul>
      {data.quote === undefined ? null : (
        <figure className="flex flex-col gap-1">
          <figcaption className="type-v2-label font-semibold text-v2-muted-foreground">
            {t("quote")}
          </figcaption>
          <blockquote className="border-s-2 border-v2-border ps-3 type-v2-small break-words text-v2-muted-foreground">
            {data.quote}
          </blockquote>
        </figure>
      )}
      {state.status === "pending" || running ? (
        <div className="flex flex-wrap items-center gap-2">
          <V2PillButton
            size="compact"
            disabled={running}
            focusableWhenDisabled
            className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
            onClick={() => actions.confirm(data.proposalId)}
          >
            {t("confirm")}
          </V2PillButton>
          <V2PillButton
            size="compact"
            variant="secondary"
            disabled={running}
            focusableWhenDisabled
            className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
            onClick={() => actions.cancel(data.proposalId)}
          >
            {t("cancel")}
          </V2PillButton>
          {running ? (
            <span
              role="status"
              className="type-v2-small text-v2-muted-foreground"
            >
              {t("running")}
            </span>
          ) : null}
        </div>
      ) : (
        <ConfirmationResult
          actions={actions}
          noteRef={noteRef}
          proposalId={data.proposalId}
          state={state}
        />
      )}
    </V2ChatCard>
  );
}
