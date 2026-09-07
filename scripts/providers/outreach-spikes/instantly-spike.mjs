#!/usr/bin/env node
// Instantly verification spike. Plan and matrix: instantly-spike-plan.md beside this file.
// Plain ESM, Node 24 built-ins only. Talks to Instantly V2 directly; Provena's product
// gates are not involved. Never prints INSTANTLY_API_KEY; prints the webhook token once.
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { parseArgs } from "node:util";

// Base URL and bearer scheme are the ones scripts/providers/instantly-observe.ts and
// @instantlyai/sdk@1.0.0-beta.1 already use; every path below is taken from that SDK's
// generated CampaignApi / LeadApi / WebhookApi / WebhookEventApi / AccountApi.
const BASE_URL = "https://api.instantly.ai";
const TIMEOUT_MS = 30_000;
const HERE = dirname(fileURLToPath(import.meta.url));

// Labels are the V2 OpenAPI descriptions, not observed: the raw integer is always kept.
const CAMPAIGN_STATUS = {
  0: "draft",
  1: "active",
  2: "paused",
  3: "completed",
  4: "running_subsequences",
  "-99": "account_suspended",
  "-1": "accounts_unhealthy",
  "-2": "bounce_protect",
};
const LEAD_STATUS = {
  1: "active",
  2: "paused",
  3: "completed",
  "-1": "bounced",
  "-2": "unsubscribed",
  "-3": "skipped",
};

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: "string" },
    yes: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    account: { type: "string" },
    recipient: { type: "string" },
    campaign: { type: "string" },
    email: { type: "string" },
    "first-name": { type: "string" },
    "lead-id": { type: "string" },
    url: { type: "string" },
    webhook: { type: "string" },
    name: { type: "string" },
    prefix: { type: "string", default: "provena-spike-" },
    again: { type: "boolean", default: false },
    mode: { type: "string", default: "interest" },
    interest: { type: "string", default: "-1" },
    timezone: { type: "string", default: "America/Chicago" },
    window: { type: "string", default: "08:00-16:00" },
    days: { type: "string", default: "weekdays" },
    "delay-unit": { type: "string", default: "days" },
    "daily-limit": { type: "string", default: "50" },
    "daily-max-leads": { type: "string", default: "50" },
    "no-limits": { type: "boolean", default: false },
    "merge-token": { type: "string", default: "{{firstName}}" },
    "per-event": { type: "boolean", default: false },
    evidence: { type: "string" },
    limit: { type: "string", default: "50" },
    port: { type: "string", default: "8787" },
    "reschedule-unit": { type: "string" },
    "fail-first": { type: "string", default: "0" },
    marker: { type: "string" },
  },
});
const command = positionals[0];
const EVIDENCE = opt.evidence ?? join(HERE, "instantly-spike-evidence.jsonl");
const stamp = () =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");

function loadApiKey() {
  const configuredKey = process.env.INSTANTLY_API_KEY;
  if (configuredKey) return configuredKey;
  if (!opt.env) return null;
  for (const line of readFileSync(opt.env, "utf8").split("\n")) {
    const m = /^\s*(?:export\s+)?INSTANTLY_API_KEY\s*=\s*(.*?)\s*$/.exec(line);
    if (m) return m[1].replace(/^(["'])(.*)\1$/, "$2");
  }
  return null;
}
const apiKey = loadApiKey();

// Redaction: addresses keep only their domain; copy, names, header values and URLs are
// replaced by length markers; ids, enums, timestamps, counts and field names are kept.
const REDACT_KEYS = new Set([
  "body",
  "subject",
  "personalization",
  "first_name",
  "last_name",
  "signature",
  "reply_to",
  "headers",
  "text",
  "html",
  "snippet",
  "email_html",
  "from_address_json",
  "to_address_json",
  "cc_address_json",
  "bcc_address_json",
  "error_message",
]);
function redact(value, key = "") {
  if (value === null || typeof value !== "object") {
    if (typeof value !== "string") return value;
    if (REDACT_KEYS.has(key)) return `<redacted len=${value.length}>`;
    if (value.includes("@")) return `<addr>@${value.split("@").pop()}`;
    if (/^https?:\/\//.test(value)) return `<url host=${new URL(value).host}>`;
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, key));
  if (REDACT_KEYS.has(key))
    return `<redacted keys=${Object.keys(value).join(",")}>`;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, redact(v, k)]),
  );
}
function record(entry) {
  const line = { at: new Date().toISOString(), command, ...entry };
  appendFileSync(EVIDENCE, `${JSON.stringify(line)}\n`);
  console.log(JSON.stringify(line, null, 2));
  return entry.body;
}
function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}
function need(name) {
  if (!opt[name]) fail(`--${name} is required`);
  return opt[name];
}

