"use client";

import { useState, type ReactNode } from "react";

import { useTranslations } from "next-intl";

import type { ToolResultKind } from "@provena/contracts";

import { Button } from "@/components/ui/button";
import {
  companyDetailBareFixture,
  companyDetailFixture,
  companyListEmptyFixture,
  companyListFixture,
  conflictFixture,
  conversationFocusClearedFixture,
  conversationFocusCompanyFixture,
  conversationFocusFixture,
  displayCompanyListFixture,
  displayFactListFixture,
  displaySuggestedActionsFixture,
  displayTextFixture,
  memberIdentityFixture,
  memberIdentityUnnamedFixture,
  okCall,
  roleDetailCompleteFixture,
  roleDetailIncompleteFixture,
  roleListCompanyFixture,
  roleListDashboardFixture,
  roleListEmptyFixture,
  stateCall,
} from "@/features/chat/chat-fixtures";
import type { ChatPart } from "@/features/chat/chat-part-contract";
import { ChatSidePanel } from "@/features/chat/components/chat-side-panel";
import {
  ChatSidePanelEmpty,
  ChatSidePanelError,
  ChatSidePanelLoading,
} from "@/features/chat/components/chat-side-panel-states";
import { ProposalCardShell } from "@/features/chat/components/proposal-card-shell";
import { RoleCard } from "@/features/chat/components/role-card";
import { SuppressedLabel } from "@/features/chat/components/suppressed-label";
import {
  ChatPartView,
  ToolResultView,
} from "@/features/chat/components/tool-result";
import { TurnNotice } from "@/features/chat/components/turn-notice";
import { toToolCallView } from "@/features/chat/tool-result-view-model";

type GroupId =
  | "cancelled"
  | "companyCard"
  | "companyList"
  | "conflict"
  | "conversationFocus"
  | "conversationTitle"
  | "detailsExpired"
  | "factList"
  | "interrupted"
  | "memberIdentity"
  | "proposalShell"
  | "providerCompanies"
  | "refusal"
  | "roleCard"
  | "roleList"
  | "sidePanel"
  | "stopped"
  | "suggestedActions"
  | "suppressed"
  | "text"
  | "unavailable"
  | "unsupported";

type StateId =
  | "attachedActions"
  | "cleared"
  | "companyOnly"
  | "companyRows"
  | "dashboardRows"
  | "default"
  | "disabled"
  | "empty"
  | "enabled"
  | "error"
  | "idle"
  | "loading"
  | "nameUnknown"
  | "pending"
  | "ready"
  | "refusedNotFound"
  | "refusedSuppressed"
  | "retrying"
  | "setupComplete"
  | "setupIncomplete"
  | "unavailableFinal"
  | "unavailableRetryable"
  | "withLogoAndDomain"
  | "withoutDomain";

const noop = () => undefined;

function Group({
  children,
  group,
}: Readonly<{ children: ReactNode; group: GroupId }>) {
  const t = useTranslations("DesignSystem.chatKit");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="font-heading type-card-title font-semibold">
        {t(`groups.${group}`)}
      </h3>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">{children}</div>
    </div>
  );
}

function Sample({
  children,
  state,
}: Readonly<{ children: ReactNode; state: StateId }>) {
  const t = useTranslations("DesignSystem.chatKit");
  return (
    <figure className="flex min-w-0 flex-col gap-2 rounded-xl border bg-background p-3">
      <figcaption className="type-caption text-muted-foreground">
        {t(`states.${state}`)}
      </figcaption>
      {children}
    </figure>
  );
}

function Section({
  children,
  section,
}: Readonly<{
  children: ReactNode;
  section: "display" | "notices" | "panel" | "proposal" | "toolResults";
}>) {
  const t = useTranslations("DesignSystem.chatKit.sections");
  return (
    <section
      aria-label={t(`${section}.title`)}
      className="flex min-w-0 flex-col gap-6"
    >
      <div className="max-w-2xl">
        <h2 className="font-heading type-section-title font-semibold">
          {t(`${section}.title`)}
        </h2>
        <p className="type-body text-muted-foreground">
          {t(`${section}.description`)}
        </p>
      </div>
      {children}
    </section>
  );
}

const running = { status: "running" } as const;

function loading(kind: ToolResultKind) {
  return <ToolResultView call={stateCall(kind, running)} />;
}

function refused(kind: ToolResultKind, code: "not_found" | "suppressed") {
  return (
    <ToolResultView
      call={stateCall(kind, { code, reason: code, status: "refused" })}
    />
  );
}

