import {
  campaignBodyMaximumCharacters,
  campaignSubjectMaximumCharacters,
  campaignVariableNames,
  composeSenderClosing,
  deriveSendingStepGapDelays,
  normalizeSendingIdentity,
  validateCampaignSequenceShape,
  type CampaignBodyInline,
  type CampaignBodyModel,
  type CampaignBodyPhrase,
  type SenderClosingInput,
} from "@provena/domain";

import type { CampaignBodySanitizerPort } from "../campaign-copy.ts";
import {
  resolveCampaignBodyModel,
  resolveCampaignText,
  type CampaignVariableValues,
} from "../campaign-copy-resolution.ts";
import type { CampaignStepSnapshot } from "../campaign-sequence.ts";

const providerFirstNameToken = "{{firstName}}";
const serializerVersion = "sending-copy-v1";

export type ProviderCampaignCopyLimits = Readonly<{
  /** Optional provider evidence can tighten, never relax, Provena's limits. */
  bodyMaximumCharacters: number;
  subjectMaximumCharacters: number;
}>;

export type ProviderCampaignCopyInput = Readonly<{
  versionId: string;
  steps: readonly Pick<
    CampaignStepSnapshot,
    "id" | "position" | "dayOffset" | "subject" | "body"
  >[];
  sender: SenderClosingInput & Readonly<{ inboxId: string }>;
  roleTitle: string;
  providerLimits?: ProviderCampaignCopyLimits;
}>;

export type SerializedProviderEmailStep = Readonly<{
  type: "email";
  /** Instantly's delay is before the NEXT email; the terminal step has zero. */
  delay: number;
  delay_unit: "days";
  variants: readonly [Readonly<{ subject: string; body: string }>];
}>;

export type ProviderCampaignSerialization = Readonly<{
  serializerVersion: typeof serializerVersion;
  sourceVersionId: string;
  senderSnapshot: SenderClosingInput & Readonly<{ inboxId: string }>;
  roleTitle: string;
  sourceSteps: readonly Readonly<{
    sourceStepId: string;
    position: number;
    dayOffset: number;
  }>[];
  sequences: readonly [
    Readonly<{ steps: readonly SerializedProviderEmailStep[] }>,
  ];
  /** Hashes the canonical provider sequence payload, never a mutable pointer. */
  payloadSha256: string;
}>;

export type ProviderCampaignSerializationResult =
  | Readonly<{ ok: true; value: ProviderCampaignSerialization }>
  | Readonly<{
      ok: false;
      code:
        | "invalid_source"
        | "invalid_sender"
        | "invalid_context"
        | "invalid_limits"
        | "invalid_sequence"
        | "copy_refused"
        | "body_not_canonical"
        | "unresolved_variable"
        | "body_too_long"
        | "subject_too_long";
      stepNumber: number | null;
    }>;

type RefusalCode = Extract<
  ProviderCampaignSerializationResult,
  { ok: false }
>["code"];
const refuse = (
  code: RefusalCode,
  stepNumber: number | null = null,
): ProviderCampaignSerializationResult =>
  Object.freeze({ ok: false, code, stepNumber });
const identity = (value: string) =>
  value.trim() !== "" && value.trim() === value;
const safeFact = (value: string) =>
  value.trim() !== "" && !/[{}\p{Cc}\p{Cf}]/u.test(value);

function hasUnsupportedBraces(text: string): boolean {
  let remaining = text;
  for (const token of campaignVariableNames)
    remaining = remaining.replaceAll(token, "");
  return /[{}]/u.test(remaining);
}

