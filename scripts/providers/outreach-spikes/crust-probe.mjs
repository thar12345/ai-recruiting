// Crust Data entitlement probe for Provena OS (requirements.md §4·H, readiness dossier "Crustdata").
//
// Purpose: answer, once and by hand, whether the account's key is entitled to
// POST /person/contact/enrich, what account discovery and credits actually
// return, and what the contact-enrich envelope looks like — without printing
// the key, any header value that is a credential, or any personal data.
//
// Phase A (always): GET /account/endpoints and GET /account/credits. Free per the dossier.
// Phase B (only with --enrich <linkedin-url>): exactly ONE POST /person/contact/enrich
//   with fields ["contact.personal_emails"]. THIS MAY SPEND UP TO TWO CREDITS and
//   requires the operator's explicit approval (H1/H3). Use a synthetic-safe public
//   URL chosen by the operator, never a candidate's.
//
// Run:
//   node crust-probe.mjs --dry-run                       # print the requests, send nothing
//   node crust-probe.mjs                                 # Phase A only
//   node crust-probe.mjs --enrich https://www.linkedin.com/in/<handle>
//   node crust-probe.mjs --env /path/to/.env.local       # key file other than ./.env.local
//
// Exit codes: 0 done (whatever the HTTP outcomes), 2 key missing, 3 network failure/timeout.
//
// Assumptions taken from docs/INTEGRATION_API_READINESS.md (documented, not observed):
//   base URL https://api.crustdata.com; Authorization: Bearer <key>;
//   x-api-version: 2025-11-01; GET /account/endpoints, GET /account/credits,
//   POST /person/contact/enrich; projection field "contact.personal_emails";
//   rate headers x-ratelimit-limit/remaining/reset; cost header X-Credits-Used;
//   response is an array of { matched_on, match_type, matches[{ confidence_score, person_data }] }.
// Where the dossier is silent the script guesses and says so at runtime:
//   request identifier key "professional_network_profile_urls" (inferred from the
//   documented match_type "professional_network_profile_url"); the shape of the
//   endpoints list and the name of the credits figure are discovered, not assumed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE_URL = "https://api.crustdata.com";
const API_VERSION = "2025-11-01";
const TIMEOUT_MS = 30_000;
const ENRICH_PATH = "/person/contact/enrich";
const IDENTIFIER_KEY = "professional_network_profile_urls";
const REPORT_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "crust-probe-report.json",
);
const EMAIL_RE = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/;
const PHONE_RE = /(?:\+|\b)\d[\d\s().-]{8,}\d\b/;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : (args[i + 1] ?? "");
};
const dryRun = args.includes("--dry-run");
const enrichUrl = flag("--enrich");
const envFile = flag("--env") ?? "./.env.local";

const report = {
  ran_at: new Date().toISOString(),
  dry_run: dryRun,
  assumptions: [],
  phase_a: {},
  phase_b: null,
};
const note = (line) => {
  report.assumptions.push(line);
  console.log(`assumption: ${line}`);
};

// ---- key loading: value is held in a closure and never reaches the report or stdout
function loadKey() {
  const configuredKey = process.env.CRUSTDATA_API_KEY;
  if (configuredKey) return configuredKey;
  if (!fs.existsSync(envFile)) return undefined;
  for (const raw of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1 || line.slice(0, eq).trim() !== "CRUSTDATA_API_KEY") continue;
    let value = line.slice(eq + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    return value || undefined;
  }
  return undefined;
}

const apiKey = dryRun ? "dry-run" : loadKey();
if (!apiKey) {
  console.log(
    `CRUSTDATA_API_KEY not configured (checked process.env and ${envFile}). No request sent.`,
  );
  process.exit(2);
}

// ---- shape helpers (structure only; never echo leaf strings from person data)
const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function keyPaths(value, prefix = "", out = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) keyPaths(item, `${prefix}[]`, out);
  } else if (isObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      const p = prefix ? `${prefix}.${k}` : k;
      out.add(p);
      keyPaths(v, p, out);
    }
  }
  return [...out].sort();
}

// Person data: every leaf string becomes <redacted:len>. match_type and status are
// enum-like vocabulary the probe exists to observe, so they are kept as-is.
const KEEP_KEYS = new Set(["match_type", "status"]);
function redact(value, key = "") {
  if (typeof value === "string")
    return KEEP_KEYS.has(key) ? value : `<redacted:${value.length}>`;
  if (Array.isArray(value)) return value.map((v) => redact(v, key));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redact(v, k)]),
    );
  return value;
}

