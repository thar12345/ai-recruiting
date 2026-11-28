"use client";

import { useTranslations } from "next-intl";
import { useReducer, useState } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import { sampleCompanies, sampleRoles } from "../../sample-data/shared";
import { mcpAddress, type McpFocus, type McpPreviewState } from "../mcp-focus";
import {
  brainOf,
  createMcpState,
  focusKeyOf,
  mcpReducer,
  sourcesOf,
} from "../mcp-state";
import { useMcpFormat } from "../use-mcp-format";
import { BrainCard } from "./brain-card";
import { ConnectionCard, type McpPullStatus } from "./connection-card";
import { McpFocusChips } from "./mcp-focus-chips";
import { PulledContextCard } from "./pulled-context-card";

type PendingRequest = Readonly<{
  kind: "reconnect" | "resend";
  companyId: McpFocus["companyId"];
}>;

/**
 * The MCP screen: each client's connector and the context it pulled. Pull
 * fresh context, Ask to reconnect and Resend invite are simulated in this
 * component's state, so what they add is lost on reload. `state` lets the
 * `?state=` preview reach the failed pull a click cannot.
 */
export function McpScreen({
  initialFocus,
  state,
}: Readonly<{ initialFocus: McpFocus; state: McpPreviewState }>) {
  const t = useTranslations("V2.Mcp");
  const assistants = useTranslations("V2.Mcp.assistant");
  const format = useMcpFormat();
  const { showToast } = useV2Shell();
  const [focus, setFocus] = useState(initialFocus);
  const [mcp, dispatch] = useReducer(mcpReducer, undefined, () =>
    createMcpState(),
  );
  const [pending, setPending] = useState<PendingRequest | null>(null);

  const record = mcp.records[focus.companyId];
  const { connector } = record;
  const company = sampleCompanies.find((item) => item.id === focus.companyId);
  const role = sampleRoles.find((item) => item.id === focus.roleId);
  const companyName = company?.name ?? "";
  const assistantName =
    connector.assistant === null ? null : assistants(connector.assistant);
  const brain = brainOf(record, focus.roleId);
  const sources = sourcesOf(record, focus.roleId);

  function changeFocus(next: McpFocus) {
    setFocus(next);
    history.replaceState(null, "", mcpAddress(next, state));
  }

  function pull() {
    if (mcp.pullingCompanyId !== null) return;
    const { companyId } = focus;

    dispatch({ type: "pullStarted", companyId });
    void simulateSampleRequest(null, { fail: state === "pull-fails" }).then(
      () => dispatch({ type: "pullSucceeded", companyId }),
      () => dispatch({ type: "pullFailed", companyId }),
    );
  }

  function request(kind: PendingRequest["kind"]) {
    if (pending !== null) return;
    const { companyId } = focus;

    setPending({ kind, companyId });
    void simulateSampleRequest(null).then(() => {
      dispatch({
        type: kind === "reconnect" ? "reconnectAsked" : "inviteResent",
        companyId,
      });
      setPending(null);
      showToast(
        kind === "reconnect"
          ? t("toast.reconnect", { name: companyName })
          : t("toast.resent", { name: companyName }),
      );
    });
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(record.connectorUrl);
      showToast(t("toast.copied"));
    } catch {
      showToast(t("toast.copyFailed"));
    }
  }

  function pullStatus(): McpPullStatus {
    if (mcp.pullingCompanyId === focus.companyId) {
      return {
        text: t("pull.running", { name: companyName }),
        tone: "hidden",
      };
    }
    const last = mcp.lastPull;
    if (last === null || last.companyId !== focus.companyId) {
      return { text: "", tone: "hidden" };
    }
    if (last.result === "failed")
      return { text: t("pull.failed"), tone: "error" };
    if (last.result === "nothingNew") {
      return { text: t("pull.nothingNew"), tone: "info" };
    }
    const key = focusKeyOf(focus.roleId);
    const count = sources.filter(
      (source) =>
        mcp.newSourceIds.includes(source.id) && source.focuses.includes(key),
    ).length;
    if (count === 0) return { text: t("pull.addedElsewhere"), tone: "info" };

    return {
      text: t("pull.added", {
        count,
        brain: t(role === undefined ? "pull.companyBrain" : "pull.roleBrain"),
      }),
      tone: "info",
    };
  }

  return (
    <div className="flex flex-col gap-5">
      <V2PageHeader title={t("title")} />
      <McpFocusChips
        onValueChange={changeFocus}
        statusOf={(companyId) => mcp.records[companyId].connector.status}
        value={focus}
      />
      <ConnectionCard
        assistantName={assistantName}
        busy={pending?.companyId === focus.companyId}
        companyName={companyName}
        format={format}
        inviteResent={mcp.inviteResent.includes(focus.companyId)}
        onCopyUrl={() => void copyUrl()}
        onPull={pull}
        onReconnect={() => request("reconnect")}
        onResend={() => request("resend")}
        pullDisabled={mcp.pullingCompanyId !== null}
        pulling={mcp.pullingCompanyId === focus.companyId}
        pullStatus={pullStatus()}
        reconnectAsked={mcp.reconnectAsked.includes(focus.companyId)}
        record={record}
      />
      {brain === null ? (
        <V2EmptyState
          title={t("empty.title")}
          description={t("empty.description", { name: companyName })}
        />
      ) : (
        <>
          <BrainCard
            brain={brain}
            format={format}
            inactive={connector.status === "inactive"}
            newItemIds={mcp.newItemIds}
            title={
              role === undefined
                ? t("brain.companyTitle", { name: companyName })
                : t("brain.roleTitle", { role: role.title })
            }
            withTime={role === undefined}
          />
          <PulledContextCard
            brain={brain}
            format={format}
            newSourceIds={mcp.newSourceIds}
            sources={sources}
          />
        </>
      )}
    </div>
  );
}