type PanelBody = "empty" | "error" | "loading" | "ready";

function ToolResults() {
  return (
    <Section section="toolResults">
      <Group group="memberIdentity">
        <Sample state="loading">{loading("member_identity")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("member_identity", memberIdentityFixture)}
          />
        </Sample>
        <Sample state="nameUnknown">
          <ToolResultView
            call={okCall("member_identity", memberIdentityUnnamedFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("member_identity", "not_found")}
        </Sample>
      </Group>
      <Group group="conversationFocus">
        <Sample state="loading">{loading("conversation_focus")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusFixture)}
          />
        </Sample>
        <Sample state="companyOnly">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusCompanyFixture)}
          />
        </Sample>
        <Sample state="cleared">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusClearedFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("conversation_focus", "not_found")}
        </Sample>
      </Group>
      <Group group="conversationTitle">
        <Sample state="loading">{loading("conversation_title")}</Sample>
        <Sample state="unavailableFinal">
          <ToolResultView
            call={stateCall("conversation_title", {
              reason: "tool_failed",
              retryable: false,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="companyList">
        <Sample state="loading">{loading("company_list")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("company_list", companyListFixture)} />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("company_list", companyListEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedSuppressed">
          {refused("company_list", "suppressed")}
        </Sample>
        <Sample state="unavailableRetryable">
          <ToolResultView
            call={stateCall("company_list", {
              reason: "provider_unavailable",
              retryable: true,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="companyCard">
        <Sample state="loading">{loading("company_detail")}</Sample>
        <Sample state="withLogoAndDomain">
          <ToolResultView
            call={okCall("company_detail", companyDetailFixture)}
          />
        </Sample>
        <Sample state="withoutDomain">
          <ToolResultView
            call={okCall("company_detail", companyDetailBareFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("company_detail", "not_found")}
        </Sample>
      </Group>
      <Group group="roleList">
        <Sample state="loading">{loading("role_list")}</Sample>
        <Sample state="dashboardRows">
          <ToolResultView
            call={okCall("role_list", roleListDashboardFixture)}
          />
        </Sample>
        <Sample state="companyRows">
          <ToolResultView call={okCall("role_list", roleListCompanyFixture)} />
        </Sample>
        <Sample state="empty">
          <ToolResultView call={okCall("role_list", roleListEmptyFixture)} />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_list", "not_found")}
        </Sample>
      </Group>
      <Group group="roleCard">
        <Sample state="loading">{loading("role_detail")}</Sample>
        <Sample state="setupComplete">
          <ToolResultView
            call={okCall("role_detail", roleDetailCompleteFixture)}
          />
        </Sample>
        <Sample state="setupIncomplete">
          <ToolResultView
            call={okCall("role_detail", roleDetailIncompleteFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_detail", "not_found")}
        </Sample>
      </Group>
    </Section>
  );
}

const textPart: ChatPart = { component: displayTextFixture, type: "display" };
const factListPart: ChatPart = {
  component: displayFactListFixture,
  type: "display",
};
const providerCompaniesPart: ChatPart = {
  component: displayCompanyListFixture,
  type: "display",
};
const suggestedActionsPart: ChatPart = {
  component: displaySuggestedActionsFixture,
  type: "display",
};

function DisplayParts() {
  return (
    <Section section="display">
      <Group group="text">
        <Sample state="default">
          <ChatPartView onSend={noop} part={textPart} sendDisabled={false} />
        </Sample>
      </Group>
      <Group group="factList">
        <Sample state="default">
          <ChatPartView
            onSend={noop}
            part={factListPart}
            sendDisabled={false}
          />
        </Sample>
      </Group>
      <Group group="providerCompanies">
        <Sample state="attachedActions">
          <ChatPartView
            attachedActions={displaySuggestedActionsFixture}
            onSend={noop}
            part={providerCompaniesPart}
            sendDisabled={false}
          />
        </Sample>
      </Group>
      <Group group="suggestedActions">
        <Sample state="enabled">
          <ChatPartView
            onSend={noop}
            part={suggestedActionsPart}
            sendDisabled={false}
          />
        </Sample>
        <Sample state="disabled">
          <ChatPartView
            onSend={noop}
            part={suggestedActionsPart}
            sendDisabled
          />
        </Sample>
      </Group>
    </Section>
  );
}

function Notices() {
  return (
    <Section section="notices">
      <Group group="conflict">
        <Sample state="default">
          <ToolResultView
            call={stateCall("role_detail", {
              reason: "stale_version",
              resource: conflictFixture,
              status: "conflict",
            })}
          />
        </Sample>
      </Group>
      <Group group="refusal">
        <Sample state="refusedNotFound">
          {refused("role_detail", "not_found")}
        </Sample>
        <Sample state="refusedSuppressed">
          {refused("role_detail", "suppressed")}
        </Sample>
      </Group>
      <Group group="unavailable">
        <Sample state="unavailableRetryable">
          <ToolResultView
            call={stateCall("role_list", {
              reason: "database_unavailable",
              retryable: true,
              status: "unavailable",
            })}
          />
        </Sample>
        <Sample state="unavailableFinal">
          <ToolResultView
            call={stateCall("role_list", {
              reason: "gate_closed",
              retryable: false,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="cancelled">
        <Sample state="default">
          <ToolResultView
            call={stateCall("company_list", { status: "cancelled" })}
          />
        </Sample>
      </Group>
      <Group group="stopped">
        <Sample state="default">
          <TurnNotice kind="stopped" />
        </Sample>
      </Group>
      <Group group="interrupted">
        <Sample state="idle">
          <TurnNotice kind="interrupted" onRetry={noop} retrying={false} />
        </Sample>
        <Sample state="retrying">
          <TurnNotice kind="interrupted" onRetry={noop} retrying />
        </Sample>
      </Group>
      <Group group="detailsExpired">
        <Sample state="default">
          <ToolResultView
            call={stateCall("role_detail", { status: "redacted" })}
          />
        </Sample>
      </Group>
      <Group group="suppressed">
        <Sample state="default">
          <div>
            <SuppressedLabel />
          </div>
        </Sample>
      </Group>
      <Group group="unsupported">
        <Sample state="default">
          <ChatPartView
            onSend={noop}
            part={{ type: "unsupported" }}
            sendDisabled={false}
          />
        </Sample>
      </Group>
    </Section>
  );
}

function Proposals() {
  const detail = toToolCallView(
    okCall("role_detail", roleDetailIncompleteFixture),
  );
  return (
    <Section section="proposal">
      <Group group="proposalShell">
        <Sample state="loading">
          <ProposalCardShell state="loading" />
        </Sample>
        <Sample state="pending">
          <ProposalCardShell state="pending">
            {detail.kind === "role_detail" && detail.view.state === "ready" ? (
              <RoleCard model={detail.view.model} />
            ) : null}
          </ProposalCardShell>
        </Sample>
        <Sample state="error">
          <ProposalCardShell state="error" />
        </Sample>
      </Group>
    </Section>
  );
}

function SidePanelDemo() {
  const t = useTranslations("DesignSystem.chatKit");
  const [body, setBody] = useState<PanelBody | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);

  function open(next: PanelBody, trigger: HTMLElement) {
    setOpener(trigger);
    setBody(next);
  }

  return (
    <Section section="panel">
      <Group group="sidePanel">
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button
            onClick={(event) => {
              open("ready", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openReady")}
          </Button>
          <Button
            onClick={(event) => {
              open("loading", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openLoading")}
          </Button>
          <Button
            onClick={(event) => {
              open("empty", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openEmpty")}
          </Button>
          <Button
            onClick={(event) => {
              open("error", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openError")}
          </Button>
        </div>
      </Group>
      <ChatSidePanel
        description={t("panel.description")}
        finalFocus={() => opener ?? true}
        onOpenChange={(next) => {
          if (!next) setBody(null);
        }}
        open={body !== null}
        title={t("panel.title")}
      >
        {body === "ready" ? (
          <>
            <ToolResultView
              call={okCall("role_detail", roleDetailIncompleteFixture)}
            />
            <ChatPartView
              onSend={noop}
              part={factListPart}
              sendDisabled={false}
            />
          </>
        ) : null}
        {body === "loading" ? <ChatSidePanelLoading /> : null}
        {body === "empty" ? <ChatSidePanelEmpty /> : null}
        {body === "error" ? <ChatSidePanelError /> : null}
      </ChatSidePanel>
    </Section>
  );
}

/** Every chat component in every state, drawn through the real renderer. */
export function ChatSpecimens() {
  return (
    <div className="flex min-w-0 flex-col gap-14">
      <ToolResults />
      <DisplayParts />
      <Notices />
      <Proposals />
      <SidePanelDemo />
    </div>
  );
}
