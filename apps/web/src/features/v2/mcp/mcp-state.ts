import {
  sampleMcpPullDeltas,
  sampleMcpRecords,
  type McpBrain,
  type McpCompanyRecord,
  type McpFocusKey,
  type McpPullItem,
  type McpPulledSource,
} from "../sample-data/mcp";
import type { SampleCompanyId, SampleRoleId } from "../sample-data/shared";

export type McpPullResult = "added" | "nothingNew" | "failed";

export type McpState = Readonly<{
  records: Readonly<Record<SampleCompanyId, McpCompanyRecord>>;
  /** The company a pull is running for. Only one pull runs at a time. */
  pullingCompanyId: SampleCompanyId | null;
  lastPull: Readonly<{
    companyId: SampleCompanyId;
    result: McpPullResult;
  }> | null;
  /** Sources and Brain items the latest pulls added, shown as new. */
  newSourceIds: readonly string[];
  newItemIds: readonly string[];
  reconnectAsked: readonly SampleCompanyId[];
  inviteResent: readonly SampleCompanyId[];
}>;

export type McpAction = Readonly<{
  type:
    | "pullStarted"
    | "pullSucceeded"
    | "pullFailed"
    | "reconnectAsked"
    | "inviteResent";
  companyId: SampleCompanyId;
}>;

export function createMcpState(
  records: McpState["records"] = sampleMcpRecords,
): McpState {
  return {
    records,
    pullingCompanyId: null,
    lastPull: null,
    newSourceIds: [],
    newItemIds: [],
    reconnectAsked: [],
    inviteResent: [],
  };
}

export function focusKeyOf(roleId: SampleRoleId | null): McpFocusKey {
  return roleId ?? "company";
}

/** The Company Brain, or the Brain of the role in focus. Null when there is none. */
export function brainOf(
  record: McpCompanyRecord,
  roleId: SampleRoleId | null,
): McpBrain | null {
  return roleId === null
    ? record.companyBrain
    : (record.roleBrains[roleId] ?? null);
}

/** The pulled sources a focus can use, newest pull first. */
export function sourcesOf(
  record: McpCompanyRecord,
  roleId: SampleRoleId | null,
): readonly McpPulledSource[] {
  const key = focusKeyOf(roleId);

  return record.sources.filter((source) => source.focuses.includes(key));
}

/** How many items of a Brain cite a source. */
export function usedInCount(brain: McpBrain | null, sourceId: string): number {
  return (brain?.sections ?? []).reduce(
    (total, section) =>
      total + section.items.filter((item) => item.sourceId === sourceId).length,
    0,
  );
}

function withItem(brain: McpBrain, entry: McpPullItem): McpBrain {
  const exists = brain.sections.some(
    (section) => section.key === entry.sectionKey,
  );
  const sections = exists
    ? brain.sections.map((section) =>
        section.key === entry.sectionKey
          ? { ...section, items: [...section.items, entry.item] }
          : section,
      )
    : [...brain.sections, { key: entry.sectionKey, items: [entry.item] }];

  return { ...brain, sections };
}

/**
 * Adds what a pull brought back. A Brain that gains items becomes a new
 * version; none is edited in place. Items for a Brain the company does not
 * have are left out.
 */
function applyPull(
  state: McpState,
  companyId: SampleCompanyId,
): Pick<McpState, "records" | "newItemIds" | "newSourceIds"> & {
  result: Exclude<McpPullResult, "failed">;
} {
  const record = state.records[companyId];
  const delta = sampleMcpPullDeltas[companyId];
  const known = new Set(record.sources.map((source) => source.id));
  const sources = (delta?.sources ?? []).filter(
    (source) => !known.has(source.id),
  );
  const sourceIds = new Set(sources.map((source) => source.id));
  const items = (delta?.items ?? []).filter(
    (entry) =>
      entry.item.sourceId !== null && sourceIds.has(entry.item.sourceId),
  );
  const connector =
    record.connector.status === "notConnected"
      ? record.connector
      : { ...record.connector, lastPullAt: null };

  let companyBrain = record.companyBrain;
  let roleBrains = record.roleBrains;
  const added: string[] = [];
  const bumped = new Set<McpFocusKey>();

  for (const entry of items) {
    const current =
      entry.focus === "company"
        ? companyBrain
        : (roleBrains[entry.focus] ?? null);
    if (current === null) continue;
    const next = withItem(
      bumped.has(entry.focus)
        ? current
        : { ...current, version: current.version + 1, updatedAt: null },
      entry,
    );
    bumped.add(entry.focus);
    added.push(entry.item.id);
    if (entry.focus === "company") companyBrain = next;
    else roleBrains = { ...roleBrains, [entry.focus]: next };
  }

  return {
    result: sources.length === 0 ? "nothingNew" : "added",
    records: {
      ...state.records,
      [companyId]: {
        ...record,
        connector,
        companyBrain,
        roleBrains,
        sources: [...sources, ...record.sources],
      },
    },
    newSourceIds: [...state.newSourceIds, ...sources.map(({ id }) => id)],
    newItemIds: [...state.newItemIds, ...added],
  };
}

function append<T>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list : [...list, value];
}

export function mcpReducer(state: McpState, action: McpAction): McpState {
  const { companyId } = action;

  switch (action.type) {
    case "pullStarted":
      if (
        state.pullingCompanyId !== null ||
        state.records[companyId].connector.status !== "active"
      ) {
        return state;
      }
      return { ...state, pullingCompanyId: companyId, lastPull: null };
    case "pullSucceeded": {
      if (state.pullingCompanyId !== companyId) return state;
      const { result, ...applied } = applyPull(state, companyId);

      return {
        ...state,
        ...applied,
        pullingCompanyId: null,
        lastPull: { companyId, result },
      };
    }
    case "pullFailed":
      if (state.pullingCompanyId !== companyId) return state;
      return {
        ...state,
        pullingCompanyId: null,
        lastPull: { companyId, result: "failed" },
      };
    case "reconnectAsked":
      if (state.records[companyId].connector.status !== "inactive") {
        return state;
      }
      return {
        ...state,
        reconnectAsked: append(state.reconnectAsked, companyId),
      };
    case "inviteResent":
      if (state.records[companyId].connector.status !== "notConnected") {
        return state;
      }
      return { ...state, inviteResent: append(state.inviteResent, companyId) };
  }
}
