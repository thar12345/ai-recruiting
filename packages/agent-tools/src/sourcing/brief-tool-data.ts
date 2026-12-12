import {
  loadAgentRoleBrief,
  loadSourcingBrief,
  type LoadAgentRoleBriefResult,
  type SaveSourcingBriefError,
  type SourcingBriefReadError,
  type SourcingBriefWriter,
} from "@provena/application";
import {
  emptySourcingBrief,
  sourcingBriefPendingItemKeys,
  toolResultDataSchemas,
  type SourcingBrief,
} from "@provena/contracts";
import {
  roleBrainSections,
  sourcingBriefItemKeys,
  sourcingBriefProgress,
  sourcingBriefQuestionsLeft,
  sourcingBriefReadiness,
  sourcingBriefReadinessBlockers,
  sourcingBriefSkipReasons,
  type RoleBrainApprovalState,
  type SourcingBriefItemKey,
} from "@provena/domain";
import { z } from "zod";

import type { ToolContext, ToolResult } from "../contract.ts";
import { jsonByteLength, maskedText } from "../model-text.ts";
import type { ToolFailure } from "../outcome-map.ts";
import { modelOutputByteLimit } from "../runner.ts";

export type SourcingBriefData = z.infer<
  typeof toolResultDataSchemas.sourcing_brief
>;

/** What the tools build a `sourcing_brief` result from. */
export type StoredBrief = Readonly<{
  brief: SourcingBrief;
  briefId: string | null;
  source: SourcingBriefWriter | null;
  versionNumber: number;
}>;

/**
 * Search proposals require a saved brief, the current Role Brain approval,
 * and no unanswered question card.
 */
export function briefData(
  roleId: string,
  stored: StoredBrief,
  roleBrainState: RoleBrainApprovalState,
) {
  const readiness = sourcingBriefReadiness(stored.brief, roleBrainState);
  return {
    brief: stored.brief,
    briefId: stored.briefId,
    progress: sourcingBriefProgress(stored.brief),
    readiness: {
      blockers: [...readiness.blockers],
      openItems: [...readiness.openItems],
      ready: stored.briefId !== null && readiness.ready,
    },
    roleId,
    source: stored.source,
    versionNumber: stored.versionNumber,
  } satisfies SourcingBriefData;
}

const readFailures = {
  sourcing_brief_forbidden: { code: "actor_forbidden", status: "refused" },
  sourcing_brief_not_found: { code: "not_found", status: "refused" },
  sourcing_brief_unreadable: { retryable: false, status: "unavailable" },
} as const satisfies Record<SourcingBriefReadError, ToolFailure>;

/** A read that did not succeed, as the tool result to return. */
export function briefReadFailure(
  code: SourcingBriefReadError,
): ToolResult<never> {
  const failure = readFailures[code];
  return failure.status === "refused"
    ? { code: failure.code, reason: code, status: "refused" }
    : {
        reason: code,
        retryable: failure.retryable,
        status: "unavailable",
      };
}

/** The Role Brain of a Role as the brief's citations read it. */
export async function readRoleBrainVersion(
  ctx: ToolContext,
  roleId: string,
): Promise<LoadAgentRoleBriefResult> {
  return loadAgentRoleBrief(ctx.ports, { ...ctx.actor, roleId });
}

/**
 * The Role Brain's state and current version, which readiness and a citation
 * need, or the refusal when the Role cannot be read.
 */
export async function readRoleBrainGate(
  ctx: ToolContext,
  roleId: string,
): Promise<
  | Readonly<{
      ok: true;
      state: RoleBrainApprovalState;
      versionId: string | null;
      salaryTexts: readonly string[];
    }>
  | Readonly<{ failure: ToolResult<never>; ok: false }>
> {
  const role = await readRoleBrainVersion(ctx, roleId);
  if (!role.ok) {
    return {
      failure: {
        code: role.error.kind === "forbidden" ? "actor_forbidden" : "not_found",
        reason: role.error.code,
        status: "refused",
      },
      ok: false,
    };
  }
  return {
    ok: true,
    state: role.brief.roleBrain.state,
    versionId: role.brief.roleBrain.versionId,
    salaryTexts: role.brief.roleBrain.items
      .filter((item) => item.section === "salary_band" && !item.truncated)
      .map((item) => item.text),
  };
}

/**
 * The newest stored version of the Role's brief in this chat, or an empty one
 * at version 0 when none is stored yet.
 */