// Account bodies should hold no personal data, but anything email-, phone- or
// token-shaped is masked before it is printed or written.
function sanitizeAccount(value) {
  if (typeof value === "string") {
    if (EMAIL_RE.test(value) || PHONE_RE.test(value)) return "<redacted-pii>";
    if (value.length >= 40 && !/\s/.test(value))
      return `<redacted:${value.length}>`;
    return value;
  }
  if (Array.isArray(value)) return value.map(sanitizeAccount);
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, sanitizeAccount(v)]),
    );
  return value;
}

function looksLikePii(value) {
  if (typeof value === "string")
    return EMAIL_RE.test(value) || PHONE_RE.test(value);
  if (Array.isArray(value)) return value.some(looksLikePii);
  if (isObject(value)) return Object.values(value).some(looksLikePii);
  return false;
}

function findAll(value, predicate, found = []) {
  if (predicate(value)) found.push(value);
  if (Array.isArray(value)) value.forEach((v) => findAll(v, predicate, found));
  else if (isObject(value))
    Object.values(value).forEach((v) => findAll(v, predicate, found));
  return found;
}

function findNumberByKey(value, re, prefix = "") {
  if (!isObject(value) && !Array.isArray(value)) return undefined;
  for (const [k, v] of Object.entries(value)) {
    const p = Array.isArray(value)
      ? `${prefix}[${k}]`
      : prefix
        ? `${prefix}.${k}`
        : k;
    if (typeof v === "number" && re.test(k)) return { path: p, value: v };
    const nested = findNumberByKey(v, re, p);
    if (nested) return nested;
  }
  return undefined;
}

function interestingHeaders(headers) {
  const out = {};
  for (const [name, value] of headers) {
    if (/^x-ratelimit-|^retry-after$|^x-credits-used$|request-?id/i.test(name))
      out[name] = value;
  }
  return out;
}

// ---- transport
async function call(method, route, body) {
  const url = `${BASE_URL}${route}`;
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "x-api-version": API_VERSION,
    Accept: "application/json",
  };
  if (body) headers["Content-Type"] = "application/json";
  if (dryRun) {
    console.log(`would send ${method} ${url}`);
    console.log(`  header names: ${Object.keys(headers).join(", ")}`);
    if (body) console.log(`  body: ${JSON.stringify(body)}`);
    return undefined;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return {
      status: response.status,
      elapsed_ms: Date.now() - started,
      is_json: json !== undefined,
      json,
      headers: interestingHeaders(response.headers),
    };
  } catch (error) {
    const reason =
      error?.name === "AbortError"
        ? `timeout after ${TIMEOUT_MS} ms`
        : (error?.message ?? "network failure");
    console.log(`${method} ${route}: network failure (${reason})`);
    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify(
        { ...report, network_failure: { method, route, reason } },
        null,
        2,
      ),
    );
    process.exit(3);
  } finally {
    clearTimeout(timer);
  }
}

function printCommon(label, r) {
  console.log(`\n== ${label}`);
  console.log(
    `status: ${r.status}   json body: ${r.is_json}   elapsed: ${r.elapsed_ms} ms`,
  );
  console.log(
    `top-level keys: ${isObject(r.json) ? Object.keys(r.json).join(", ") || "(none)" : Array.isArray(r.json) ? `(array of ${r.json.length})` : "(not an object)"}`,
  );
  console.log(`headers of interest: ${JSON.stringify(r.headers)}`);
  console.log(
    `request-id header present: ${Object.keys(r.headers).some((h) => /request-?id/i.test(h))}`,
  );
}

// ---- Phase A
note(
  `identifier key for ${ENRICH_PATH} is "${IDENTIFIER_KEY}" (dossier is silent; inferred from match_type)`,
);
note(
  "entitlement is judged by any string or key in /account/endpoints containing the enrich path",
);
note(
  "credits remaining is the first numeric value under a key matching /remaining|balance|credits/i",
);

const endpoints = await call("GET", "/account/endpoints");
const credits = await call("GET", "/account/credits");