async function call(
  method,
  path,
  body,
  { mutating = false, describe = "" } = {},
) {
  const request = {
    method,
    path,
    body: body === undefined ? undefined : redact(body),
  };
  if (mutating) {
    console.log(
      `about to ${describe || `${method} ${path}`}${opt["dry-run"] ? " (dry run)" : ""}`,
    );
    if (!opt.yes && !opt["dry-run"])
      fail("mutating call refused without --yes");
  }
  if (opt["dry-run"]) return record({ request, dryRun: true, body: null });
  if (!apiKey)
    fail(
      "INSTANTLY_API_KEY not found in env or --env file (use --dry-run to print requests only)",
    );
  const started = Date.now();
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    record({
      request,
      outcome: "ambiguous",
      error: String(error?.name ?? error),
      elapsedMs: Date.now() - started,
    });
    throw error;
  }
  const text = await response.text();
  let parsed;
  try {
    parsed = text === "" ? null : JSON.parse(text);
  } catch {
    parsed = `<non-json ${text.length} bytes>`;
  }
  const headers = {};
  response.headers.forEach((v, k) => {
    if (/rate|limit|retry|request-id/i.test(k)) headers[k] = v;
  });
  record({
    request,
    status: response.status,
    elapsedMs: Date.now() - started,
    headers,
    body: redact(parsed),
  });
  if (!response.ok) fail(`${method} ${path} answered ${response.status}`);
  return parsed;
}

