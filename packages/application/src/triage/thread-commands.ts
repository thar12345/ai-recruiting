import type {
  ReplyLabel,
  TriageEdgeTag,
  TriageThreadState,
} from "@provena/domain";

import type { TriageActor } from "./ports.ts";

/**
 * `private.open_triage_thread`. Opening is not a decision: it takes no lock
 * version and writes no idempotency record, and a thread already open or
 * handled is left exactly as it is.
 */
export const openTriageThreadOutcomes = Object.freeze([
  "opened",
  "already_open",
  "not_found",
  "actor_forbidden",
] as const);

export type OpenTriageThreadOutcome = (typeof openTriageThreadOutcomes)[number];

export const relabelTriageThreadOutcomes = Object.freeze([
  "relabelled",
  "triage_conflict",
  "label_unchanged",
  "thread_unmatched",
  "awaiting_content",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type RelabelTriageThreadOutcome =
  (typeof relabelTriageThreadOutcomes)[number];

export const annotateReplyLabelEventOutcomes = Object.freeze([
  "annotated",
  "already_annotated",
  "not_your_correction",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type AnnotateReplyLabelEventOutcome =
  (typeof annotateReplyLabelEventOutcomes)[number];

export const tagTriageThreadOutcomes = Object.freeze([
  "tagged",
  "triage_conflict",
  "thread_unmatched",
  "invalid_tag",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type TagTriageThreadOutcome = (typeof tagTriageThreadOutcomes)[number];

export type OpenTriageThreadCommand = Readonly<{
  actor: TriageActor;
  conversationId: string;
  correlationId: string;
}>;

export type OpenTriageThreadPortResult =
  | Readonly<{
      outcome: Extract<OpenTriageThreadOutcome, "already_open" | "opened">;
      triageState: TriageThreadState;
    }>
  | Readonly<{
      outcome: Extract<
        OpenTriageThreadOutcome,
        "actor_forbidden" | "not_found"
      >;
    }>;

/**
 * A decision composed against a version someone else has since moved is a
 * conflict naming who moved it. The name is null when the newest change was a
 * reply rather than a Member, which the web reads as "Changed just now".
 */
export type TriageConflictResult = Readonly<{
  lastActorDisplayName: string | null;
  outcome: "triage_conflict";
  triageLockVersion: number;
}>;

export type RelabelTriageThreadCommand = Readonly<{
  actor: TriageActor;
  conversationId: string;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  label: ReplyLabel;
}>;

export type RelabelTriageThreadPortResult =
  | Readonly<{
      labelEventId: string;
      outcome: "relabelled";
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        RelabelTriageThreadOutcome,
        "relabelled" | "triage_conflict"
      >;
    }>;

/**
 * The note explains a Member's own newest correction. The event is its natural
 * key, so the same text replays and a different text is `already_annotated`.
 */
export type AnnotateReplyLabelEventCommand = Readonly<{
  actor: TriageActor;
  correlationId: string;
  labelEventId: string;
  note: string;
}>;

export type AnnotateReplyLabelEventPortResult =
  | Readonly<{ noteId: string; outcome: "annotated"; wasReplayed: boolean }>
  | Readonly<{ outcome: Exclude<AnnotateReplyLabelEventOutcome, "annotated"> }>;

export type TagTriageThreadCommand = Readonly<{
  actor: TriageActor;
  alternateAddress: string | null;
  conversationId: string;
  correlationId: string;
  detail: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
  type: TriageEdgeTag;
}>;

export type TagTriageThreadPortResult =
  | Readonly<{
      edgeCaseId: string;
      outcome: "tagged";
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<TagTriageThreadOutcome, "tagged" | "triage_conflict">;
    }>;

export interface TriageThreadCommandStorePort {
  readonly annotateReplyLabelEvent: (
    command: AnnotateReplyLabelEventCommand,
  ) => Promise<AnnotateReplyLabelEventPortResult>;
  readonly openTriageThread: (
    command: OpenTriageThreadCommand,
  ) => Promise<OpenTriageThreadPortResult>;
  readonly relabelTriageThread: (
    command: RelabelTriageThreadCommand,
  ) => Promise<RelabelTriageThreadPortResult>;
  readonly tagTriageThread: (
    command: TagTriageThreadCommand,
  ) => Promise<TagTriageThreadPortResult>;
}