if (endpoints) {
  printCommon("GET /account/endpoints", endpoints);
  const entries = findAll(
    endpoints.json,
    (v) =>
      (typeof v === "string" && v.includes(ENRICH_PATH)) ||
      (isObject(v) &&
        (ENRICH_PATH in v ||
          Object.values(v).some(
            (x) => typeof x === "string" && x.includes(ENRICH_PATH),
          ))),
  );
  const enrichEntries = entries.filter((e) => isObject(e)).map(sanitizeAccount);
  const listPresent =
    findAll(
      endpoints.json,
      (v) =>
        (typeof v === "string" && v.startsWith("/")) ||
        (isObject(v) && Object.keys(v).some((k) => k.startsWith("/"))),
    ).length > 0;
  console.log(`per-endpoint list present: ${listPresent}`);
  console.log(`${ENRICH_PATH} appears: ${entries.length > 0}`);
  if (enrichEntries.length)
    console.log(`matching entries: ${JSON.stringify(enrichEntries)}`);
  else if (entries.length)
    console.log(
      `matching value(s) are bare strings/keys: ${JSON.stringify(sanitizeAccount(entries))}`,
    );
  if (looksLikePii(endpoints.json))
    console.log(
      "note: body contains email- or phone-shaped strings (redacted in report)",
    );
  report.phase_a.endpoints = {
    ...endpoints,
    json: undefined,
    key_paths: keyPaths(endpoints.json),
    list_present: listPresent,
    enrich_present: entries.length > 0,
    enrich_entries: enrichEntries,
    body: sanitizeAccount(endpoints.json),
  };
}
if (credits) {
  printCommon("GET /account/credits", credits);
  const remaining = findNumberByKey(credits.json, /remaining|balance|credits/i);
  console.log(
    `credits remaining: ${remaining ? `${remaining.value} (at ${remaining.path})` : "not found"}`,
  );
  if (looksLikePii(credits.json))
    console.log(
      "note: body contains email- or phone-shaped strings (redacted in report)",
    );
  report.phase_a.credits = {
    ...credits,
    json: undefined,
    key_paths: keyPaths(credits.json),
    remaining: remaining ?? null,
    body: sanitizeAccount(credits.json),
  };
}

// ---- Phase B
if (!enrichUrl) {
  console.log(
    "\nPhase B skipped: pass --enrich <linkedin-url> to send ONE contact-enrich request. It may spend up to two credits and needs the operator's approval.",
  );
} else {
  console.log(
    `\nPhase B: ONE POST ${ENRICH_PATH} — may spend up to two credits (operator-approved by passing --enrich).`,
  );
  const body = {
    [IDENTIFIER_KEY]: [enrichUrl],
    fields: ["contact.personal_emails"],
  };
  const r = await call("POST", ENRICH_PATH, body);
  if (r) {
    printCommon(`POST ${ENRICH_PATH}`, r);
    const paths = keyPaths(r.json);
    const first = Array.isArray(r.json) ? r.json[0] : r.json;
    const match0 = first?.matches?.[0];
    const personal = match0?.person_data?.contact?.personal_emails;
    const business =
      findAll(
        r.json,
        (v) => isObject(v) && ("business_emails" in v || "phone_numbers" in v),
      ).length > 0;
    const statuses = Array.isArray(personal)
      ? personal.map((e) => (isObject(e) ? e.status : undefined))
      : [];
    const summary = {
      key_paths: paths,
      envelope_is_array: Array.isArray(r.json),
      matches_count: Array.isArray(first?.matches)
        ? first.matches.length
        : null,
      confidence_score_present:
        match0 !== undefined && "confidence_score" in match0,
      confidence_score:
        typeof match0?.confidence_score === "number"
          ? match0.confidence_score
          : null,
      personal_emails_present: Array.isArray(personal),
      personal_emails_count: Array.isArray(personal) ? personal.length : null,
      status_field_present:
        statuses.length > 0 && statuses.every((s) => s !== undefined),
      status_values: [
        ...new Set(statuses.filter((s) => typeof s === "string")),
      ],
      business_or_phone_present_despite_projection: business,
      x_credits_used:
        r.headers["x-credits-used"] ?? r.headers["X-Credits-Used"] ?? null,
    };
    console.log(`key paths: ${paths.join(", ") || "(none)"}`);
    console.log(
      `matches[0].confidence_score: ${summary.confidence_score_present ? `present (${summary.confidence_score})` : "absent"}`,
    );
    console.log(
      `person_data.contact.personal_emails[]: ${summary.personal_emails_present ? `present, length ${summary.personal_emails_count}` : "absent"}`,
    );
    console.log(
      `per-address status field: ${summary.personal_emails_count ? (summary.status_field_present ? "present" : "absent on at least one address") : "n/a (no addresses)"}`,
    );
    console.log(
      `distinct status values: ${JSON.stringify(summary.status_values)}`,
    );
    console.log(
      `business/phone arrays present despite projection: ${business}`,
    );
    console.log(`X-Credits-Used: ${summary.x_credits_used ?? "absent"}`);
    report.phase_b = {
      request: { method: "POST", route: ENRICH_PATH, fields: body.fields },
      status: r.status,
      elapsed_ms: r.elapsed_ms,
      is_json: r.is_json,
      headers: r.headers,
      ...summary,
      body_redacted: redact(r.json),
    };
  }
}

if (!dryRun) {
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nreport written: ${REPORT_PATH}`);
}