function schedule() {
  const [from, to] = opt.window.split("-");
  const weekdays = opt.days === "weekdays";
  // Day keys are "0".."6" in the SDK schema; "0" = Sunday is assumed (JS convention) and is
  // one of the things the readback confirms.
  const days = Object.fromEntries(
    [0, 1, 2, 3, 4, 5, 6].map((d) => [
      String(d),
      weekdays ? d >= 1 && d <= 5 : true,
    ]),
  );
  return {
    schedules: [
      { name: "spike", timing: { from, to }, days, timezone: opt.timezone },
    ],
  };
}
// `delay` is the gap before the NEXT step (SDK doc), which is exactly D4's gap semantic:
// offsets [0,1,2] become gaps [1,1] and the last step carries 0.
function sequenceSteps(marker = "") {
  const token = opt["merge-token"];
  const variant = (subject, body) => ({ subject, body });
  return [
    {
      type: "email",
      delay: 1,
      delay_unit: opt["delay-unit"],
      variants: [
        variant(
          `Provena spike ${stamp()}`,
          `<p>Hi ${token},</p><p>This is step 1 of a Provena threading spike. Ignore the content; look at the headers.</p><p>Tharsihan<br/>Head of Talent @ Provena</p>`,
        ),
      ],
    },
    {
      type: "email",
      delay: 1,
      delay_unit: opt["delay-unit"],
      variants: [
        variant(
          "",
          `<p>Step 2 ${token} follow-up. ${marker}</p><p>Tharsihan<br/>Head of Talent @ Provena</p>`,
        ),
      ],
    },
    {
      type: "email",
      delay: 0,
      delay_unit: opt["delay-unit"],
      variants: [
        variant(
          "",
          `<p>Step 3 ${token} breakup.</p><p>Tharsihan<br/>Head of Talent @ Provena</p>`,
        ),
      ],
    },
  ];
}
async function findCampaignsByPrefix(prefix) {
  const found = [];
  let starting_after;
  for (let page = 0; page < 20; page += 1) {
    const q = new URLSearchParams({
      limit: "100",
      search: prefix,
      ...(starting_after ? { starting_after } : {}),
    });
    const pageBody = await call("GET", `/api/v2/campaigns?${q}`);
    if (!pageBody) return found;
    found.push(
      ...(pageBody.items ?? []).filter(
        (c) => typeof c.name === "string" && c.name.startsWith(prefix),
      ),
    );
    starting_after = pageBody.next_starting_after;
    if (!starting_after || (pageBody.items ?? []).length === 0) break;
  }
  return found;
}
function describeCampaign(c) {
  return (
    c && {
      id: c.id,
      name: c.name,
      status: c.status,
      status_label: CAMPAIGN_STATUS[c.status] ?? "unknown",
      email_list: redact(c.email_list ?? []),
      daily_limit: c.daily_limit,
      daily_max_leads: c.daily_max_leads,
      stop_on_reply: c.stop_on_reply,
      insert_unsubscribe_header: c.insert_unsubscribe_header,
      link_tracking: c.link_tracking,
      open_tracking: c.open_tracking,
      steps: (c.sequences?.[0]?.steps ?? []).map((s) => ({
        delay: s.delay,
        delay_unit: s.delay_unit,
        subject_len: s.variants?.[0]?.subject?.length ?? null,
      })),
    }
  );
}
async function addLeads(campaignId, leads, describe) {
  return call(
    "POST",
    "/api/v2/leads/add",
    {
      campaign_id: campaignId,
      leads,
      skip_if_in_workspace: false,
      skip_if_in_campaign: false,
      verify_leads_on_import: false,
    },
    { mutating: true, describe },
  );
}
async function leadStatus(campaignId, email) {
  const body = await call("POST", "/api/v2/leads/list", {
    campaign: campaignId,
    contacts: [email],
    limit: 10,
  });
  const items = body?.items ?? [];
  const view = items.map((l) => ({
    id: l.id,
    status: l.status,
    status_label: LEAD_STATUS[l.status] ?? "unknown",
    lt_interest_status: l.lt_interest_status,
    campaign: l.campaign,
    status_summary: l.status_summary,
    last_step_id: l.last_step_id,
    last_step_timestamp_executed: l.last_step_timestamp_executed,
    timestamp_last_contact: l.timestamp_last_contact,
    timestamp_last_reply: l.timestamp_last_reply,
    email_replied_step: l.email_replied_step,
    email_reply_count: l.email_reply_count,
    payload_keys: Object.keys(l.payload ?? {}),
    first_name_present: Boolean(l.first_name),
  }));
  console.log("lead readback:", JSON.stringify(view, null, 2));
  return items;
}

