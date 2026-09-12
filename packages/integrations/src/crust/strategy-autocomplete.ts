import "server-only";
import { z } from "zod";
import {
  unavailableStrategyAutocomplete,
  type StrategyAutocompletePort,
} from "@provena/application";
import {
  strategyAutocompleteFields,
  strategyIndexedValueCheckSchema,
  type StrategyAutocompleteObservation,
} from "@provena/contracts";
import { readJson } from "./http.ts";
import { readCrustMetadata } from "./metadata.ts";

const responseSchema = z
  .object({
    suggestions: z
      .array(
        z
          .object({
            value: strategyIndexedValueCheckSchema.shape.requestedValue,
          })
          .strict(),
      )
      .max(10),
  })
  .strict();
const unavailable = (): StrategyAutocompleteObservation => ({
  outcome: "unverified",
  suggestions: [],
  creditsUsedMilli: null,
  retryAfterMs: null,
});

/** One fixed-origin free request; caller owns persisted account and rate admission. */
export function createCrustStrategyAutocomplete(
  options: Readonly<{
    apiKey: string | undefined;
    fetchApi: typeof fetch;
    timeoutMs?: number;
  }>,
): StrategyAutocompletePort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableStrategyAutocomplete;
  const timeoutMs = options.timeoutMs ?? 5_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5_000)
    throw new Error("Invalid autocomplete deadline.");
  return Object.freeze({
    async check(input: Parameters<StrategyAutocompletePort["check"]>[0]) {
      if (
        !strategyIndexedValueCheckSchema.shape.field.safeParse(input.field)
          .success ||
        !strategyIndexedValueCheckSchema.shape.requestedValue.safeParse(
          input.requestedValue,
        ).success
      )
        return unavailable();
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Autocomplete deadline."));
        }, timeoutMs);
      });
      let metadata = unavailable();
      try {
        const response = await Promise.race([
          options.fetchApi(
            "https://api.crustdata.com/person/search/autocomplete",
            {
              method: "POST",
              redirect: "error",
              cache: "no-store",
              signal: controller.signal,
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
                Accept: "application/json",
                "x-api-version": "2025-11-01",
              },
              body: JSON.stringify({
                field: strategyAutocompleteFields[input.field],
                query: input.requestedValue,
                limit: 10,
              }),
            },
          ),
          timeout,
        ]);
        const observed = readCrustMetadata(response.headers, 0);
        const milli =
          observed.creditsUsed === null
            ? null
            : Math.ceil(observed.creditsUsed * 1_000);
        metadata = {
          ...metadata,
          creditsUsedMilli:
            milli !== null && Number.isSafeInteger(milli) ? milli : null,
          // Every live answer carries the 60-second rate-window reset while
          // requests remain (PRO-184 canary: 299 of 300); only a spent,
          // unreported or refused window is a cooldown the gate must hold.
          retryAfterMs:
            response.status === 429 ||
            observed.rateRemaining === null ||
            observed.rateRemaining === 0
              ? observed.retryAfterMs
              : null,
        };
        if (
          !response.ok ||
          !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(
            response.headers.get("content-type") ?? "",
          )
        ) {
          void response.body?.cancel().catch(() => undefined);
          return metadata;
        }
        const parsed = responseSchema.safeParse(
          await Promise.race([
            readJson(response, controller.signal, 65_536),
            timeout,
          ]),
        );
        if (!parsed.success || (metadata.creditsUsedMilli ?? 0) > 0)
          return metadata;
        return {
          ...metadata,
          outcome: "answered" as const,
          suggestions: [
            ...new Set(parsed.data.suggestions.map((item) => item.value)),
          ],
        };
      } catch {
        return metadata;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        controller.abort();
      }
    },
  });
}
