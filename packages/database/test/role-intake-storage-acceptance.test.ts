import { describe, expect, it, vi } from "vitest";

import {
  createDraftRole,
  publicJobDescriptionResolutionFailure,
  type CreateDraftRoleCommand,
  type JobDescriptionResolutionErrorCode,
  type PublicJobDescriptionResolverPort,
} from "@provena/application";

import {
  createRoleIntakeRepository,
  type RoleIntakeQueryExecutor,
} from "../src/role-intake-repository.js";

const actorAuthUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actorMemberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const companyId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const correlationId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const idempotencyKey = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const roleId = "11111111-1111-4111-8111-111111111111";
const roleBrainId = "22222222-2222-4222-8222-222222222222";
const jobDescriptionVersionId = "33333333-3333-4333-8333-333333333333";
const contentChecksum = "a".repeat(64);

const emptyResult = Object.freeze({
  companyId: null,
  jobDescriptionVersionId: null,
  outcome: "ready",
  roleBrainId: null,
  roleId: null,
  wasReplayed: false,
});

const createdResult = Object.freeze({
  companyId,
  jobDescriptionVersionId,
  outcome: "created",
  roleBrainId,
  roleId,
  wasReplayed: false,
});

type StoredIntake = Readonly<{
  contentChecksum: string | null;
  extractedText: string | null;
  idempotencyKey: string;
  kind: "pasted_text" | "url";
  pastedText: string | null;
  sourceUrl: string | null;
}>;

function requireString(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected string input.");
  return value;
}

function command(
  jobDescriptionMode: "pasted_text" | "url",
  jobDescriptionValue: string,
): CreateDraftRoleCommand {
  return Object.freeze({
    actorAuthUserId: actorAuthUserId.toUpperCase(),
    actorMemberId: actorMemberId.toUpperCase(),
    company: Object.freeze({
      companyId: companyId.toUpperCase(),
      kind: "existing",
    }),
    correlationId: correlationId.toUpperCase(),
    hiringManagerEmail: " Manager@Example.COM ",
    hiringManagerName: " Synthetic  Manager ",
    idempotencyKey: idempotencyKey.toUpperCase(),
    jobDescriptionMode,
    jobDescriptionValue,
    schedulingUrl: " HTTPS://CAL.COM/synthetic/interview ",
    title: " Founding\nAccount Executive ",
    weeklyApprovalTarget: 4,
  });
}

function makeHarness() {
  let stored: StoredIntake | null = null;
  const calls: string[] = [];
  const execute = vi.fn<RoleIntakeQueryExecutor>(async (query, ...values) => {
    const sql = query.join("?");
    if (
      sql.includes(
        "private.preflight_create_role_draft_with_company_suppressions(",
      )
    ) {
      calls.push("preflight");
      const requestedIdempotencyKey = requireString(values[14]);
      if (stored?.idempotencyKey === requestedIdempotencyKey) {
        return [
          {
            ...createdResult,
            outcome: "replayed",
            wasReplayed: true,
          },
        ];
      }
      return [emptyResult];
    }
    if (
      sql.includes("private.create_role_draft_with_company_and_suppressions(")
    ) {
      calls.push("create");
      const kind = values[10];
      if (kind !== "pasted_text" && kind !== "url") {
        throw new Error("Unexpected JD kind.");
      }
      stored = Object.freeze({
        contentChecksum: values[13] === null ? null : requireString(values[13]),
        extractedText: values[12] === null ? null : requireString(values[12]),
        idempotencyKey: requireString(values[16]),
        kind,
        pastedText: kind === "pasted_text" ? requireString(values[11]) : null,
        sourceUrl: kind === "url" ? requireString(values[11]) : null,
      });
      return [createdResult];
    }
    throw new Error("Unexpected Role intake query.");
  });
  const resolve = vi.fn<PublicJobDescriptionResolverPort["resolve"]>();
  const repository = createRoleIntakeRepository(
    execute,
    () => new Error("Safe database failure."),
  );
  const resolver = Object.freeze({ resolve });

  return Object.freeze({
    calls,
    execute,
    readStored: () => stored,
    repository,
    resolve,
    resolver,
  });
}