export async function readStoredBrief(
  ctx: ToolContext,
  roleId: string,
  roleBrainVersionId: () => Promise<string | null>,
): Promise<
  | Readonly<{ ok: true; stored: StoredBrief }>
  | Readonly<{ failure: ToolResult<never>; ok: false }>
> {
  const loaded = await loadSourcingBrief(ctx.ports, {
    ...ctx.actor,
    conversationId: ctx.agent.conversationId,
    roleId,
  });
  if (!loaded.ok) {
    return { failure: briefReadFailure(loaded.error.code), ok: false };
  }
  if (loaded.state === "loaded") {
    return {
      ok: true,
      stored: {
        brief: loaded.brief,
        briefId: loaded.briefId,
        source: loaded.source,
        versionNumber: loaded.versionNumber,
      },
    };
  }
  return {
    ok: true,
    stored: {
      brief: emptySourcingBrief(await roleBrainVersionId()),
      briefId: null,
      source: null,
      versionNumber: 0,
    },
  };
}

const saveFailures = {
  sourcing_brief_company_ungrounded: ["invalid_input", "company_ungrounded"],
  sourcing_brief_conversation_archived: [
    "state_conflict",
    "conversation_archived",
  ],
  sourcing_brief_education_citation: [
    "invalid_input",
    "education_citation_invalid",
  ],
  sourcing_brief_forbidden: ["actor_forbidden", "sourcing_brief_forbidden"],
  sourcing_brief_invalid: ["invalid_input", "invalid_brief"],
  sourcing_brief_not_found: ["not_found", "sourcing_brief_not_found"],
  sourcing_brief_protected_attribute: ["invalid_input", "protected_attribute"],
  sourcing_brief_role_archived: ["state_conflict", "role_archived"],
  sourcing_brief_role_not_in_focus: ["scope_mismatch", "role_not_in_focus"],
  sourcing_brief_turn_running: ["state_conflict", "turn_running"],
} as const;

/**
 * A save that did not succeed, as the tool result to return. The reason is a
 * short token and never names a company or quotes the brief; the conflict
 * names the versions so the model reads the brief again.
 */
export function briefSaveFailure(
  roleId: string,
  expectedVersion: number,
  error: SaveSourcingBriefError,
): ToolResult<never> {
  if (error.code === "sourcing_brief_conflict") {
    return {
      reason: "stale_version",
      resource: {
        currentLockVersion: String(error.currentVersion),
        expectedLockVersion: String(expectedVersion),
        resourceId: roleId,
        resourceType: "agent_sourcing_brief",
      },
      status: "conflict",
    };
  }
  if (error.code === "sourcing_brief_role_brain_not_ready") {
    return { code: "state_conflict", reason: error.missing, status: "refused" };
  }
  if (error.code === "sourcing_brief_role_brain_citation") {
    return { code: "invalid_input", reason: error.problem, status: "refused" };
  }
  const [code, reason] = saveFailures[error.code];
  return { code, reason, status: "refused" };
}

// ---------------------------------------------------------------------------
// What the model reads
// ---------------------------------------------------------------------------

const modelItem = z.strictObject({
  answer: z.record(z.string(), z.json()).nullable(),
  cited: z
    .array(
      z.strictObject({
        ordinal: z.int().min(0),
        section: z.enum(roleBrainSections),
      }),
    )
    .max(10)
    .describe("Role Brain lines the answer rests on."),
  skipReason: z.enum(sourcingBriefSkipReasons).nullable(),
  source: z.enum(["agent", "company_brain", "member", "role_brain"]).nullable(),
  status: z.enum(["answered", "open", "skipped"]),
});

const modelBriefBlockers = [
  ...sourcingBriefReadinessBlockers,
  "brief_missing",
] as const;

export const modelBriefOutput = z.strictObject({
  items: z.strictObject({
    company_type: modelItem,
    compensation: modelItem,
    education: modelItem.extend({
      requiredBecause: z
        .enum(["member", "none", "role_brain"])
        .describe("Why education is required, or none."),
    }),
    excluded_companies: modelItem,
    location: modelItem,
    must_haves: modelItem,
    seniority: modelItem,
    target_companies: modelItem,
  }),
  notReadyBecause: z
    .array(z.enum(modelBriefBlockers))
    .max(modelBriefBlockers.length),
  openItems: z.array(z.enum(sourcingBriefItemKeys)).max(8),
  progress: z.strictObject({
    aboutTotal: z.int().min(0),
    questionNumber: z.int().min(0),
  }),
  questionsLeft: z.int().min(0).max(6),
  ready: z.boolean(),
  roleId: z.guid(),
  truncated: z.boolean(),
  versionNumber: z.int().min(0),
  waitingOn: z.array(z.enum(sourcingBriefItemKeys)).max(3),
});
export type ModelBrief = z.infer<typeof modelBriefOutput>;

