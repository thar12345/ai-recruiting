import {
  acceptClientContextItemPart,
  type ContextItemPartResult,
} from "@provena/application";
import {
  clientContextSourceGroups,
  contextItemKinds,
  contextItemMaximumParts,
  contextItemPartMaximumCharacters,
} from "@provena/domain";
import { z } from "zod";

import { defineMcpTool } from "../runner";

const outcomes = [
  "accepted",
  "received",
  "duplicate",
  "ask_closed",
  "source_not_allowed",
  "too_large",
  "limit_reached",
  "not_found",
  "part_conflict",
  "idempotency_conflict",
  "invalid_request",
] as const;

type SubmitOutcome = (typeof outcomes)[number];

const partLimit = contextItemPartMaximumCharacters.toLocaleString("en-US");

/** The one sentence each answer carries. Nothing here is built from what the assistant sent. */
const sentences: Readonly<Record<SubmitOutcome, string>> = Object.freeze({
  accepted: "Provena stored the item.",
  received:
    "Provena stored the part. Send the remaining parts with the same item key.",
  duplicate:
    "Provena already has this text, so there is no need to send it again.",
  ask_closed:
    "That ask has closed, so Provena kept the item as context without linking it to the ask. There is no need to send it again.",
  source_not_allowed:
    "The client has not allowed Provena to receive items from this kind of source. Do not send items from it.",
  too_large: `This part or the whole item is over the limit. Send parts of at most ${partLimit} characters, at most ${String(contextItemMaximumParts)} parts per item.`,
  limit_reached:
    "This connection has reached today's limit. Send the rest after midnight UTC.",
  not_found:
    "That ask or Role reference is not one of this connection's. Call provena_start_sync for the current ids.",
  part_conflict:
    "A part with this item key was already sent with different text or details. Send the item again under a new item key.",
  idempotency_conflict:
    "This idempotency key was already used for a different call. Use a new key for each new call.",
  invalid_request:
    "One of the fields is not in the expected form. Check the kind, source group, title, date, link and part numbers.",
});

const closedSentence =
  " The ask has closed, so Provena keeps the item as context without linking it to the ask.";

type SubmitOutput = Readonly<{
  outcome: SubmitOutcome;
  message: string;
  partsReceived: number | null;
  partCount: number | null;
}>;

function answer(result: ContextItemPartResult): SubmitOutput {
  const bare = (outcome: SubmitOutcome): SubmitOutput => ({
    outcome,
    message: sentences[outcome],
    partsReceived: null,
    partCount: null,
  });
  switch (result.outcome) {
    case "accepted":
      return bare(result.askStatus === "closed" ? "ask_closed" : "accepted");
    case "duplicate":
      return bare("duplicate");
    case "received":
      return {
        outcome: "received",
        message: `Provena stored part ${String(result.receivedPartCount)} of ${String(result.partCount)}. Send the remaining parts with the same item key.${
          result.askStatus === "closed" ? closedSentence : ""
        }`,
        partsReceived: result.receivedPartCount,
        partCount: result.partCount,
      };
    default:
      return bare(result.outcome);
  }
}

/**
 * Hand Provena one item, or one part of a long item. The reply never holds the text, an item id
 * or anything the assistant sent: a closed outcome, one fixed sentence and part counts.
 */
export const submitContextTool = defineMcpTool({
  name: "provena_submit_context",
  title: "Submit context to Provena",
  description: `Send Provena one item, or one part of a long item, that answers an open ask or adds context about this Company or one of its roles. Provena stores the text exactly as sent, with the kind, source group, origin label, title, link and date you give, for this connection's Company only. Text over ${partLimit} characters goes in numbered parts that share one item key. The answer is accepted, received (more parts expected), duplicate, or a refusal code with what to do next.`,
  input: z.strictObject({
    askId: z
      .uuid()
      .optional()
      .describe("The ask id from provena_start_sync that this item answers."),
    roleReference: z
      .uuid()
      .optional()
      .describe(
        "The Role reference of a role ask, or of the role the item is about.",
      ),
    kind: z.enum(contextItemKinds).describe("What sort of item this is."),
    sourceGroup: z
      .enum(clientContextSourceGroups)
      .describe("The kind of source the item came from."),
    originLabel: z
      .string()
      .describe("Where it came from, such as the channel, folder or file."),
    title: z.string().describe("A short title for the item."),
    sourceUrl: z
      .string()
      .optional()
      .describe("A link to the item at its source, when there is one."),
    sourceDate: z
      .string()
      .optional()
      .describe("The date of the item at its source, as YYYY-MM-DD."),
    content: z
      .string()
      .describe("The text of the item or part, exactly as written."),
    partIndex: z
      .number()
      .default(1)
      .describe("This part's number, from 1. Leave it at 1 for a single part."),
    partCount: z
      .number()
      .default(1)
      .describe(
        "How many parts the item has. Leave it at 1 for a single part.",
      ),
    itemKey: z
      .string()
      .optional()
      .describe("One key shared by every part of a long item."),
    idempotencyKey: z
      .string()
      .describe("A new key for each call, repeated only when retrying a call."),
  }),
  output: z.strictObject({
    outcome: z.enum(outcomes),
    message: z.string().min(1),
    partsReceived: z.number().int().nullable(),
    partCount: z.number().int().nullable(),
  }),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  run: async (ctx, input) => {
    const result = await acceptClientContextItemPart(
      ctx.ports,
      {
        scope: ctx.scope,
        askId: input.askId?.toLowerCase() ?? null,
        roleReference: input.roleReference?.toLowerCase() ?? null,
        part: {
          kind: input.kind,
          sourceGroup: input.sourceGroup,
          originLabel: input.originLabel,
          title: input.title,
          sourceUrl: input.sourceUrl,
          sourceDatedOn: input.sourceDate,
          itemKey: input.itemKey,
          partIndex: input.partIndex,
          partCount: input.partCount,
          content: input.content,
          idempotencyKey: input.idempotencyKey,
        },
        correlationId: ctx.correlationId,
      },
      ctx.now(),
    );
    return { ok: true, data: answer(result) };
  },
});
