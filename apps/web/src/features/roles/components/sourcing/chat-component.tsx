"use client";

import { useTranslations } from "next-intl";
import { InfoIcon } from "lucide-react";

import type { SourcingChatTurnComponent } from "@provena/application";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";

import {
  CandidateCardsComponent,
  type CandidateCardsEnv,
} from "./candidate-cards-component";

type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/** What a `candidate_cards` component draws from: the cards the page read for
 * each run, and the chat around them. */
export type ChatComponentCards = Readonly<{
  data: Readonly<Record<string, SourcingChatCardsData>>;
  env: CandidateCardsEnv;
}>;

/**
 * One entry of a turn's `components`. The kinds the foundation can store are
 * closed, so the switch is exhaustive: a kind added to the contract fails to
 * compile here until it is placed. Five kinds draw today. Three more
 * (`question_options`, `proposal`, `run_status`) draw a neutral line until the
 * screens that own them replace it, and a component this
 * build cannot describe says so rather than vanishing. No text is rendered as
 * markup: every string is plain text.
 */
export function ChatComponent({
  cards,
  component,
  onSend,
  sendDisabled,
  turnId = null,
}: Readonly<{
  /** The cards of the page's runs; without it a `candidate_cards` component
   * says its cards are unavailable. */
  cards?: ChatComponentCards | undefined;
  component: SourcingChatTurnComponent;
  /** Sends a message as the Member, through the composer's own path. */
  onSend: (message: string) => void;
  sendDisabled: boolean;
  /** The turn the component is drawn in, which a decision on a card is
   * recorded against; null for a component that hangs on no stored turn. */
  turnId?: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");

  switch (component.kind) {
    case "text":
      return (
        <div className="flex flex-col gap-2">
          {component.paragraphs.map((paragraph, index) => (
            <p className="type-body break-words" key={index}>
              {paragraph}
            </p>
          ))}
        </div>
      );
    case "fact_list":
      return (
        <div className="flex flex-col gap-1">
          <p className="type-label text-muted-foreground">
            {component.title ?? t("components.factList.label")}
          </p>
          <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 type-body">
            {component.facts.map((fact, index) => (
              <div className="contents" key={index}>
                <dt className="min-w-0 break-words text-muted-foreground">
                  {fact.label}
                </dt>
                <dd className="min-w-0 break-words">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case "company_list":
      return <CompanyList component={component} t={t} />;
    case "suggested_actions":
      return (
        <ul
          aria-label={t("components.suggestedActions.label")}
          className="flex flex-wrap gap-2"
        >
          {component.actions.map((action) => (
            <li className="max-w-full min-w-0" key={action.id}>
              <Button
                className="h-auto min-h-11 max-w-full py-1.5 text-left break-words whitespace-normal lg:min-h-0"
                disabled={sendDisabled}
                onClick={() => onSend(action.message)}
                size="sm"
                type="button"
                variant="outline"
              >
                {action.label}
              </Button>
            </li>
          ))}
        </ul>
      );
    case "locked_notice":
      return (
        <Alert role="status">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{t("components.locked.crustEra")}</AlertDescription>
        </Alert>
      );
    case "question_options":
      return (
        <ChatComponentPlaceholder
          text={t("components.placeholder.questionOptions")}
        />
      );
    case "proposal":
      return (
        <ChatComponentPlaceholder text={t("components.placeholder.proposal")} />
      );
    case "run_status":
      return (
        <ChatComponentPlaceholder
          text={t("components.placeholder.runStatus")}
        />
      );
    case "candidate_cards":
      return (
        <CandidateCardsComponent
          data={cards?.data[component.runId]}
          env={cards?.env}
          strategyVersionId={component.strategyVersionId}
          turnId={turnId}
        />
      );
    case "unsupported":
      return <ChatComponentPlaceholder text={t("components.unsupported")} />;
  }
}

function CompanyList({
  component,
  t,
}: Readonly<{
  component: Extract<SourcingChatTurnComponent, { kind: "company_list" }>;
  t: Translate;
}>) {
  const label = component.title ?? t("components.companyList.label");
  return (
    <div className="flex flex-col gap-1">
      <p className="type-label break-words text-muted-foreground">{label}</p>
      <ul aria-label={label} className="flex flex-col gap-1.5">
        {component.companies.map((company) => (
          <li
            className="flex flex-col type-body"
            key={company.providerCompanyId}
          >
            <span className="font-medium break-words">{company.name}</span>
            {company.headcount === null ? null : (
              <span className="type-caption text-muted-foreground">
                {t("components.companyList.headcount", {
                  count: company.headcount,
                })}
              </span>
            )}
            {company.note === null ? null : (
              <span className="type-caption break-words text-muted-foreground">
                {company.note}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatComponentPlaceholder({ text }: Readonly<{ text: string }>) {
  return <p className="type-caption text-muted-foreground">{text}</p>;
}
