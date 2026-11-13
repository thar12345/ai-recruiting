import { agentConversationLimits } from "@provena/application";
import { z } from "zod";

/** The body of `POST /api/chat/turns`: the Member's message or a retry. */
export const maximumTurnRequestBodyBytes = 64 * 1024;

const messageText = z
  .string()
  .min(1)
  .refine(
    (value) =>
      Array.from(value).length <=
      agentConversationLimits.memberMessageMaximumCharacters,
  );

const turnRequestSchema = z.strictObject({
  conversationId: z.uuid().nullable(),
  focus: z
    .strictObject({ companyId: z.uuid(), roleId: z.uuid().nullable() })
    .nullable(),
  idempotencyKey: z.uuid(),
  message: messageText.nullable(),
  retryOfTurnId: z.uuid().nullable(),
});

export type TurnRequest = z.infer<typeof turnRequestSchema>;

export type TurnRequestRead =
  | Readonly<{ ok: true; request: TurnRequest }>
  | Readonly<{ ok: false; reason: "invalid" | "too_large" }>;

const jsonContentType = /^application\/json(?:\s*;\s*charset=utf-8)?$/iu;

export function isJsonContentType(value: string | null): boolean {
  return value !== null && jsonContentType.test(value.trim());
}

async function readBoundedBytes(
  request: Request,
  maximumBytes: number,
): Promise<Uint8Array | "too_large" | "invalid"> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d{1,12}$/u.test(declared)) return "invalid";
    if (Number(declared) > maximumBytes) return "too_large";
  }
  if (request.body === null) return "invalid";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try {
      next = await reader.read();
    } catch {
      return "invalid";
    }
    if (next.done) break;
    total += next.value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel().catch(() => undefined);
      return "too_large";
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Reads the body once, within the byte limit, as strict JSON. Nothing about a
 * rejected body is returned beyond a closed reason, so nothing the Member typed
 * can reach a log or an error.
 */
export async function readTurnRequest(
  request: Request,
): Promise<TurnRequestRead> {
  const bytes = await readBoundedBytes(request, maximumTurnRequestBodyBytes);
  if (bytes === "too_large") return { ok: false, reason: "too_large" };
  if (bytes === "invalid") return { ok: false, reason: "invalid" };
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const parsed = turnRequestSchema.safeParse(json);
  return parsed.success
    ? { ok: true, request: parsed.data }
    : { ok: false, reason: "invalid" };
}