const commands = {
  async accounts() {
    const body = await call("GET", `/api/v2/accounts?limit=${opt.limit}`);
    for (const a of body?.items ?? [])
      console.log(
        JSON.stringify({
          email: redact(a.email),
          status: a.status,
          warmup_status: a.warmup_status,
          stat_warmup_score: a.stat_warmup_score,
          timestamp_warmup_start: a.timestamp_warmup_start,
          setup_pending: a.setup_pending,
          enable_slow_ramp: a.enable_slow_ramp,
          daily_limit: a.daily_limit,
          provider_code: a.provider_code,
          warmup: a.warmup,
          sending_gap: a.sending_gap,
          status_message: a.status_message,
        }),
      );
    console.log(
      "warm-up fields above come from an operator-connected mailbox, not a DFY order: R1 stays open.",
    );
  },
  async "create-campaign"() {
    const account = need("account");
    need("recipient");
    const name = opt.name ?? `${opt.prefix}${stamp()}`;
    const existing = (await findCampaignsByPrefix(name)).filter(
      (c) => c.name === name,
    );
    if (existing.length > 0 && !opt.again) {
      console.log(
        "campaign already exists (idempotent no-op; pass --again to observe a same-name duplicate):",
        JSON.stringify(existing.map(describeCampaign)),
      );
      return;
    }
    const body = {
      name,
      email_list: [account],
      campaign_schedule: schedule(),
      sequences: [{ steps: sequenceSteps() }],
      stop_on_reply: true,
      stop_on_auto_reply: false,
      stop_for_company: false,
      link_tracking: false,
      open_tracking: false,
      insert_unsubscribe_header: false,
      text_only: false,
      prioritize_new_leads: false,
      allow_risky_contacts: false,
      disable_bounce_protect: false,
      ...(opt["no-limits"]
        ? {}
        : {
            daily_limit: Number(opt["daily-limit"]),
            daily_max_leads: Number(opt["daily-max-leads"]),
          }),
    };
    console.log(
      `assumptions: merge token ${opt["merge-token"]}; daily_limit/daily_max_leads ${opt["no-limits"] ? "omitted to read the default" : `${opt["daily-limit"]}/${opt["daily-max-leads"]} as the standard-mailbox ceiling (confirm against the help centre)`}; days "0"=Sunday.`,
    );
    const created = await call("POST", "/api/v2/campaigns", body, {
      mutating: true,
      describe: `create campaign ${name} sending from one account, three steps (delay unit ${opt["delay-unit"]})`,
    });
    if (created)
      console.log(
        "created:",
        JSON.stringify(describeCampaign(created), null, 2),
      );
  },
  async "campaign-get"() {
    console.log(
      JSON.stringify(
        describeCampaign(
          await call(
            "GET",
            `/api/v2/campaigns/${encodeURIComponent(need("campaign"))}`,
          ),
        ),
        null,
        2,
      ),
    );
  },
  async "add-lead"() {
    const campaign = need("campaign");
    const email = need("email");
    const lead = {
      email,
      ...(opt["first-name"] ? { first_name: opt["first-name"] } : {}),
      custom_variables: { provena_enrollment_id: `spike-${stamp()}` },
    };
    await addLeads(
      campaign,
      [lead],
      `bulk-add one lead to campaign ${campaign} (run twice to observe duplicated_leads)`,
    );
    if (!opt["dry-run"]) await leadStatus(campaign, email);
  },
  async "add-lead-running"() {
    const campaign = need("campaign");
    const c = await call(
      "GET",
      `/api/v2/campaigns/${encodeURIComponent(campaign)}`,
    );
    if (c && c.status !== 1)
      fail(
        `campaign status is ${c.status} (${CAMPAIGN_STATUS[c.status] ?? "unknown"}), not active; run activate first`,
      );
    await commands["add-lead"]();
    if (!opt["dry-run"])
      console.log(
        "re-read the campaign now and after the next send window; status should still be 1 and the lead should show a scheduled step 1.",
      );
  },
  async activate() {
    const id = need("campaign");
    console.log(
      JSON.stringify(
        describeCampaign(
          await call(
            "POST",
            `/api/v2/campaigns/${encodeURIComponent(id)}/activate`,
            undefined,
            {
              mutating: true,
              describe: `activate campaign ${id} — real mail will be sent to the leads in it`,
            },
          ),
        ),
      ),
    );
  },
  async pause() {
    const id = need("campaign");
    console.log(
      JSON.stringify(
        describeCampaign(
          await call(
            "POST",
            `/api/v2/campaigns/${encodeURIComponent(id)}/pause`,
            undefined,
            { mutating: true, describe: `pause campaign ${id}` },
          ),
        ),
      ),
    );
  },
  async resume() {
    console.log("resume is the documented activate call on a paused campaign");
    await commands.activate();
  },
  async "update-copy"() {
    const id = need("campaign");
    const current = await call(
      "GET",
      `/api/v2/campaigns/${encodeURIComponent(id)}`,
    );
    const marker = opt.marker ?? `[edited ${stamp()}]`;
    const steps = structuredClone(
      current?.sequences?.[0]?.steps ?? sequenceSteps(),
    );
    if (opt["reschedule-unit"])
      for (const st of steps) st.delay_unit = opt["reschedule-unit"];
    if (steps[1]?.variants?.[0])
      steps[1].variants[0].body = `<p>Step 2 ${opt["merge-token"]} follow-up. ${marker}</p><p>Tharsihan<br/>Head of Talent @ Provena</p>`;
    console.log(
      `step 2 body will gain the marker "${marker}"; the received step 2 shows whether an in-flight lead re-reads copy (E4)`,
    );
    const updated = await call(
      "PATCH",
      `/api/v2/campaigns/${encodeURIComponent(id)}`,
      { sequences: [{ steps }] },
      {
        mutating: true,
        describe: `PATCH sequences of campaign ${id} (status ${current?.status})`,
      },
    );
    if (updated)
      console.log(JSON.stringify(describeCampaign(updated), null, 2));
  },
  async "webhook-create"() {
    const url = need("url");
    const token = randomBytes(32).toString("hex");
    console.log(
      `webhook Authorization value (printed once, never again; SHA-256 prefix ${createHash("sha256").update(token).digest("hex").slice(0, 12)} is what the evidence keeps):\nBearer ${token}`,
    );
    const headers = { Authorization: `Bearer ${token}` };
    const base = { target_hook_url: url, headers, campaign: null };
    const types = opt["per-event"]
      ? ((await call("GET", "/api/v2/webhooks/event-types"))?.event_types?.map(
          (t) => t.id,
        ) ?? [])
      : ["all_events"];
    console.log(
      `subscribing ${opt["per-event"] ? "one webhook per event type" : "one all_events webhook"}: ${types.join(", ")}`,
    );
    for (const event_type of types) {
      const created = await call(
        "POST",
        "/api/v2/webhooks",
        { ...base, name: `${opt.prefix}${event_type}-${stamp()}`, event_type },
        { mutating: true, describe: `create webhook for ${event_type}` },
      );
      if (created)
        console.log(
          "created webhook:",
          created.id,
          created.event_type,
          "status",
          created.status,
        );
    }
  },
  async "webhook-list"() {
    const body = await call("GET", `/api/v2/webhooks?limit=${opt.limit}`);
    for (const w of body?.items ?? [])
      console.log(
        JSON.stringify({
          id: w.id,
          name: w.name,
          event_type: w.event_type,
          status: w.status,
          timestamp_error: w.timestamp_error,
          header_names: Object.keys(w.headers ?? {}),
        }),
      );
    console.log(
      "status 1 = active, -1 = disabled after delivery failures (SDK doc); PATCH /api/v2/webhooks/{id}/resume re-enables.",
    );
  },
  async "webhook-test"() {
    const id = need("webhook");
    await call(
      "POST",
      `/api/v2/webhooks/${encodeURIComponent(id)}/test`,
      {},
      {
        mutating: true,
        describe: `send Instantly's test payload through webhook ${id}`,
      },
    );
  },
  async "webhook-resume"() {
    const id = need("webhook");
    await call(
      "PATCH",
      `/api/v2/webhooks/${encodeURIComponent(id)}/resume`,
      {},
      { mutating: true, describe: `resume webhook ${id}` },
    );
  },
  async "webhook-events"() {
    const body = await call("GET", `/api/v2/webhook-events?limit=${opt.limit}`);
    for (const e of body?.items ?? [])
      console.log(
        JSON.stringify({
          id: e.id,
          timestamp_created: e.timestamp_created,
          event_type: e.payload?.event_type,
          success: e.success,
          status_code: e.status_code,
          retry_count: e.retry_count,
          will_retry: e.will_retry,
          timestamp_next_retry: e.timestamp_next_retry,
          retry_group_id: e.retry_group_id,
          payload_keys: Object.keys(e.payload ?? {}),
        }),
      );
  },
  async "lead-status"() {
    await leadStatus(need("campaign"), need("email"));
  },
  async "stop-lead"() {
    const campaign = need("campaign");
    const email = need("email");
    if (opt.mode === "delete") {
      const id = opt["lead-id"] ?? (await leadStatus(campaign, email))[0]?.id;
      if (!id) fail("no lead id to delete");
      await call(
        "DELETE",
        `/api/v2/leads/${encodeURIComponent(id)}`,
        undefined,
        { mutating: true, describe: `delete lead ${id} from the workspace` },
      );
    } else {
      // Documented stop path: moving the interest status away from "Lead" completes the campaign lead (202, asynchronous).
      await call(
        "POST",
        "/api/v2/leads/update-interest-status",
        {
          lead_email: email,
          campaign_id: campaign,
          interest_value: Number(opt.interest),
        },
        {
          mutating: true,
          describe: `set interest_value ${opt.interest} on the lead in campaign ${campaign}`,
        },
      );
    }
    if (!opt["dry-run"]) {
      console.log(
        "readback (repeat lead-status in a minute; the interest update is asynchronous):",
      );
      await leadStatus(campaign, email);
    }
  },
  async "bounce-lead"() {
    const campaign = need("campaign");
    const email = need("email");
    console.log(
      "the address must not exist on a domain you control, so the bounce lands on your own MX and no stranger is mailed",
    );
    await addLeads(
      campaign,
      [{ email, first_name: "Bounce" }],
      `bulk-add exactly one deliberately undeliverable address to campaign ${campaign}`,
    );
  },
  async cleanup() {
    const prefix = opt.prefix;
    const campaigns = await findCampaignsByPrefix(prefix);
    const webhooks = (
      (await call("GET", "/api/v2/webhooks?limit=100"))?.items ?? []
    ).filter((w) => typeof w.name === "string" && w.name.startsWith(prefix));
    console.log(
      `found ${campaigns.length} campaign(s) and ${webhooks.length} webhook(s) named ${prefix}*`,
    );
    for (const c of campaigns) {
      if (c.status === 1)
        await call(
          "POST",
          `/api/v2/campaigns/${encodeURIComponent(c.id)}/pause`,
          undefined,
          { mutating: true, describe: `pause ${c.name} before deleting` },
        );
      await call(
        "DELETE",
        `/api/v2/campaigns/${encodeURIComponent(c.id)}`,
        undefined,
        {
          mutating: true,
          describe: `delete campaign ${c.name} (${c.id}); assumption: its leads go with it — check the Leads tab afterwards`,
        },
      );
    }
    for (const w of webhooks)
      await call(
        "DELETE",
        `/api/v2/webhooks/${encodeURIComponent(w.id)}`,
        undefined,
        { mutating: true, describe: `delete webhook ${w.name} (${w.id})` },
      );
  },
  // Local capture endpoint for the tunnel option: logs header names, whether Authorization matched
  // the value passed as --marker (the full "Bearer …" string), and the redacted payload; answers 500
  // for the first --fail-first deliveries so retry timing and disablement can be observed.
  async receive() {
    let failures = Number(opt["fail-first"]);
    const expected = opt.marker ?? null;
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
        if (raw.length > 65_536) req.destroy();
      });
      req.on("end", () => {
        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          payload = `<non-json ${raw.length} bytes>`;
        }
        const auth = req.headers.authorization ?? null;
        const failing = failures > 0;
        if (failing) failures -= 1;
        record({
          delivery: true,
          method: req.method,
          header_names: Object.keys(req.headers),
          authorization_matched:
            expected === null ? "not checked" : auth === expected,
          event_type: payload?.event_type ?? null,
          payload: redact(payload),
          responded: failing ? 500 : 200,
        });
        res.writeHead(failing ? 500 : 200, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(failing ? '{"ok":false}' : '{"ok":true}');
      });
    });
    server.listen(Number(opt.port), () =>
      console.log(
        `capture listening on :${opt.port}; expose it with a tunnel and pass that URL to webhook-create --url`,
      ),
    );
    await new Promise(() => {});
  },
};

if (!command || !commands[command]) {
  console.error(
    `usage: node instantly-spike.mjs <${Object.keys(commands).join("|")}> [--env .env.local] [--yes] [--dry-run] ...\nevidence: ${EVIDENCE}`,
  );
  process.exit(command ? 2 : 0);
}
await commands[command]();
