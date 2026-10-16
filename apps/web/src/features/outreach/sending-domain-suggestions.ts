import { sendingOrderResponseSchema } from "@provena/contracts";

/** A plain fetch keeps optional suggestions out of Next's serial action queue. */
export async function loadSendingDomainSuggestions(
  domainName: string,
): Promise<readonly string[]> {
  try {
    const response = await fetch("/api/sending-domain-suggestions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domainName, mode: "suggestions" }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return [];
    const body: unknown = await response.json();
    const parsed = sendingOrderResponseSchema.safeParse(body);
    return parsed.success && parsed.data.outcome === "suggestions"
      ? parsed.data.suggestions
      : [];
  } catch {
    return [];
  }
}
