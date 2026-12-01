import type {
  McpClientMetadataFetchFailure,
  McpClientMetadataFetcher,
  McpClientMetadataFetchResult,
} from "@provena/application";

/**
 * A synthetic metadata host. Each URL answers with a document, with a closed
 * failure reason, or, when unlisted, as an unreachable host. It never opens a
 * connection, and `requested` records every URL so a story can prove that a
 * fresh stored document was not fetched again.
 */
export class FakeMcpClientMetadataFetcher implements McpClientMetadataFetcher {
  readonly requested: string[] = [];
  private readonly answers = new Map<string, McpClientMetadataFetchResult>();

  serve(url: string, document: unknown): this {
    this.answers.set(url, { ok: true, document });
    return this;
  }

  fail(url: string, reason: McpClientMetadataFetchFailure): this {
    this.answers.set(url, { ok: false, reason });
    return this;
  }

  async fetch(url: string): Promise<McpClientMetadataFetchResult> {
    this.requested.push(url);
    return this.answers.get(url) ?? { ok: false, reason: "fetch_failed" };
  }
}
