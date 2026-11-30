import {
  parseMemberContextPaste,
  parseMemberContextUpload,
  type MemberContextItemKind,
  type MemberContextItemSourceGroup,
} from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

/** What the add door answers: the item, or one closed refusal. No answer carries text. */
export type AddMemberContextItemPortResult =
  | Readonly<{
      outcome: "added";
      itemId: string;
      /** The extraction event this call wrote, for the post-commit wake. */
      outboxEventId: string;
    }>
  | Readonly<{
      /** The complete item that already held this text in this Company and scope. */
      outcome: "duplicate";
      itemId: string;
    }>
  | Readonly<{
      outcome:
        | "not_found"
        | "company_archived"
        | "role_archived"
        | "empty_content"
        | "invalid_text"
        | "too_large"
        | "idempotency_conflict"
        | "invalid_request"
        | "actor_forbidden";
    }>;

/** The door's answers, and the one a file can earn before the door is asked. */
export type AddMemberContextItemResult =
  AddMemberContextItemPortResult | Readonly<{ outcome: "unsupported_file" }>;

export type RemoveMemberContextItemResult =
  | Readonly<{
      outcome: "removed";
      itemId: string;
      /** The removal event this call wrote, for the post-commit wake. */
      outboxEventId: string;
    }>
  | Readonly<{ outcome: "already_removed"; itemId: string }>
  | Readonly<{
      outcome:
        "connector_item" | "not_found" | "invalid_request" | "actor_forbidden";
    }>;

export type ImportRoleInputsAsContextResult =
  | Readonly<{
      outcome: "imported";
      importedCount: number;
      /** Sources whose text a complete item already held. */
      duplicateCount: number;
      /** Sources too large or unusable, recorded so they are not tried again. */
      refusedCount: number;
      /** Sources are still waiting, and the next run finds them. */
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type AddMemberContextItemPortCommand = Readonly<{
  companyId: string;
  /** The Role the item is about, or null for the whole Company. */
  roleId: string | null;
  kind: MemberContextItemKind;
  sourceGroup: MemberContextItemSourceGroup;
  title: string;
  content: string;
  idempotencyKey: string;
  correlationId: string;
}>;

export interface ClientContextManualPort {
  addMemberContextItem(
    actor: OutreachActor,
    command: AddMemberContextItemPortCommand,
  ): Promise<AddMemberContextItemPortResult>;
  removeMemberContextItem(
    actor: OutreachActor,
    command: Readonly<{ itemId: string; correlationId: string }>,
  ): Promise<RemoveMemberContextItemResult>;
  importRoleInputsAsContext(
    command: Readonly<{ limit: number; correlationId: string }>,
  ): Promise<ImportRoleInputsAsContextResult>;
}

const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: unknown): boolean {
  return (
    typeof actor === "object" &&
    actor !== null &&
    isUuid(Reflect.get(actor, "actorMemberId")) &&
    isUuid(Reflect.get(actor, "actorAuthUserId"))
  );
}

/** One field of a source that came from a form, or undefined when it is not an object. */
function sourceField(source: unknown, name: string): unknown {
  return typeof source === "object" && source !== null
    ? Reflect.get(source, name)
    : undefined;
}

export type MemberContextItemSource =
  | Readonly<{ kind: "paste"; text: unknown }>
  | Readonly<{
      kind: "upload";
      bytes: Uint8Array;
      filename: string;
      mediaType: string;
    }>;

export type AddMemberContextItemCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  /** The Role to add to, or null for the whole Company. */
  roleId: unknown;
  source: MemberContextItemSource;
  itemKind: unknown;
  title: unknown;
  idempotencyKey: unknown;
  correlationId: unknown;
}>;

/**
 * Add pasted text or an uploaded `.md`, `.txt` or `.vtt` file to a Company or one of its Roles.
 * Everything the caller can get wrong, the ids, the kind, the title, the file's name, type and
 * encoding, its size and its text, is refused here with a named outcome and without calling the
 * port, so a refusal never reaches the database and never carries any text. The port is called with
 * the text exactly as given.
 */
export function addMemberContextItem(
  port: Pick<ClientContextManualPort, "addMemberContextItem">,
  command: AddMemberContextItemCommand,
): Promise<AddMemberContextItemResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  const sourceKind = sourceField(command.source, "kind");
  if (sourceKind !== "paste" && sourceKind !== "upload")
    return Promise.resolve(invalidRequest);
  const parsed =
    sourceKind === "paste"
      ? parseMemberContextPaste({
          kind: command.itemKind,
          title: command.title,
          text: sourceField(command.source, "text"),
        })
      : parseMemberContextUpload({
          kind: command.itemKind,
          title: command.title,
          bytes: sourceField(command.source, "bytes"),
          filename: sourceField(command.source, "filename"),
          mediaType: sourceField(command.source, "mediaType"),
        });
  if (!parsed.ok)
    return Promise.resolve(Object.freeze({ outcome: parsed.code }));
  return port.addMemberContextItem(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
    kind: parsed.value.kind,
    sourceGroup: parsed.value.sourceGroup,
    title: parsed.value.title,
    content: parsed.value.content,
    idempotencyKey: command.idempotencyKey,
    correlationId: command.correlationId,
  });
}

export type RemoveMemberContextItemCommand = Readonly<{
  actor: OutreachActor;
  itemId: unknown;
  correlationId: unknown;
}>;

/** Remove the text of a Member or imported item. A connector item is removed another way. */
export function removeMemberContextItem(
  port: Pick<ClientContextManualPort, "removeMemberContextItem">,
  command: RemoveMemberContextItemCommand,
): Promise<RemoveMemberContextItemResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.itemId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.removeMemberContextItem(command.actor, {
    itemId: command.itemId,
    correlationId: command.correlationId,
  });
}

export const roleInputImportLimitMaximum = 100;

export type ImportRoleInputsAsContextCommand = Readonly<{
  limit: unknown;
  correlationId: unknown;
}>;

/** One pass of the import of job descriptions and intake transcripts, of at most `limit` sources. */
export function importRoleInputsAsContext(
  port: Pick<ClientContextManualPort, "importRoleInputsAsContext">,
  command: ImportRoleInputsAsContextCommand,
): Promise<ImportRoleInputsAsContextResult> {
  if (
    typeof command.limit !== "number" ||
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > roleInputImportLimitMaximum ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.importRoleInputsAsContext({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}
