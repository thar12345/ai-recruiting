# Slack client-note context from sourced profiles

Status: implementation reviewed; isolated database and worker verification passed;
full repository check passed; all merges paused.

Sourcing on main stores profile snapshots, including a headline and structured
employment and education. Ready approval is available. Slack already reads the
stored headline, but the client-note reader only extracted the legacy profile
format and four identity fields. A synthetic schema-v3 acceptance case reproduced
the missing employer at the registered note worker before the fix.

The append-only migration projects bounded, explicitly named stored facts from
schema-v2/v3 profiles. It retains the legacy projection for older formats and
queued jobs whose pinned input checksum matches the old projection. No source
checksum or immutable profile is rewritten. New helper functions are private
and unavailable to web, worker, public, and authenticated callers directly.
Unknown fields and links are omitted. Dates retain their stored precision;
missing dates and fields do not imply tenure or a completed qualification.

Header selection keeps its existing contract: the latest stored profile at the
first delivery claim is frozen with the card. Later profile snapshots cannot
rewrite a posted card. A missing headline stays omitted. Note drafting pins its
own profile snapshot when requested; it does not promise the same observation
as a later header claim.

Validation uses only synthetic profiles, injected provider fakes, production
repositories and registered worker functions in a new disposable database on
loopback port 55848. The owner-ready sandbox rig, shared Supabase stack, hosted
Slack gate and real email remain unchanged. This proves plumbing and grounding
checks, not live model quality. Independent review cleared the migration, access restrictions, checksum handling,
null-safe field guards, calendar validation and the same-story worker test.

Validation evidence:

- A clean replay applied all 256 migrations on the isolated rig.
- All 134 pgTAP suites passed: 6,486 assertions, including 21 focused profile checks.
- All 11 registered-worker acceptance stories passed, including generated note
  request, duplicate worker delivery, grounded persistence, protected Submit with
  source-draft lineage, card/header delivery and frozen-header duplicate checks.
- The rig uses explicit disposable Auth/Storage service stubs. These tests do not
  establish hosted Auth or real Slack/OpenAI behavior.
- Full `pnpm check` passed: type/lint/architecture gates, all unit suites and both
  app builds, including 2,953 web tests and 752 workflow tests. Browser state on
  the owner-ready rig is unchanged.

The branch stacks on draft #600. Integration of its shared migration requires
owner coordination; no merge or retarget is authorized during the current pause.