type Level = Readonly<{ list: number; text: number }>;
/** Tighter limits on lists and text, tried in order until the projection fits. */
const levels: readonly Level[] = Object.freeze([
  { list: 12, text: 120 },
  { list: 8, text: 80 },
  { list: 5, text: 50 },
  { list: 3, text: 30 },
  { list: 1, text: 16 },
]);

type Cut = { value: boolean };

function projected(value: unknown, level: Level, cut: Cut): unknown {
  if (typeof value === "string") {
    const text = maskedText(value, level.text);
    if (text !== value) cut.value = true;
    return text;
  }
  if (Array.isArray(value)) {
    if (value.length > level.list) cut.value = true;
    return value
      .slice(0, level.list)
      .map((entry: unknown) => projected(entry, level, cut));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        projected(entry, level, cut),
      ]),
    );
  }
  return value;
}

type ModelItem = ModelBrief["items"]["target_companies"];

function modelItemOf(
  item: Readonly<{
    answer: unknown;
    citations: readonly Readonly<{ ordinal: number; section: string }>[];
    skipReason: unknown;
    source: unknown;
    status: string;
  }>,
  level: Level,
  cut: Cut,
): ModelItem {
  if (item.citations.length > level.list) cut.value = true;
  return {
    answer:
      item.answer === null
        ? null
        : (projected(item.answer, level, cut) as Record<string, never>),
    cited: item.citations.slice(0, level.list).map(({ ordinal, section }) => ({
      ordinal,
      section: section as ModelItem["cited"][number]["section"],
    })),
    skipReason: item.skipReason as ModelItem["skipReason"],
    source: item.source as ModelItem["source"],
    status: item.status as ModelItem["status"],
  };
}

function modelItems(
  items: SourcingBrief["items"],
  level: Level,
  cut: Cut,
  withAnswers: boolean,
): ModelBrief["items"] {
  const of = <Item extends SourcingBrief["items"][SourcingBriefItemKey]>(
    item: Item,
  ) => modelItemOf(withAnswers ? item : { ...item, answer: null }, level, cut);
  return {
    company_type: of(items.company_type),
    compensation: of(items.compensation),
    education: {
      ...of(items.education),
      requiredBecause: items.education.requiredBecause?.kind ?? "none",
    },
    excluded_companies: of(items.excluded_companies),
    location: of(items.location),
    must_haves: of(items.must_haves),
    seniority: of(items.seniority),
    target_companies: of(items.target_companies),
  };
}

/**
 * The brief as the model reads it: every item's status, skip reason, source,
 * citations and answer, with lists and text cut, and personal data masked,
 * until the whole fits the 4 KiB projection. `truncated` says something was
 * left out; the full brief is on the card and one `sourcing_get_brief` away.
 */
export function modelBrief(data: SourcingBriefData): ModelBrief {
  const notReadyBecause: ModelBrief["notReadyBecause"] = [
    ...(data.readiness.blockers ?? []),
  ];
  if (data.briefId === null) notReadyBecause.push("brief_missing");
  const summary = {
    notReadyBecause,
    openItems: data.readiness.openItems ?? [],
    progress: data.progress,
    questionsLeft: sourcingBriefQuestionsLeft(data.brief),
    ready: data.readiness.ready,
    roleId: data.roleId,
    versionNumber: data.versionNumber,
    waitingOn: [...sourcingBriefPendingItemKeys(data.brief.pendingQuestion)],
  };
  for (const level of levels) {
    const cut: Cut = { value: false };
    const candidate: ModelBrief = {
      items: modelItems(data.brief.items, level, cut, true),
      ...summary,
      truncated: cut.value,
    };
    if (jsonByteLength(candidate) <= modelOutputByteLimit - 64)
      return candidate;
  }
  const last = levels.at(-1)!;
  const cut: Cut = { value: true };
  return {
    items: modelItems(data.brief.items, last, cut, false),
    ...summary,
    truncated: true,
  };
}