describe("Role intake application-to-storage acceptance", () => {
  it("normalizes pasted text, reaches only the protected command, and replays without intake work", async () => {
    const harness = makeHarness();
    const request = command(
      "pasted_text",
      " Build the first team.\r\n\r\n Own pipeline. ",
    );

    const created = await createDraftRole(
      harness.repository,
      harness.resolver,
      request,
    );
    const replayed = await createDraftRole(
      harness.repository,
      harness.resolver,
      request,
    );

    expect(created).toEqual({
      ok: true,
      outcome: "created",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });
    expect(replayed).toEqual({
      ok: true,
      outcome: "replayed",
      role: {
        companyId,
        jobDescriptionVersionId,
        roleBrainId,
        roleId,
      },
    });
    expect(harness.calls).toEqual(["preflight", "create", "preflight"]);
    expect(harness.resolve).not.toHaveBeenCalled();
    expect(harness.readStored()).toEqual({
      contentChecksum: null,
      extractedText: null,
      idempotencyKey,
      kind: "pasted_text",
      pastedText: "Build the first team.\n\n Own pipeline.",
      sourceUrl: null,
    });
  });

  it("passes canonical URL intent and exact resolver text/checksum once to storage", async () => {
    const harness = makeHarness();
    harness.resolve.mockResolvedValue({
      ok: true,
      value: {
        canonicalSourceUrl:
          "https://docs.google.com/document/d/synthetic/export?format=txt",
        contentChecksum,
        contentClassification: "untrusted_public_job_description",
        extractorVersion: "jd-extraction-v1",
        retrievedAt: "2026-09-05T12:00:00.000Z",
        sourceFamily: "google_docs",
        sourceKind: "plain_text",
        text: "Exact server-extracted job description.",
      },
    });
    const request = command(
      "url",
      "HTTPS://DOCS.GOOGLE.COM:443/document/d/synthetic/view?usp=sharing",
    );

    await expect(
      createDraftRole(harness.repository, harness.resolver, request),
    ).resolves.toMatchObject({ ok: true, outcome: "created" });
    await expect(
      createDraftRole(harness.repository, harness.resolver, request),
    ).resolves.toMatchObject({ ok: true, outcome: "replayed" });

    const sourceUrl =
      "https://docs.google.com/document/d/synthetic/view?usp=sharing";
    expect(harness.resolve).toHaveBeenCalledOnce();
    expect(harness.resolve).toHaveBeenCalledWith({ correlationId, sourceUrl });
    expect(harness.calls).toEqual(["preflight", "create", "preflight"]);
    expect(harness.readStored()).toEqual({
      contentChecksum,
      extractedText: "Exact server-extracted job description.",
      idempotencyKey,
      kind: "url",
      pastedText: null,
      sourceUrl,
    });
    const executedSql = harness.execute.mock.calls
      .map(([query]) => query.join("?"))
      .join("\n");
    expect(executedSql).not.toMatch(/openai|ai_runs|outbox_events/iu);
  });

  it.each([
    "invalid_url",
    "blocked_destination",
    "redirect_limit",
    "timeout",
    "http_status",
    "too_large",
    "unsupported_mime",
    "login_required",
    "empty",
    "extraction_failed",
  ] satisfies readonly JobDescriptionResolutionErrorCode[])(
    "keeps %s URL failures before the protected write",
    async (code) => {
      const harness = makeHarness();
      harness.resolve.mockImplementation(async ({ correlationId: id }) =>
        publicJobDescriptionResolutionFailure(code, id),
      );

      const result = await createDraftRole(
        harness.repository,
        harness.resolver,
        command("url", "https://jobs.example.test/synthetic-role"),
      );

      expect(result).toEqual({
        error: {
          code,
          correlationId,
          kind: "job_description_resolution_failed",
        },
        ok: false,
      });
      expect(harness.calls).toEqual(["preflight"]);
      expect(harness.readStored()).toBeNull();
    },
  );

  it.each([
    ["blank text", " ", contentChecksum],
    ["oversized text", "x".repeat(250_001), contentChecksum],
    ["control text", "unsafe\u0000text", contentChecksum],
    ["malformed checksum", "Valid extracted text.", "not-a-checksum"],
  ])(
    "rejects resolver success with %s before storage",
    async (_label, text, checksum) => {
      const harness = makeHarness();
      harness.resolve.mockResolvedValue({
        ok: true,
        value: {
          canonicalSourceUrl: "https://jobs.example.test/synthetic-role",
          contentChecksum: checksum,
          contentClassification: "untrusted_public_job_description",
          extractorVersion: "jd-extraction-v1",
          retrievedAt: "2026-09-05T12:00:00.000Z",
          sourceFamily: "generic",
          sourceKind: "visible_html",
          text,
        },
      });

      await expect(
        createDraftRole(
          harness.repository,
          harness.resolver,
          command("url", "https://jobs.example.test/synthetic-role"),
        ),
      ).resolves.toEqual({
        error: {
          code: "extraction_failed",
          correlationId,
          kind: "job_description_resolution_failed",
        },
        ok: false,
      });
      expect(harness.calls).toEqual(["preflight"]);
      expect(harness.readStored()).toBeNull();
    },
  );
});
