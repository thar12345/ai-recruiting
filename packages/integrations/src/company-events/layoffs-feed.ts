import "server-only";

import {
  unavailableCompanyEventsFeed,
  type CompanyEventsFeedOutcome,
  type CompanyEventsFeedPort,
} from "@provena/application";

export const companyEventsFeedByteLimit = 2 * 1024 * 1024;

export type LayoffsCompanyEventsFeedOptions = Readonly<{
  fetchApi: typeof fetch;
  now?: () => number;
  url: string | null;
}>;

function validFeedUrl(value: string | null): URL | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
      ? url
      : null;
  } catch {
    return null;
  }
}

async function readBoundedText(
  response: Response,
  signal: AbortSignal,
): Promise<CompanyEventsFeedOutcome> {
  if (!response.body)
    return { outcome: "failed", errorCode: "feed_response_malformed" };
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      if (signal.aborted)
        return { outcome: "failed", errorCode: "feed_timeout" };
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > companyEventsFeedByteLimit) {
        void reader.cancel().catch(() => undefined);
        return { outcome: "failed", errorCode: "feed_response_oversized" };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { outcome: "fetched", text: text + decoder.decode() };
  } catch {
    return signal.aborted
      ? { outcome: "failed", errorCode: "feed_timeout" }
      : { outcome: "failed", errorCode: "feed_response_malformed" };
  } finally {
    reader.releaseLock();
  }
}

/**
 * One bounded GET of a configured public layoffs CSV export. No credential is
 * sent, redirects are refused and nothing beyond 2 MiB is read.
 */
export function createLayoffsCompanyEventsFeed(
  options: LayoffsCompanyEventsFeedOptions,
): CompanyEventsFeedPort {
  const url = validFeedUrl(options.url);
  if (url === null) return unavailableCompanyEventsFeed;
  const now = options.now ?? Date.now;
  const port: CompanyEventsFeedPort = {
    source: "layoffs_fyi",
    async fetchCsv(context): Promise<CompanyEventsFeedOutcome> {
      const startedAt = now();
      const duration =
        Math.min(startedAt + 30_000, context.deadline.valueOf()) - startedAt;
      if (!Number.isFinite(duration) || duration <= 0)
        return { outcome: "failed", errorCode: "feed_timeout" };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), duration);
      try {
        const response = await options.fetchApi(url.toString(), {
          cache: "no-store",
          credentials: "omit",
          headers: { Accept: "text/csv" },
          method: "GET",
          redirect: "error",
          signal: controller.signal,
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          return { outcome: "failed", errorCode: "feed_unavailable" };
        }
        const contentType = response.headers.get("content-type");
        if (
          contentType === null ||
          !/^(?:text\/csv|text\/plain|application\/csv)(?:\s*;|$)/iu.test(
            contentType,
          )
        ) {
          void response.body?.cancel().catch(() => undefined);
          return { outcome: "failed", errorCode: "feed_response_malformed" };
        }
        return await readBoundedText(response, controller.signal);
      } catch {
        return controller.signal.aborted
          ? { outcome: "failed", errorCode: "feed_timeout" }
          : { outcome: "failed", errorCode: "feed_unavailable" };
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
  return Object.freeze(port);
}