function textRuns(model: CampaignBodyModel): readonly string[] {
  const result: string[] = [];
  const inline = (nodes: readonly CampaignBodyInline[]) => {
    for (const node of nodes) {
      if (node.kind === "text") result.push(node.text);
      else if (node.kind === "link")
        for (const child of node.children)
          if (child.kind === "text") result.push(child.text);
    }
  };
  for (const block of model) {
    if (block.kind === "paragraph") inline(block.children);
    else for (const item of block.items) inline(item.children);
  }
  return result;
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function phrases(nodes: readonly CampaignBodyPhrase[]): string {
  return nodes
    .map((node) => (node.kind === "break" ? "<br />" : escapeText(node.text)))
    .join("");
}
function inlines(nodes: readonly CampaignBodyInline[]): string {
  return nodes
    .map((node) =>
      node.kind === "link"
        ? `<a href="${escapeText(node.href).replaceAll('"', "&quot;")}">${phrases(node.children)}</a>`
        : phrases([node]),
    )
    .join("");
}
function bodyHtml(model: CampaignBodyModel): string {
  return model
    .map((block) =>
      block.kind === "paragraph"
        ? `<p>${inlines(block.children)}</p>`
        : `<ul>${block.items.map((item) => `<li>${inlines(item.children)}</li>`).join("")}</ul>`,
    )
    .join("");
}

/**
 * Pure preparation over immutable saved inputs. The sanitizer remains the source
 * boundary; this module emits only p/ul/li/a/br and escapes resolved text. It does
 * not save copy, read a current pointer, call a provider or authorize activation.
 * The async step is deterministic SHA-256 computation, not network I/O.
 */
export async function serializeProviderCampaign(
  source: ProviderCampaignCopyInput,
  sanitizer: CampaignBodySanitizerPort,
): Promise<ProviderCampaignSerializationResult> {
  // Copy before the digest yields: caller mutation cannot mix a payload from
  // one saved version with metadata from another version or sender.
  const input: ProviderCampaignCopyInput = Object.freeze({
    versionId: source.versionId,
    roleTitle: source.roleTitle,
    sender: Object.freeze({ ...source.sender }),
    steps: Object.freeze(
      source.steps.map((step) => Object.freeze({ ...step })),
    ),
    ...(source.providerLimits === undefined
      ? {}
      : { providerLimits: Object.freeze({ ...source.providerLimits }) }),
  });
  if (
    !identity(input.versionId) ||
    !identity(input.sender.inboxId) ||
    input.steps.some((step) => !identity(step.id)) ||
    new Set(input.steps.map((step) => step.id)).size !== input.steps.length
  )
    return refuse("invalid_source");
  if (
    !normalizeSendingIdentity(input.sender).ok ||
    ![input.sender.firstName, input.sender.lastName, input.sender.title].every(
      safeFact,
    )
  )
    return refuse("invalid_sender");
  if (![input.sender.companyName, input.roleTitle].every(safeFact))
    return refuse("invalid_context");
  const limits = input.providerLimits;
  if (
    limits !== undefined &&
    [limits.bodyMaximumCharacters, limits.subjectMaximumCharacters].some(
      (limit) => !Number.isSafeInteger(limit) || limit < 1,
    )
  )
    return refuse("invalid_limits");
  const bodyLimit = Math.min(
    campaignBodyMaximumCharacters,
    limits?.bodyMaximumCharacters ?? campaignBodyMaximumCharacters,
  );
  const subjectLimit = Math.min(
    campaignSubjectMaximumCharacters,
    limits?.subjectMaximumCharacters ?? campaignSubjectMaximumCharacters,
  );
  const delays = deriveSendingStepGapDelays(
    input.steps.map((step) => step.dayOffset),
  );
  if (
    !delays.ok ||
    validateCampaignSequenceShape(input.steps).length > 0 ||
    input.steps.some((step, index) => step.position !== index + 1)
  )
    return refuse("invalid_sequence");

  const values: CampaignVariableValues = Object.freeze({
    "{first_name}": providerFirstNameToken,
    "{sender_first_name}": input.sender.firstName,
    "{sender_title}": input.sender.title,
    "{role_title}": input.roleTitle,
    "{company_name}": input.sender.companyName,
  });
  const closing = composeSenderClosing(input.sender);
  const closingHtml = `<p>${closing.split("\n").map(escapeText).join("<br />")}</p>`;
  const serializedSteps: SerializedProviderEmailStep[] = [];
  for (const [index, step] of input.steps.entries()) {
    const sanitized = sanitizer.sanitizeBody(step.body);
    if (!sanitized.ok) return refuse("copy_refused", step.position);
    // Stored source is canonical already. Never silently wrap bare top-level
    // text or change previously reviewed copy while preparing provider output.
    if (sanitized.html !== step.body)
      return refuse("body_not_canonical", step.position);
    if (
      textRuns(sanitized.model).some(hasUnsupportedBraces) ||
      (step.subject !== null &&
        (hasUnsupportedBraces(step.subject) ||
          /[\p{Cc}\p{Cf}]/u.test(step.subject)))
    )
      return refuse("unresolved_variable", step.position);
    const resolvedModel = resolveCampaignBodyModel(sanitized.model, values);
    const subject =
      step.position === 1
        ? resolveCampaignText(step.subject?.trim() ?? "", values)
        : "";
    const body = bodyHtml(resolvedModel) + closingHtml;
    // Only the deliberate provider first-name token may survive substitution.
    if (/[{}]/u.test((body + subject).replaceAll(providerFirstNameToken, "")))
      return refuse("unresolved_variable", step.position);
    if (body.length > bodyLimit) return refuse("body_too_long", step.position);
    if (subject.length > subjectLimit)
      return refuse("subject_too_long", step.position);
    serializedSteps.push(
      Object.freeze({
        type: "email",
        delay: delays.gaps[index] ?? 0,
        delay_unit: "days",
        // Empty follow-up subjects are the accepted inferred wire shape; the
        // preview's Re: is display-only and actual threading still needs proof.
        variants: Object.freeze([Object.freeze({ subject, body })] as const),
      }),
    );
  }
  const sequences = Object.freeze([
    Object.freeze({ steps: Object.freeze(serializedSteps) }),
  ] as const);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(sequences)),
  );
  const payloadSha256 = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      serializerVersion,
      sourceVersionId: input.versionId,
      senderSnapshot: Object.freeze({
        inboxId: input.sender.inboxId,
        firstName: input.sender.firstName,
        lastName: input.sender.lastName,
        title: input.sender.title,
        companyName: input.sender.companyName,
      }),
      roleTitle: input.roleTitle,
      sourceSteps: Object.freeze(
        input.steps.map((step) =>
          Object.freeze({
            sourceStepId: step.id,
            position: step.position,
            dayOffset: step.dayOffset,
          }),
        ),
      ),
      sequences,
      payloadSha256,
    }),
  });
}
