// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { describe, expect, it } from "vitest";

const appDirectory = fileURLToPath(new URL("../../app", import.meta.url));
const sourceDirectory = fileURLToPath(new URL("../..", import.meta.url));

function relativeFiles(
  directory: string,
  predicate: (fileName: string) => boolean,
): readonly string[] {
  const results: string[] = [];
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
      } else if (entry.isFile() && predicate(entry.name)) {
        results.push(path.relative(directory, absolute));
      }
    }
  };
  visit(directory);
  return results.sort();
}

describe("web authorization inventory", () => {
  it("keeps every human product leaf explicit about current-Member access", () => {
    const publicOrTransitionPages = new Set([
      "(auth)/login/page.tsx",
      "(auth)/not-authorized/page.tsx",
      "connect/calendar/[token]/page.tsx",
      "connect/email/[token]/page.tsx",
      "connect/email/admin/[token]/page.tsx",
      "connect/linkedin/[token]/page.tsx",
      "connect/mcp/[token]/page.tsx",
      "connect/mcp/authorize/[handle]/page.tsx",
      "privacy/page.tsx",
    ]);
    const pages = relativeFiles(appDirectory, (name) => name === "page.tsx");

    // /v2 pages are sample-data previews unless they are listed here. The proxy
    // gates every /v2 page behind a verified Member session. A listed page
    // reads real data through a features/v2/<area>/<name>-data.ts loader, so it
    // must also carry the page-level Member guard. An unlisted page stays free
    // of the Member allowlist read and of every backend import. No /v2 screen
    // is wired yet.
    const wiredV2Pages = new Set<string>([]);
    const v2LoaderImport = /from\s*["']@\/features\/v2\/[^"']*-data["']/u;
    const backendImports = [
      "requireMember",
      "@/lib/auth",
      "@/lib/supabase",
      "@provena/",
      "createDatabase",
    ];

    expect(pages).toContain("(auth)/login/page.tsx");
    expect(pages).toContain("v2/page.tsx");
    for (const wired of wiredV2Pages) {
      expect(pages, `${wired} is listed as wired but does not exist`).toContain(
        wired,
      );
    }
    for (const page of pages) {
      const source = readFileSync(path.join(appDirectory, page), "utf8");
      if (page.startsWith("v2/")) {
        if (wiredV2Pages.has(page)) {
          expect(source, `${page} must load through a -data loader`).toMatch(
            v2LoaderImport,
          );
          expect(source, page).toContain(
            'import { requireMember } from "@/lib/auth/require-member";',
          );
          expect(source, page).toContain("await requireMember();");
        } else {
          expect(
            source,
            `${page} imports a -data loader but is not in wiredV2Pages`,
          ).not.toMatch(v2LoaderImport);
          for (const forbidden of backendImports) {
            expect(source, `${page} must not use ${forbidden}`).not.toContain(
              forbidden,
            );
          }
        }
      } else if (publicOrTransitionPages.has(page)) {
        expect(source, page).not.toContain("requireMember");
      } else {
        expect(source, page).toContain(
          'import { requireMember } from "@/lib/auth/require-member";',
        );
        expect(source, page).toContain("await requireMember();");
      }
    }
  });

  it("keeps the unknown-route page behind the final Member guard", () => {
    const source = readFileSync(
      path.join(appDirectory, "not-found.tsx"),
      "utf8",
    );

    expect(source).toContain(
      'import { requireMember } from "@/lib/auth/require-member";',
    );
    expect(source).toContain("await requireMember();");
  });

  it("requires every Route Handler to enter the reviewed route matrix", () => {
    expect(relativeFiles(appDirectory, (name) => name === "route.ts")).toEqual([
      "api/beta/autonomous-sourcing/[roleId]/profile/route.ts",
      "api/chat/conversations/[conversationId]/jobs/route.ts",
      "api/chat/conversations/[conversationId]/packs/[packId]/route.ts",
      "api/chat/conversations/route.ts",
      "api/chat/turns/route.ts",
      "api/companies/[companyId]/logo/route.ts",
      "api/health/route.ts",
      "api/ready/route.ts",
      "api/roles/[roleId]/candidates/detail/route.ts",
      "api/roles/[roleId]/compensation/route.ts",
      "api/roles/[roleId]/role-brain/status/route.ts",
      "api/roles/[roleId]/sourcing/profile/route.ts",
      "api/search-requests/route.ts",
      "api/sending-domain-suggestions/route.ts",
      "api/shell/badges/route.ts",
      "api/slack/events/route.ts",
      "auth/callback/route.ts",
      "connect/calcom/[token]/route.ts",
      "connect/calcom/callback/route.ts",
      "connect/calendly/callback/route.ts",
      "connect/google-calendar/callback/route.ts",
      "intelligence/route.ts",
      "landing-assets/[...asset]/route.ts",
      "route.ts",
    ]);
  });

  it("authenticates the Slack ingress by signature over the bounded body before parsing", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/slack/events/handler.ts"),
      "utf8",
    );
    const gate = source.indexOf("config.slackClientApprovalEnabled");
    const read = source.indexOf("await readBoundedBody(");
    const verify = source.indexOf("verifySlackSignature(");
    const parse = source.indexOf("parseSlackRequest(");
    const store = source.indexOf("store.acceptSlackEvent(");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(read);
    expect(read).toBeLessThan(verify);
    expect(verify).toBeLessThan(parse);
    expect(source).not.toContain("@provena/integrations/slack/execution");
    expect(store).toBeGreaterThan(-1);
  });

  it("guards domain suggestions before parsing input or contacting workflows", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/sending-domain-suggestions/route.ts"),
      "utf8",
    );
    const guard = source.indexOf("await requireActiveMember();");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await request.json()"));
    expect(guard).toBeLessThan(
      source.indexOf("await requestSendingOrderCheck("),
    );
  });

  it("guards the Company logo read before parsing params or opening the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/companies/[companyId]/logo/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("guards the compensation refresh before parsing params or opening the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/roles/[roleId]/compensation/route.ts"),
      "utf8",
    );
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("readQuery(request.url)"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("guards the candidate detail read before parsing params, the query or opening the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/roles/[roleId]/candidates/detail/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("readQuery(request.url)"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("guards the Role Brain status poll before parsing params or opening the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/roles/[roleId]/role-brain/status/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("guards the autonomous review profile read before parsing params, the query or opening the database", () => {
    const source = readFileSync(
      path.join(
        appDirectory,
        "api/beta/autonomous-sourcing/[roleId]/profile/route.ts",
      ),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("readQuery(request.url)"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("guards the sourcing card profile read before parsing params, the query or opening the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/roles/[roleId]/sourcing/profile/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(source.indexOf("await context.params"));
    expect(guard).toBeLessThan(source.indexOf("readQuery(request.url)"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("authenticates the chat turn before the body, the model key check or any database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/chat/turns/handler.ts"),
      "utf8",
    );
    const member = source.indexOf("await dependencies.readMember()");
    const config = source.indexOf("dependencies.loadConfig()");
    const origin = source.indexOf('request.headers.get("origin")');
    const contentType = source.indexOf('request.headers.get("content-type")');
    const body = source.indexOf("await readTurnRequest(");
    const key = source.indexOf("config.openAiApiKey === undefined");
    const database = source.indexOf("dependencies.openDatabase(");
    const turn = source.indexOf("await requestAgentTurn(");
    expect(member).toBeGreaterThan(-1);
    expect(source.match(/await dependencies\.readMember\(\)/gu)).toHaveLength(
      1,
    );
    expect(member).toBeLessThan(config);
    expect(config).toBeLessThan(origin);
    expect(origin).toBeLessThan(contentType);
    expect(contentType).toBeLessThan(body);
    expect(body).toBeLessThan(key);
    expect(key).toBeLessThan(database);
    expect(database).toBeLessThan(turn);
    // Production composition reads the Member through the shared check and the
    // route is not cached and runs long enough for the turn.
    expect(source).toContain("readMember: readActiveMember");
    expect(source.indexOf("createDatabase(")).toBeGreaterThan(turn);
    const route = readFileSync(
      path.join(appDirectory, "api/chat/turns/route.ts"),
      "utf8",
    );
    expect(route).toContain('export const runtime = "nodejs";');
    expect(route).toContain('export const dynamic = "force-dynamic";');
    expect(route).toContain("export const maxDuration = 300;");
    expect(route).toContain("after(task)");
  });

  it("authenticates the chat list before the body or any database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/chat/conversations/handler.ts"),
      "utf8",
    );
    const member = source.indexOf("await dependencies.readMember()");
    const config = source.indexOf("dependencies.loadConfig()");
    const origin = source.indexOf('request.headers.get("origin")');
    const contentType = source.indexOf('request.headers.get("content-type")');
    const body = source.indexOf("await readBoundedJson(");
    const database = source.indexOf("dependencies.openDatabase(");
    const list = source.indexOf("await listAgentConversations(");
    expect(member).toBeGreaterThan(-1);
    expect(source.match(/await dependencies\.readMember\(\)/gu)).toHaveLength(
      1,
    );
    expect(member).toBeLessThan(config);
    expect(config).toBeLessThan(origin);
    expect(origin).toBeLessThan(contentType);
    expect(contentType).toBeLessThan(body);
    expect(body).toBeLessThan(database);
    expect(database).toBeLessThan(list);
    expect(source).toContain("readMember: readActiveMember");
    const route = readFileSync(
      path.join(appDirectory, "api/chat/conversations/route.ts"),
      "utf8",
    );
    expect(route).toContain('export const runtime = "nodejs";');
    expect(route).toContain('export const dynamic = "force-dynamic";');
    expect(route).toContain("export async function POST(");
    expect(route).not.toContain("export async function GET(");
  });

  it("authenticates the job watch read before the id or any database", () => {
    const source = readFileSync(
      path.join(
        appDirectory,
        "api/chat/conversations/[conversationId]/jobs/handler.ts",
      ),
      "utf8",
    );
    const member = source.indexOf("await dependencies.readMember()");
    const id = source.indexOf("conversationIdSchema.safeParse(");
    const config = source.indexOf("dependencies.loadConfig()");
    const database = source.indexOf("dependencies.openDatabase(");
    const load = source.indexOf("await loadAgentJobWatches(");
    expect(member).toBeGreaterThan(-1);
    expect(source.match(/await dependencies\.readMember\(\)/gu)).toHaveLength(
      1,
    );
    expect(member).toBeLessThan(id);
    expect(id).toBeLessThan(config);
    expect(config).toBeLessThan(database);
    expect(database).toBeLessThan(load);
    expect(source).toContain("readMember: readActiveMember");
    const route = readFileSync(
      path.join(
        appDirectory,
        "api/chat/conversations/[conversationId]/jobs/route.ts",
      ),
      "utf8",
    );
    expect(route).toContain('export const runtime = "nodejs";');
    expect(route).toContain('export const dynamic = "force-dynamic";');
    expect(route).toContain("export async function GET(");
    expect(route).not.toContain("export async function POST(");
  });

  it("authenticates the pack panel read before the ids, any database or the owner check", () => {
    const source = readFileSync(
      path.join(
        appDirectory,
        "api/chat/conversations/[conversationId]/packs/[packId]/handler.ts",
      ),
      "utf8",
    );
    const member = source.indexOf("await dependencies.readMember()");
    const ids = source.indexOf("idSchema.safeParse(ids.conversationId)");
    const query = source.indexOf("readQuery(request.url)");
    const config = source.indexOf("dependencies.loadConfig()");
    const database = source.indexOf("dependencies.openDatabase(");
    const owner = source.indexOf("await loadAgentConversationHead(");
    const pack = source.indexOf("dependencies.readPack(");
    const provenance = source.indexOf("dependencies.readProvenance(");
    expect(member).toBeGreaterThan(-1);
    expect(source.match(/await dependencies\.readMember\(\)/gu)).toHaveLength(
      1,
    );
    expect(member).toBeLessThan(ids);
    expect(ids).toBeLessThan(query);
    expect(query).toBeLessThan(config);
    expect(config).toBeLessThan(database);
    expect(database).toBeLessThan(owner);
    expect(owner).toBeLessThan(pack);
    expect(owner).toBeLessThan(provenance);
    expect(source).toContain("readMember: readActiveMember");
    const route = readFileSync(
      path.join(
        appDirectory,
        "api/chat/conversations/[conversationId]/packs/[packId]/route.ts",
      ),
      "utf8",
    );
    expect(route).toContain('export const runtime = "nodejs";');
    expect(route).toContain('export const dynamic = "force-dynamic";');
    expect(route).toContain("export async function GET(");
    expect(route).not.toContain("export async function POST(");
  });

  it("checks the Member, the owner of an open chat and the chat's record of the pack before a pack decision is made", () => {
    const source = readFileSync(
      path.join(sourceDirectory, "features/chat/pack-decision-actions.ts"),
      "utf8",
    );
    const member = source.indexOf("await requireActiveMember()");
    const owner = source.indexOf("await readDecidable(");
    const head = source.indexOf("await loadAgentConversationHead(");
    const provenance = source.indexOf("await verifyAgentPackProvenance(");
    const decide = source.indexOf("return submit(formData, packOptions)");
    expect(member).toBeGreaterThan(-1);
    expect(member).toBeLessThan(owner);
    expect(owner).toBeLessThan(decide);
    // Inside that read the owner is answered before the chat's record is read.
    expect(head).toBeGreaterThan(-1);
    expect(head).toBeLessThan(provenance);
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source).not.toContain("refresh(");
  });

  it("checks the Member, the owner of an open chat and the Role before a chat transcript is stored or extracted", () => {
    const source = readFileSync(
      path.join(sourceDirectory, "features/chat/role-transcript-actions.ts"),
      "utf8",
    );
    const member = source.indexOf("await requireActiveMember()");
    const form = source.indexOf("readSubmission(formData)");
    const owner = source.indexOf("await ownLiveConversation(");
    const head = source.indexOf("loadAgentConversationHead(database");
    const upload = source.indexOf("await prepareTranscriptUpload(");
    const paste = source.indexOf("await prepareTranscriptPaste(");
    const submit = source.indexOf("submitRoleTranscriptForExtraction(database");
    expect(member).toBeGreaterThan(-1);
    expect(member).toBeLessThan(form);
    expect(form).toBeLessThan(owner);
    expect(head).toBeGreaterThan(-1);
    // The owner is answered before a file reaches Storage or anything is written.
    expect(owner).toBeLessThan(upload);
    expect(owner).toBeLessThan(paste);
    expect(upload).toBeLessThan(submit);
    expect(paste).toBeLessThan(submit);
    // The text never reaches the agent: no turn, tool or proposal is involved.
    expect(source).not.toContain("@provena/agent-tools");
    expect(source).not.toContain("requestAgentTurn");
  });

  it("checks the Member before the configuration on the turn route", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/chat/turns/handler.ts"),
      "utf8",
    );
    const member = source.indexOf("await dependencies.readMember()");
    const config = source.indexOf("dependencies.loadConfig()");
    expect(member).toBeGreaterThan(-1);
    expect(member).toBeLessThan(config);
  });

  it("guards the shell badges read once, before any gate or the database", () => {
    const source = readFileSync(
      path.join(appDirectory, "api/shell/badges/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import { requireActiveMember } from "@/lib/auth/require-member";',
    );
    expect(source.match(/await requireActiveMember\(\)/gu)).toHaveLength(1);
    const guard = source.indexOf("await requireActiveMember()");
    expect(guard).toBeLessThan(source.indexOf("triageInboxEnabled()"));
    expect(guard).toBeLessThan(source.indexOf("database = createDatabase("));
  });

  it("requires every Server Action module to enter the reviewed action matrix", () => {
    const actionModules = relativeFiles(
      sourceDirectory,
      (name) => name.endsWith(".ts") || name.endsWith(".tsx"),
    ).filter((file) => {
      const source = readFileSync(path.join(sourceDirectory, file), "utf8");
      return /^\s*["']use server["'];/u.test(source);
    });

    expect(actionModules).toEqual([
      "features/autonomous-sourcing/autonomous-sourcing-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-cap-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-company-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-cycle-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-decision-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-exclusion-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-learning-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-persona-mode-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-review-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-role-personas-start-actions.ts",
      "features/booking-sync/booking-sync-actions.ts",
      "features/booking-sync/public-booking-actions.ts",
      "features/chat/chat-focus-search-actions.ts",
      "features/chat/conversation-actions.ts",
      "features/chat/pack-decision-actions.ts",
      "features/chat/proposal-actions.ts",
      "features/chat/role-transcript-actions.ts",
      "features/chat/runtime/stop-agent-turn-actions.ts",
      "features/chat/sourcing-brief-actions.ts",
      "features/client-connect/client-connect-actions.ts",
      "features/client-connect/client-connect-consent-actions.ts",
      "features/client-connect/client-connection-actions.ts",
      "features/companies/client-stage-actions.ts",
      "features/companies/company-creation-actions.ts",
      "features/companies/company-linkedin-incident-actions.ts",
      "features/companies/company-logo-actions.ts",
      "features/companies/data-use-policy-actions.ts",
      "features/companies/slack-channel-actions.ts",
      "features/companies/suppression-actions.ts",
      "features/company-brain/company-brain-actions.ts",
      "features/market-signals/market-signals-actions.ts",
      "features/outreach/campaign-review-actions.ts",
      "features/outreach/client-linkedin-actions.ts",
      "features/outreach/client-mailbox-actions.ts",
      "features/outreach/company-sending-actions.ts",
      "features/outreach/enrichment-actions.ts",
      "features/outreach/linkedin-control-actions.ts",
      "features/outreach/linkedin-sequence-actions.ts",
      "features/outreach/member-sending-control-actions.ts",
      "features/outreach/members-actions.ts",
      "features/outreach/public-linkedin-actions.ts",
      "features/outreach/public-mailbox-actions.ts",
      "features/outreach/publish-selection-actions.ts",
      "features/outreach/resume-mailbox-sends-actions.ts",
      "features/outreach/sending-actions.ts",
      "features/outreach/sequence-actions.ts",
      "features/roles/candidate-stage-actions.ts",
      "features/roles/role-archive-actions.ts",
      "features/roles/role-brain/diff-actions.ts",
      "features/roles/role-brain/generation-actions.ts",
      "features/roles/role-brain/review-actions.ts",
      "features/roles/role-brain/transcript-actions.ts",
      "features/roles/role-hiring-manager-actions.ts",
      "features/roles/role-intake-actions.ts",
      "features/roles/role-scheduling-actions.ts",
      "features/roles/sourcing-calibration-actions.ts",
      "features/settings/member-actions.ts",
      "features/tasks/linkedin-task-actions.ts",
      "features/tasks/tasks-actions.ts",
      "features/triage/submission-correction-actions.ts",
      "features/triage/submission-delivery-actions.ts",
      "features/triage/triage-actions.ts",
      "features/triage/triage-decision-actions.ts",
      "features/triage/triage-linkedin-reply-actions.ts",
      "features/triage/triage-linkedin-review-actions.ts",
      "features/triage/triage-reply-actions.ts",
      "features/triage/triage-submit-actions.ts",
      "features/triage/triage-unmatched-actions.ts",
      "lib/auth/actions.ts",
    ]);
  });

  // A Server Function is reachable by direct POST, so every mutating action
  // module must re-establish the caller's Member standing itself rather than
  // trusting the page that rendered the form.
  it("re-checks the current Member inside every product Server Action", () => {
    for (const file of [
      "features/autonomous-sourcing/autonomous-sourcing-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-cap-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-company-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-cycle-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-decision-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-exclusion-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-learning-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-persona-mode-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-review-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions.ts",
      "features/autonomous-sourcing/autonomous-sourcing-role-personas-start-actions.ts",
      "features/booking-sync/booking-sync-actions.ts",
      "features/chat/chat-focus-search-actions.ts",
      "features/chat/conversation-actions.ts",
      "features/chat/proposal-actions.ts",
      "features/chat/role-transcript-actions.ts",
      "features/chat/runtime/stop-agent-turn-actions.ts",
      "features/chat/sourcing-brief-actions.ts",
      "features/company-brain/company-brain-actions.ts",
      "features/client-connect/client-connect-actions.ts",
      "features/client-connect/client-connection-actions.ts",
      "features/companies/client-stage-actions.ts",
      "features/companies/company-creation-actions.ts",
      "features/companies/company-linkedin-incident-actions.ts",
      "features/companies/company-logo-actions.ts",
      "features/companies/data-use-policy-actions.ts",
      "features/companies/slack-channel-actions.ts",
      "features/companies/suppression-actions.ts",
      "features/market-signals/market-signals-actions.ts",
      "features/outreach/campaign-review-actions.ts",
      "features/outreach/client-linkedin-actions.ts",
      "features/outreach/client-mailbox-actions.ts",
      "features/outreach/company-sending-actions.ts",
      "features/outreach/enrichment-actions.ts",
      "features/outreach/linkedin-control-actions.ts",
      "features/outreach/linkedin-sequence-actions.ts",
      "features/outreach/member-sending-control-actions.ts",
      "features/outreach/members-actions.ts",
      "features/outreach/publish-selection-actions.ts",
      "features/outreach/resume-mailbox-sends-actions.ts",
      "features/outreach/sending-actions.ts",
      "features/outreach/sequence-actions.ts",
      "features/roles/candidate-stage-actions.ts",
      "features/roles/role-archive-actions.ts",
      "features/roles/role-brain/diff-actions.ts",
      "features/roles/role-brain/generation-actions.ts",
      "features/roles/role-brain/review-actions.ts",
      "features/roles/role-brain/transcript-actions.ts",
      "features/roles/role-hiring-manager-actions.ts",
      "features/roles/role-intake-actions.ts",
      "features/roles/role-scheduling-actions.ts",
      "features/roles/sourcing-calibration-actions.ts",
      "features/settings/member-actions.ts",
      "features/tasks/linkedin-task-actions.ts",
      "features/tasks/tasks-actions.ts",
      "features/triage/submission-correction-actions.ts",
      "features/triage/submission-delivery-actions.ts",
      "features/triage/triage-actions.ts",
      "features/triage/triage-decision-actions.ts",
      "features/triage/triage-linkedin-reply-actions.ts",
      "features/triage/triage-linkedin-review-actions.ts",
      "features/triage/triage-reply-actions.ts",
      "features/triage/triage-submit-actions.ts",
      "features/triage/triage-unmatched-actions.ts",
    ]) {
      const source = readFileSync(path.join(sourceDirectory, file), "utf8");
      expect(source, file).toContain(
        'import { requireActiveMember } from "@/lib/auth/require-member";',
      );
      for (const action of source.matchAll(/export async function (\w+)/gu)) {
        const body = source.slice(source.indexOf(action[0]));
        expect(
          body.slice(0, body.indexOf("\n}\n")),
          `${file}:${action[1] ?? ""}`,
        ).toContain("await requireActiveMember()");
      }
    }
  });

  it("keeps public mailbox capabilities separate from Member actions", () => {
    const source = readFileSync(
      path.join(sourceDirectory, "features/outreach/public-mailbox-actions.ts"),
      "utf8",
    );
    expect(source).toContain("clientMailboxTokenSchema");
    expect(source).toContain("hashClientMailboxToken(parsed.data.token)");
    expect(source).toContain("database.requestClientMailboxConnection(");
    expect(source).not.toContain("commandClientMailbox");
    for (const [page, kind] of [
      ["connect/email/[token]/page.tsx", "connect"],
      ["connect/email/admin/[token]/page.tsx", "admin"],
    ]) {
      const text = readFileSync(path.join(appDirectory, page!), "utf8");
      expect(text).toContain(
        `loadPublicMailboxInvitationData(token, "${kind}")`,
      );
      expect(text).toContain('referrer: "no-referrer"');
    }
  });

  it("keeps public booking capabilities separate from Member actions", () => {
    const source = readFileSync(
      path.join(
        sourceDirectory,
        "features/booking-sync/public-booking-actions.ts",
      ),
      "utf8",
    );
    expect(source).toContain("bookingTokenSchema");
    expect(source).toContain("hashBookingToken(token.data)");
    expect(source).not.toContain("requireActiveMember");
    expect(source).not.toContain("createBookingInvitation");
    expect(source).not.toContain("disconnectBookingConnection(");
    expect(source).not.toMatch(/companyId|connectionId|memberId/u);
    const page = readFileSync(
      path.join(appDirectory, "connect/calendar/[token]/page.tsx"),
      "utf8",
    );
    expect(page).toContain("loadPublicBookingInvitationData(token)");
    expect(page).toContain('referrer: "no-referrer"');
    const legacy = readFileSync(
      path.join(appDirectory, "connect/calcom/[token]/route.ts"),
      "utf8",
    );
    expect(legacy).toContain("redirectLegacyCalcomLink(");
    expect(legacy).not.toContain("@provena/database");
    expect(
      readFileSync(
        path.join(appDirectory, "connect/calcom/callback/route.ts"),
        "utf8",
      ),
    ).toContain('createHandleBookingCallback("calcom")');
    expect(
      readFileSync(
        path.join(appDirectory, "connect/calendly/callback/route.ts"),
        "utf8",
      ),
    ).toContain('createHandleBookingCallback("calendly")');
    expect(
      readFileSync(
        path.join(appDirectory, "connect/google-calendar/callback/route.ts"),
        "utf8",
      ),
    ).toContain('createHandleBookingCallback("google_calendar")');
    const callback = readFileSync(
      path.join(
        sourceDirectory,
        "features/booking-sync/booking-callback.server.ts",
      ),
      "utf8",
    );
    expect(callback).toContain("calcomOAuthCallbackSchema");
    expect(callback).toContain("calendlyOAuthCallbackSchema");
    expect(callback).toContain("googleCalendarOAuthCallbackSchema");
    expect(callback).toContain("completeBookingOAuth(");
    expect(callback).not.toContain("requireActiveMember");
  });

  it("keeps public client-connect capability separate from Member actions", () => {
    const page = readFileSync(
      path.join(appDirectory, "connect/mcp/[token]/page.tsx"),
      "utf8",
    );
    expect(page).toContain("loadPublicClientConnectInvitationData(token)");
    expect(page).toContain('referrer: "no-referrer"');
    expect(page).not.toContain("requireMember");
    expect(page).not.toContain("requireActiveMember");
    const data = readFileSync(
      path.join(
        sourceDirectory,
        "features/client-connect/client-connect-data.ts",
      ),
      "utf8",
    );
    expect(data).toContain("clientConnectTokenSchema");
    expect(data).toContain("hashClientConnectToken(parsed.data)");
    expect(data).not.toContain("requireActiveMember");
    expect(data).not.toContain("createClientConnectInvitation");
    expect(data).not.toContain("revokeClientConnectInvitation");
  });

  it("keeps public consent capabilities separate from Member actions", () => {
    const source = readFileSync(
      path.join(
        sourceDirectory,
        "features/client-connect/client-connect-consent-actions.ts",
      ),
      "utf8",
    );
    expect(source).toContain("hashClientConnectToken");
    expect(source).toContain("hashMcpAuthorizationHandle");
    expect(source).toContain("acceptClientConnection(");
    expect(source).toContain("declineClientConnectConsent(");
    expect(source).not.toContain("requireActiveMember");
    expect(source).not.toContain("requireMember");
    const data = readFileSync(
      path.join(
        sourceDirectory,
        "features/client-connect/client-connect-consent-data.ts",
      ),
      "utf8",
    );
    expect(data).toContain("loadClientConnectConsent(");
    expect(data).not.toContain("requireActiveMember");
    const page = readFileSync(
      path.join(appDirectory, "connect/mcp/authorize/[handle]/page.tsx"),
      "utf8",
    );
    expect(page).toContain("loadClientConnectConsentData(handle)");
    expect(page).toContain('referrer: "no-referrer"');
    expect(page).not.toContain("requireMember");
    expect(page).not.toContain("requireActiveMember");
  });

  // getUser costs an Auth round trip on every request. Local verification must
  // still reach the Member check, so the order is part of the contract.
  it("verifies the session locally, then the claims shape, then the active Member", () => {
    const source = readFileSync(
      path.join(sourceDirectory, "lib/auth/require-member.ts"),
      "utf8",
    );
    const verify = source.indexOf("auth.getClaims(");
    const parse = source.indexOf("parseVerifiedGoogleClaims(");
    const authorize = source.indexOf("authorizeActiveMember(");

    expect(source).not.toContain("auth.getUser(");
    expect(verify).toBeGreaterThan(-1);
    expect(verify).toBeLessThan(parse);
    expect(parse).toBeLessThan(authorize);
  });

  it("keeps the proxy session check local and the callback on the full user", () => {
    const proxySession = readFileSync(
      path.join(sourceDirectory, "lib/supabase/proxy-session.ts"),
      "utf8",
    );
    const proxy = readFileSync(path.join(sourceDirectory, "proxy.ts"), "utf8");
    const callback = readFileSync(
      path.join(appDirectory, "auth/callback/route.ts"),
      "utf8",
    );

    expect(proxySession).toContain("getClaims(");
    expect(proxySession).not.toContain("getUser(");
    expect(proxy).not.toContain("getUser(");
    expect(callback).toContain("parseVerifiedGoogleUser(");
    expect(callback).not.toContain("parseVerifiedGoogleClaims(");
  });
});
