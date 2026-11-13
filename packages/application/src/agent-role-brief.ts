/**
 * PRO-583. A Role's context as bounded text for the agent: its Role Brain, its
 * Company's Brain and its job description. The database door leaves out
 * transcript lines, evidence, sources and contact fields, and reads each text
 * a margin past the length a model reads, so that an address or number that
 * straddles that length is still whole when it is masked. This module is the
 * port and the closed errors a caller maps. Masking personal data inside the
 * text, then cutting it, is the caller's job, because a model is the only
 * reader that needs it.
 */

import type { RoleLifecycleStatus } from "@provena/domain";

export const agentRoleBriefBrainStates = Object.freeze([
  "absent",
  "not_approved",
  "approved",
  "changed_since_approval",
] as const);
export type AgentRoleBriefBrainState =
  (typeof agentRoleBriefBrainStates)[number];

export const agentRoleBriefMaximumItems = 80;
/** The characters of one Brain item a model reads. */
export const agentRoleBriefMaximumItemLength = 600;
/** The characters of the job description a model reads. */
export const agentRoleBriefMaximumJobDescriptionLength = 8_000;
/** What the door reads past those two lengths, for masking to see across the cut. */
export const agentRoleBriefMaskingMargin = 256;
/** The most characters of one Brain item the door returns. */
export const agentRoleBriefReadItemLength =
  agentRoleBriefMaximumItemLength + agentRoleBriefMaskingMargin;
/** The most characters of the job description the door returns. */
export const agentRoleBriefReadJobDescriptionLength =
  agentRoleBriefMaximumJobDescriptionLength + agentRoleBriefMaskingMargin;

export type AgentRoleBriefItem = Readonly<{
  ordinal: number;
  section: string;
  text: string;
  /** True when the door cut `text`: the item is longer than what was read. */
  truncated: boolean;
}>;

export type AgentRoleBrief = Readonly<{
  companyBrain: Readonly<{
    itemCount: number;
    items: readonly AgentRoleBriefItem[];
    versionId: string | null;
    versionNumber: number | null;
  }>;
  companyId: string;
  companyName: string;
  companySlug: string;
  jobDescription: Readonly<{
    /** The full length of the job description, in characters. */
    characterCount: number;
    fetchStatus: string;
    sourceKind: "pasted_text" | "uploaded_file" | "url";
    /** Null while the text has not been read from its source. */
    text: string | null;
    /** True when the door cut `text`: `characterCount` is more than was read. */
    truncated: boolean;
    versionId: string;
  }> | null;
  roleBrain: Readonly<{
    itemCount: number;
    items: readonly AgentRoleBriefItem[];
    state: AgentRoleBriefBrainState;
    versionId: string | null;
    versionNumber: number | null;
  }>;
  roleId: string;
  roleStatus: RoleLifecycleStatus;
  roleTitle: string;
}>;

export type AgentRoleBriefActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type AgentRoleBriefOutcome =
  | Readonly<{ brief: AgentRoleBrief; outcome: "loaded" }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "role_not_found";
    }>;

export interface AgentRoleBriefPort {
  loadAgentRoleBrief(
    command: AgentRoleBriefActor & Readonly<{ roleId: string }>,
  ): Promise<AgentRoleBriefOutcome>;
}

export type LoadAgentRoleBriefResult =
  | Readonly<{ brief: AgentRoleBrief; ok: true }>
  | Readonly<{
      error: Readonly<
        | { code: "role_brief_forbidden"; kind: "forbidden" }
        | { code: "role_brief_role_not_found"; kind: "not_found" }
      >;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function loadAgentRoleBrief(
  port: AgentRoleBriefPort,
  query: AgentRoleBriefActor & Readonly<{ roleId: string }>,
): Promise<LoadAgentRoleBriefResult> {
  const notFound = Object.freeze({
    error: Object.freeze({
      code: "role_brief_role_not_found" as const,
      kind: "not_found" as const,
    }),
    ok: false as const,
  });
  if (!canonicalUuidPattern.test(query.roleId)) return notFound;

  const result = await port.loadAgentRoleBrief(query);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ brief: result.brief, ok: true as const });
    case "actor_forbidden":
      return Object.freeze({
        error: Object.freeze({
          code: "role_brief_forbidden" as const,
          kind: "forbidden" as const,
        }),
        ok: false as const,
      });
    case "invalid_request":
    case "role_not_found":
      return notFound;
  }
}
