# Provena OS PRD — MVP

## North-Star Metrics (tracked from day one)

- Client approval rate — of candidates we submit, how many does the client approve? Provisional bar: above 50%. Target: 70%+.
- CPL approval rate — of candidates the agent surfaces, how many does the CPL approve? Same bars.
- Weekly approvals per role vs. target — the SLA the contract sells (3–5 client-approved candidates per role per week).
- Reply rate on outreach (provisional bar: ~11%).
- Time to first submitted candidate — from intake call to first candidate in the client’s Slack (target: under 5 business days). The 4–5 day mailbox warm-up (V1-OUT-27) is the binding constraint on this number; every other setup step can run in parallel with it.
- CPL minutes per approved candidate — the number that decides whether one person can really run 30 roles.

## 2. Core Object Model

Plain-English sketch of the main “things” in the system and how they connect. Get these right in V1 and every later wave just adds features on top.

A Company is a client. It has many Roles, one Company Brain, its Slack connection, one suppression list, and rollup stats. Sending domains and mailboxes are listed at Company level but owned by individual Roles (V1-OUT-1). It also carries a locally persisted record of company-level facts — firmographics, logo, headcount, funding — with a last-refreshed timestamp, so product screens read from our own database instead of calling a provider (V1-INT-27).

A Role is one job we’re filling. It belongs to a Company and has: a status (Draft / Active / Paused / Archived), a hiring manager, an assigned CPL, the job description, a scheduling link, a Slack channel, a weekly approval target, one Role Brain, its sourcing runs, its candidates, one sending domain with up to three mailboxes on it (V1-OUT-1/2), its outreach campaign, and its pile of feedback. Archiving a Role stops its campaign but keeps the domain and mailboxes attached, so a client who pauses hiring and returns months later un-archives the Role and the warmed infrastructure is still there.

A Role Brain is what we know about the job: must-haves, nice-to-haves, anti-patterns (e.g. “too senior,” “already been an AE”), target companies and backgrounds, salary band, location rules, seniority, and the selling points we pitch candidates. It keeps a version history — every edit and every piece of feedback is recorded.

A Sourcing Run is one batch search for candidates. It stores the Strategy used (Filters = who’s in the pool; Criteria = how profiles are ranked), the batch of candidates it returned (default 300) with their scores, and which version of the Brain it ran on.

A Candidate is one person, attached to one Role. They carry their profile data — including their profile photo, their full work history, and the logos of the companies they have worked at (V1-REV-11/12) — their contact info once enriched, their tier and score and the one-line reason for it, their current state (see the pipeline states in §3.0), and every message ever exchanged with them.

A Campaign is a Role’s sequence: the email steps and delays, the copy — one body per step, the same for every member — its published members, and which exact version was marked client-reviewed (V1-OUT-28). Every save appends an immutable version rather than overwriting; the client-review mark is a pointer at one of them, so an edit re-closes the launch gate by no longer matching rather than by anything clearing it. It carries nothing about who the mail comes from — that belongs to the mailbox it leaves through (V1-OUT-3).

A Reply is an inbound message from a candidate, linked to its Candidate and Campaign, with an AI label (Interested / Not Interested / Other). A reply that cannot be linked to a Candidate is held in the Unmatched bucket until the CPL links it by hand (V1-TRI-17/24).

A Submission is a candidate pushed to the client’s Slack: the note we wrote, the Slack message reference, the client’s decision, their feedback, and how long they took to decide.

A Feedback Event is any rejection or pass with its reason, and it records whose reason it is: the CPL’s judgment, the client’s decision, or the candidate’s own words when they turn us down (V1-TRI-23). Keeping the source distinct is not bookkeeping — “we think this person is too senior” and “this person says the comp is below their band” teach opposite lessons, and a learning loop that averages them will tune the Strategy away from good candidates for reasons that were never about fit. This is the fuel for that loop. It gets its own table from day one, even though the automated learning lands in V2.

## 3. Wave V1 — “One Role, End to End”

**Goal:** A CPL takes one real client role from a Slack request all the way to client-approved candidates, entirely inside Provena OS + Slack, with no spreadsheets holding it together.

**Definition of done:** one live role delivers 3 client-approved candidates in one week through the system.

Requirement ids (V1-XXX-n) are stable and never reused: a gap in the numbering (e.g. V1-SRC-2, V1-OUT-6, V1-TRI-12) marks a requirement that was merged or cut, on purpose — nothing is missing.

V1 deliberately leaves out: LinkedIn campaign creation inside the OS (campaigns are built and run by hand in HeyReach — though LinkedIn _replies_ do sync read-only into Triage, §3.5), all ATS integrations (client do-not-contact lists come in by CSV in V1 — V1-INT-15; automatic ATS exclusion sync is V2), automated scheduling, calendar integrations, analytics dashboards, building our own email infrastructure (we rent Instantly), automated intake-call booking, and anything multi-CPL. All of it comes back in V2/V3. Scope note: all clients and candidates are US-based — this simplifies compliance and email timing (see the Open Questions section of the full PRD).

### 3.0 Candidate pipeline states (build these exactly)

Surfaced → CPL-Approved or CPL-Rejected (with reason) → Published → In-Sequence → Replied (with label) → Submitted → Client-Approved or Client-Passed (with feedback) → Introduced → Scheduled → Interviewing → Offer. Every state change is timestamped and logged. The V2 analytics page is just a view over this log.

### 3.1 Intake & Role Setup

**What happens:** the client asks for a role in Slack, the CPL gets on a call with the hiring manager, and the call becomes the Role Brain.

- **V1-INT-1 (Client):** The client requests a new role by posting a message in their Provena Slack channel. No special format required.
- **V1-INT-2 (CPL):** In V1, the CPL notices the request themselves — no automated detection.
- **V1-INT-3 (Should):** A simple keyword alert (words like “new role,” “hiring”) sends the CPL a Slack DM when a request might have come in.
- **V1-INT-4 (CPL):** The CPL books the intake call with the hiring manager manually, using their own calendar link.
- **V1-INT-5 (CPL):** The CPL records the intake call with Granola.
- **V1-INT-6 (CPL):** The OS has a Create Role form.
- **V1-INT-7:** The form lets the CPL pick an existing Company or create a new one inline.
- **V1-INT-8:** The form takes the role title.
- **V1-INT-9:** The form takes the hiring manager’s name and email.
- **V1-INT-10:** The form takes the job description as either a URL (Google Doc or public ATS posting) or pasted text.
- **V1-INT-11:** When a JD URL is given, the system fetches the page and stores the extracted text on the role.
- **V1-INT-12:** The form takes the client’s interview scheduling link (a Calendly or Cal.com URL) — the calendar of whoever takes the first interview, usually the hiring manager. The CPL collects it on the intake call; it’s what candidates receive in the intro email after client approval (V1-SCH-2).
- **V1-INT-13:** The form takes the client’s Slack channel (picker or pasted channel ID).
- **V1-INT-14:** The form takes a weekly approval target, defaulting to 3. The CPL can raise it within the supported range when the client contract calls for a higher weekly commitment.
- **V1-INT-15:** The form accepts an optional do-not-contact CSV upload (emails and/or LinkedIn URLs) from the client — current employees, recent applicants, anyone off-limits. Uploaded entries go straight onto the Company’s suppression list (V1-SRC-19), so they’re blocked at both sourcing and send by the same machinery as everything else.
- **V1-INT-16:** A role can be created with just Company + title; every other field can be filled in later.
- **V1-INT-17:** A role cannot publish candidates to outreach until it has a JD, a Slack channel, and a warmed sending mailbox. The OS shows exactly which of these are missing.
- **V1-INT-18 (CPL):** The CPL pastes (or uploads) the Granola transcript into the role.
- **V1-INT-19 (AI):** An agent reads the transcript and produces a draft Role Brain with these fields: must-haves, nice-to-haves, anti-patterns (dealbreakers like “too senior” or “already been an AE”), target companies and backgrounds to source from, salary band, location and remote rules, seniority level, and the selling points we’ll pitch candidates. A field the call didn’t cover is left visibly empty — never guessed.
- **V1-INT-20 (AI):** Each extracted Brain item shows which transcript line it came from, so the CPL can verify it wasn’t made up.
- **V1-INT-21 (CPL):** The CPL can edit any Brain field.
- **V1-INT-22:** The CPL must explicitly approve the Brain. Sourcing cannot run on an unapproved Brain.
- **V1-INT-23 (AI):** When a Company is created, a research agent automatically searches the web and produces the Company Brain: what the company does, stage and funding, competitors, where their talent comes from, and selling points for candidates.
- **V1-INT-24 (AI):** The Company Brain has a fixed output format (same sections every time). This is one agent run, not a research product — time-box it.
- **V1-INT-25 (CPL):** The CPL can edit any Company Brain field.
- **V1-INT-26:** The Company Brain is built from two sources, not one. Crunchbase supplies the hard firmographics as structured data — funding stage, rounds and amounts, investors, headcount, founding date, and the company logo — and the research agent (V1-INT-23) covers the qualitative half: what they do, competitors, where their talent comes from, and the sell-points. This is a V1 integration, not a contingency held in reserve: the fields it replaces are precisely the ones an agent fills in by inference when the web is vague, and they are load-bearing twice over — the sell-points a CPL pitches turn on stage and funding, and the company logos the review queue renders (V1-REV-11) have no other documented source. One caveat to plan around: Crunchbase has had no readiness work at all. Unlike Crust Data there is no verified account, endpoint, field, pricing, or data-rights review, so it needs its own go/no-go spike before build — entitlement, the fields above, and whether commercial terms permit storing and displaying firmographics and logos. The Company Brain’s fixed output shape (V1-INT-24) does not change; only where the facts come from does.
- **V1-INT-27:** Company-level facts — firmographics, logo, headcount, funding, the fields behind V1-INT-23, and the company logos the review queue renders (V1-REV-11) — are persisted in our own PostgreSQL, not fetched from a provider on each read. Company data changes on the order of months while the review queue reads it hundreds of times an hour, so a card must never wait on a third-party call to draw. A scheduled background job refreshes each Company’s record monthly. The refresh touches machine-sourced fields only and never overwrites a field a CPL has edited (V1-INT-25) — a human correction outranks a provider, and silently reverting one would teach the CPL not to trust the screen. Every record shows when it was last refreshed.
- **V1-INT-28 (Should):** Intake is not a single call. A recurring weekly sync between the CPL and the hiring manager keeps the Role Brain current as the client’s thinking moves — which is usually what sits behind a sudden run of rejections. Its Granola transcript is appended to the role exactly like the intake one, and the agent proposes Brain changes as a reviewable diff; nothing auto-applies, and the Brain approval gate (V1-INT-22) still holds. Keep the sync short: the point is to stop the Brain going stale, not to add a second heavy intake. (Team decision, Aug 2026: Hayk Ghonaghchyan asked that intake stay lightweight and run as a weekly cadence rather than one long up-front call.)

### 3.2 Sourcing

**What happens:** an agent turns the Brains into a search strategy, runs it against Crust Data, and scores the results. Before the requirements, here is how the system works in plain English, because the Filters/Criteria split is the heart of sourcing:

Filters decide who is in the pool. Ranking criteria decide how everyone in the pool is ordered. Filters are database logic — they become a Crust Data query, and a profile either passes or doesn’t (title contains “SDR,” US-based, company under 500 people). Ranking criteria are either code-scored **signals** — company tenure, growth trajectory, experience bounds, and other facts the search response itself carries, scored deterministically with no AI judgment — or plain-English **judgement** criteria an AI reads against each profile, because things like “outbound-heavy motion, not inbound” aren’t a database field anyone can query. There is no separate penalty or anti-pattern-exclusion mechanism: a Brain anti-pattern the CPL wants enforced becomes a filter (excluded outright) or a judgement criterion (scored down), never a point deduction.

AI is involved twice, and gated by a human both times. First, a chat agent proposes filters and ranking together as one exact strategy version — it reads the Role Brain and Company Brain as context, may use tools (resolving a named company, testing a draft against real sample matches, exploring the dataset’s real vocabulary, finding a kind of company, searching the web for a fact tied to a public event) to ground what it proposes, and states its assumptions rather than applying a Brain suggestion silently. The CPL reads the reply, keeps refining by message, and only an approved exact version can run. Second, once a run pulls its batch, an AI judge reads each profile against every judgement criterion and returns one grounded `met`/`partly`/`not`/`not_enough_evidence` verdict per criterion; Provena code blends that with the signal scores into the score and tier, and the model never chooses either. So: AI proposes the strategy, the human approves it; AI judges each profile against its criteria, code performs the arithmetic, and the human reads the one results table. Running the query, duplicate/suppression checks, and the scoring and tier arithmetic are mechanical.

A quick example. Warp needs a Sr SDR; the CPL types “founding SDRs who worked at an early-stage company during its growth phase, ideally outbound-heavy, nobody who’s already an AE.” The agent proposes — Filters: title SDR/BDR, US, current title excludes Account Executive. Ranking: a signal criterion for company-stage tenure (high weight) and a judgement criterion for “outbound-heavy motion, not inbound” (high weight). A run scores every pulled profile: the signal criterion’s `0..1` fulfilment comes from the person’s own dated job history, and the judgement criterion’s verdict comes from the AI judge reading the profile against that exact sentence. Both blend under one denominator with high/medium/low magnitudes 3/2/1, clamped `0..100` and mapped to Tier 1 (`>=80`), Tier 2 (`>=50` and `<80`) or Tier 3 (`<50`); a 2.5-year outbound SDR at a Series B company scores Tier 1, with the judge’s own sentence as the reason for that criterion.

- **V1-SRC-1 (amended, CPL, AI):** The role’s Sourcing tab is a chat: the CPL describes who they want and the agent proposes filters and ranking together as one exact strategy version, naming its assumptions; a genuinely ambiguous first message may return one clarifying question instead of a spec. **Amended 2026-09-20** when chat-driven sourcing shipped; see `docs/plans/sourcing-chat.md`. **Amended further 2026-09-28 (S4, PRO-304 — see below):** a genuinely ambiguous message may instead return a bundle of up to three closed-option questions, and the agent can estimate a checklist version's rough match count and cost before the CPL commits to a real scan.
- **V1-SRC-3 (amended):** A strategy version is displayed as two tabs — Filters (who is in the pool) and Ranking (how the pool is ordered) — read from the stored version rather than always-editable blocks; a CPL may still remove one filter by hand. **Amended 2026-09-20**; see `docs/plans/sourcing-chat.md`. **Amended further 2026-09-26 (S1b, PRO-300):** a checklist version (V1-SRC-8/9 checklist addendum below) is displayed instead as a Checklist card with three always-visible sections — Search pool (the same chips), Requirements (each with its rule text, allowance and an "assumed" / "you chose" origin badge) and Preferences (the same ranking criteria) — in place of the Filters/Ranking tabs; a CPL removes a requirement or a preference the same way, by hand, appending an immutable version. This tabs-vs-card choice is per version kind, decided by the stored spec, never a CPL setting.
- **V1-SRC-4:** Filters translate to Crust Data query parameters: titles, companies, locations, tenure ranges, keywords.
- **V1-SRC-5:** Ranking criteria are a mix of code-scored signals and plain-English judgement criteria the CPL and the agent name together; either kind carries a high/medium/low weight. The judgement wording is readable English, not code: the CPL should be able to hand it to the hiring manager and have them nod. **Amended 2026-09-20** to drop the rubric-with-penalties framing; see `docs/plans/sourcing-chat.md`.
- **V1-SRC-6 (CPL):** Approving one exact strategy version, separately from writing it, is what gates Run. Nothing sources on an unapproved version, and a later hand edit or completed chat turn withdraws approval by arithmetic.
- **V1-SRC-21 (amended, CPL, AI):** The primary and only editing path is the chat agent. The CPL types intent in plain English (“client said fintech-adjacent is fine”); the agent replies with the exact new spec, naming its assumptions, and the change applies immediately as a new strategy version when the message resolves into one — there is no separate per-message confirm step, and a genuinely ambiguous message may instead return one clarifying question with no version written. Nothing runs on an unapproved version (V1-SRC-6). **Amended 2026-09-20:** the direct block-edit path (V1-SRC-23) is cut to removing one filter chip by hand; there is no separate mechanical-edit surface for ranking. **Amended further 2026-09-28 (S4, PRO-304 — see below):** the CPL can answer a bundled question by picking one of its closed options rather than typing a follow-up message; the reply is resolved to that option's own prompt and label text server-side, never trusted from the browser. See `docs/plans/sourcing-chat.md`.
- **V1-SRC-23 (amended, CPL):** The secondary editing path is direct but narrow: a CPL may remove one filter chip by hand, appending an immutable version with no separate reason field. There is no direct edit path for a ranking criterion or for adding a filter; that goes through the chat agent (V1-SRC-21). **Amended 2026-09-20**; see `docs/plans/sourcing-chat.md`.
- **V1-SRC-7:** A legacy (non-checklist) strategy version's run pulls a batch of profiles from Crust Data's indexed search endpoint — default 300, CPL-adjustable from 100 to 500 — in one bounded request whose `limit` is that selected size. It does not auto-page or exclude previously returned profiles at the provider; excluding a prior run's profiles on a re-run is tracked as a follow-up in the Strategy + Sourcing v2 Linear project. A checklist strategy version's run (S2, PRO-301) instead scans provider pages of 100 until it reaches the CPL-chosen match target (25/50/100/200, default 50), exhausts the provider's pool, or hits a page cap of forty or a milli-credit cap (default 250,000, ~250 credits), evaluating each page's rows against the checklist as they arrive and reporting the requested match count, scanned/match/near-miss/hidden counts, credits spent (or "unknown" when the provider never reported a cost) and why it stopped. Search-level data is cheap. Profile and contact enrichment (V1-REV-13, V1-OUT-17) remain as described below.
- **V1-SRC-8 (amended, AI):** Two kinds of ranking are blended, never one AI judgment call per profile against a whole rubric. A **signal** criterion (company tenure, growth trajectory, an experience bound, and similar facts the search response itself carries) is scored by deterministic code with no AI call; a **judgement** criterion is plain English an AI judge reads against each pulled profile once a run’s batch is scored, returning one grounded `met`/`partly`/`not`/`not_enough_evidence` verdict per criterion, addressed only by an opaque per-batch reference with every identity field stripped. High/medium/low magnitudes 3/2/1 are weights over one denominator of every scored-or-unknown signal criterion plus every judgement criterion; `met`/`partly`/`not`/`not_enough_evidence` fulfil `1`/`0.5`/`0`/`0`, and `not_enough_evidence` still occupies the denominator rather than being excluded from it. Provena clamps the blended result to `0..100`, rounds once to four decimal places, and maps `>=80` to Tier 1, `>=50` and `<80` to Tier 2, and `<50` to Tier 3. There is no separate penalty magnitude or maximum-deduction table. **Amended 2026-09-20**; see `docs/plans/sourcing-chat.md`. **Amended further 2026-09-25 (S1, PRO-300, backend only — see below):** a second, coexisting strategy kind exists alongside this one.
- **V1-SRC-9 (AI):** Each candidate gets a Tier (1/2/3) and a reason, both stored and shown in the results table; a signal criterion the scorer could not evaluate is shown as needing more detail, and a row a permanently failed judgement batch never reached keeps its signal-only score rather than a blended one.
- **V1-SRC-8/9 checklist addendum (S1, PRO-300):** A checklist version replaces open-ended judgement scoring with a closed set of **requirements** the CPL states explicitly — employer, role or company tenure, promotion count, title held, school, or years of experience, each with a stated allowance, nested at most three deep in `and`/`or`/`not` groups — evaluated by deterministic code, with no per-profile AI rubric and no tier arithmetic (S6, below, adds an AI judge for fuzzy conditions only, on people who already passed the code checks). Each requirement resolves to pass, near, fail or unverified (missing evidence, never guessed); a candidate bands **Match** when every requirement passes, **Near-miss** when exactly one is near its stated tolerance or exactly one is unverified and the rest pass, and **Hidden** otherwise — Hidden candidates are recorded but never shown, opening no Candidacy. A preference ranking (the existing signal criteria, still code-scored) orders Match above Near-miss, and a Near-miss row's displayed score is its raw preference score scaled by how close its one imperfect requirement came. As of 2026-09-26 this addendum is live end to end: `packages/contracts/src/sourcing-checklist.ts`, `packages/application/src/sourcing-checklist-evaluator.ts`, and the database/worker path described in `AGENTS.md`'s Sourcing section (S1a) are provider-network-free and proven by pgTAP suite `167_sourcing_checklist_bands.test.sql` plus a real-worker integration scenario; the Sourcing tab's Checklist card (V1-SRC-3 above), Matches/Near-misses tabs, Score column and Why column (S1b) are proven by the browser suite `apps/web/e2e/sourcing-checklist.spec.ts`. There is still no UI to author a requirement by hand — only the chat agent drafts and grounds a checklist version, and a CPL may only remove one. See `docs/plans/smart-sourcing-search.md`.
- **V1-SRC-8/9 AI-judged requirements and preferences (S6, PRO-305):** A checklist requirement whose whole rule is plain English (for example "has worked on payments infrastructure") is **AI-judged**; so may a preference. It is only ever a requirement's whole rule, never nested inside an `and`/`or`/`not` group, and the agent may use it only when no catalog field, derived fact or company fact answers the condition. Code checks run first; the judge sees only survivors that are not duplicates or suppressed, one grounded `met`/`partly`/`not`/`not_enough_evidence` verdict per criterion, and the judge never chooses a band. Verdicts map to closeness `1`/`0.5`/`0`/unverified, so the existing band rules apply unchanged (a `not` hides the person; `partly` or `not_enough_evidence` is a Near-miss only when every other requirement passes). A Candidacy opens only after judging, and only for a final Match or Near-miss; a person the judge hides never has one. While the judge runs, a code survivor counts toward the requested match count as a provisional Match and the Run card and results say so; the final count can be lower. Results show each judged requirement's verdict as text with the judge's one-sentence explanation visible. If the judge cannot resolve a person (retries exhausted or a fatal provider failure), that person is admitted on the provisional code band and marked **not fully scored** with the requirement shown as not judged; a checklist run is never failed for that reason and Retry scoring is not offered for it. A later rescore may judge the version again. Live cost, latency and quality of the judge and the agent's routing are not yet measured: S7 (PRO-306) supplies the guarded canary, the fixture recorder and a three-model comparison for the owner to run, and none of those runs has been made, so every corpus case is still provisional and hand-authored.
- **V1-SRC-8/9 company-fact definitions (S3, PRO-302):** A checklist requirement can name an editable, plain-English **definition** of a kind of company — for example "high-growth: private, at least $20M raised, at least 20% headcount growth a year, measured while the person was there" — instead of a guessed list of company names. The definition applies to whichever employers actually appear on a scanned profile, current or past (any, current only or past only), and the CPL edits its thresholds in place, which appends an immutable version. Company facts are fetched once per employer and cached: a cheap snapshot refreshed every thirty days, and a weekly headcount history fetched only when it decides a pass or fail and kept permanently. Growth is measured while the person was there where the history covers the stint, and falls back to today's figure only where it does not; the results Why chip says which. A missing or stale fact leaves the requirement unverified rather than guessed. A default "high-growth" definition and the predicate are taught to the agent, but no live turn has drafted one yet. See `docs/plans/smart-sourcing-search.md`.
- **V1-SRC-8/9 estimated and inferred attributes (PRO-308 to PRO-314):** A checklist can require
  an **estimated age** (from the first degree's dates, else a high-school end date, else the
  first job; off by two to four years; never under 16 at the first job), **years since
  graduating**, an **inferred gender** (from the first name against US name statistics; weak
  for names from outside the US), and a company's **funding stage or headcount while the person
  worked there**, with a minimum time at such a company. All are checked in code, never by the
  AI judge, and a profile that cannot answer reads **Not known**, which is a Near-miss at best.
  The Checklist card and the Why chips label every estimate and inference as one; headcount
  falls back to today's figure, labelled, and a past employer's stage that cannot be read is
  Not known. The agent drafts these from plain requests and asks which age range "young" means
  (default under 30). Only an age ceiling narrows the search pool, as a loose ceiling on years
  of experience that keeps people with no recorded figure. Filtering by inferred sex or
  estimated age is an owner decision (D1, D2).
- **V1-SRC-8/9 a funding round in a stated time (PRO-316 to PRO-319):** A company definition can
  require that the company **raised a funding round, or went public, within the last N months**
  (1 to 120): at a named stage ("raised Series C in the last 12 months"), at any stage (any
  equity round; debt, grants, secondaries and convertible notes do not count), or the IPO. The
  window is calendar time before the run's pool date and does not depend on when the person
  joined; the requirement says which employer is read ("works at" is the current one). It is
  checked in code from the cached company facts, never by the AI judge, a web search or a
  company list. A wanted round inside the window passes, one up to three months before it is a
  **Near-miss**, and an employer with no funding round on record reads **Not known** (a
  Near-miss at best), never "not met" (owner decisions M-D2 and M-D3). The Checklist card states
  the condition and its definition form edits it; the Why chip shows the round and its month
  ("Raised Series C · Mar 2026"). The agent drafts it from plain requests, asks how recent
  "recently funded" means (3, 6 or 12 months, default 6), and says that round dates come from
  the company data, which can lag an announcement by about a month. It does not narrow the
  search pool (M-D4), so near-misses can be many. Headcount milestones and "was employed there
  when the round happened" are not built.
- **V1-SRC-7 Find N more and rescore (S5, PRO-303):** Once a checklist run has completed, the CPL can ask for more matches or re-check the people already scanned. **Find N more** (25/50/100/200) continues the same search from its saved provider cursor at the same pool date, and requires the current approved version and an unchanged provider query; it carries every earlier result and decision forward, so the newest run always holds the whole set, and reads "Found N more people scanned · M matches and K near-misses in all". Editing an allowance, a preference weight or a definition through the Checklist card's inline controls saves a new version and, when a completed checklist run exists, re-checks its people at no cost from their saved profiles and the cached company facts, never the provider; it reads "Re-checked N people: M still match · 0 credits". A tuning save is refused while a search is running, and a re-check does not require approval, so it can be reviewed before a paid continuation. A person whose saved profile has been redacted is not re-checked. A judgement-bearing version's re-check re-judges its survivors and spends model tokens.
- **V1-SRC-7 credit cap covers company facts (S7, PRO-306):** A checklist run's credit cap (default about 250 credits) bounds people-search spend and company-fact spend together. Each page's company-fact lookups are trimmed to the budget the cap still leaves, worst case reserved before each provider batch, and a company left unfetched stays unverified: a person who depends on it bands Near-miss or Hidden rather than on an invented fact. The Run card reports credits spent, split between people and company sources.
- **V1-SRC-1/7 bundled-questions-and-estimate addendum (S4, PRO-304):** Instead of guessing, the agent may bundle up to three closed-option clarifying questions in one reply; a CPL's answer is resolved server-side against the Role's exact newest bundle and remembered as part of the conversation, never trusted from the browser. The agent may also call a sixth tool, `estimate_checklist`, that samples up to one hundred profiles through the existing preview port, evaluates them against a checklist draft's own Match/Near-miss bands, and prices a bounded, most-frequent-employer-first slice of uncached company-fact lookups — so a reply can name a rough match count and expected credit spend before the CPL commits to a real scan (V1-SRC-7). A widened, allowance-derived pool bound (`deriveSafeNarrowing`) keeps that estimate's own recall-safe filter honest as a requirement's rule changes underneath it. As of 2026-09-28 the database contract, application logic, worker wiring and Sourcing tab UI are checked and proven by pgTAP, package tests and the browser suite: the chat shows a bundle as one radio group per question with the default preselected (interactive only on the newest turn), shows a kept estimate as one line (an honest empty state at zero matches, plus a partial company-fact-coverage note) and re-projects the same figures on the Run card for the selected match count. When that projection would exceed the fixed 250-credit run cap, Run asks for confirmation before it submits; the cap itself never moves, and an estimate that cannot be projected never blocks Run. See `docs/plans/smart-sourcing-search.md`.
- **V1-SRC-10 (amended):** An anti-pattern the CPL wants enforced becomes a filter (a hard exclude, where the data allows it) or a judgement criterion (an AI-scored ranking factor; in a checklist version, an AI-judged requirement or preference) — there is no separate score-penalty mechanism. **Amended 2026-09-20**; see `docs/plans/sourcing-chat.md`.
- **V1-SRC-11 (AI, deferred):** Before each new run, the agent reads the role’s most recent ~50 Feedback Events and adjusts the strategy. Not built for the chat-driven agent; tracked as a follow-up in the Strategy + Sourcing v2 Linear project. The agent’s own up-to-ten-prior-turns memory is conversational context, not this feedback-driven adjustment.
- **V1-SRC-12 (AI, deferred):** The adjustment is shown as a readable diff, e.g. “Tightened: now excluding candidates with a prior AE title — 4 rejections cited this.” Deferred with V1-SRC-11.

- **V1-SRC-13 (deferred):** When a fully successful run completes with fewer than 20 distinct, eligible, net-new candidates whose accepted evaluation is Tier 1 or Tier 2, the OS shows an “Expand?” prompt. Not built; tracked as a follow-up in the Strategy + Sourcing v2 Linear project.
- **V1-SRC-14 (AI, deferred):** The Expand prompt proposes specific relaxations that the CPL approves or edits. Deferred with V1-SRC-13.
- **V1-SRC-15 (CPL, deferred):** The CPL can import candidates manually via CSV. Not built; tracked as a follow-up in the Strategy + Sourcing v2 Linear project.
- **V1-SRC-16 (CPL, deferred):** The CPL can import candidates by pasting LinkedIn URLs. Deferred with V1-SRC-15.
- **V1-SRC-17 (deferred):** At import, each candidate is looked up in Crust Data to fill in their full professional profile. Deferred with V1-SRC-15.
- **V1-SRC-26 (deferred):** After profile fill-in, imported candidates are scored and tiered exactly like sourced ones and land in the same results table. Deferred with V1-SRC-15.
- **V1-SRC-18 (amended):** A candidate with a provider-confirmed successful outbound contact for another Role in the open-lower-bound window `(check time - 90 days, check time]` can’t be surfaced unless the CPL explicitly overrides that evidence. **Amended 2026-09-20:** the chat-driven run checks only for an existing Candidacy and an active Company suppression before opening one (V1-SRC-19); this recent-contact check is out of scope for it and remains a follow-up in the Strategy + Sourcing v2 Linear project.
- **V1-SRC-19:** Every Company has one internal suppression list: everyone who unsubscribed, bounced, replied not-interested, or was manually added. It is checked when candidates are surfaced.
- **V1-SRC-20:** The suppression list is checked again at send time. (Two independent checks, on purpose.)

### 3.3 CPL Review Queue

**What happens:** the CPL flies through the batch, approving or rejecting, and every rejection records the judgment for later learning. This screen is where CPL hours go — treat its speed as a feature.

**Current Approval Flow boundary (2026-10-08):** a completed sourcing run's
candidates are reviewed on the Sourcing results section (V1-SCR-7/8), in
the table or the card view, from their saved profiles and pinned scoring
evidence. Approve moves the candidacy into Ready; Reject atomically saves
the required reason, feedback and Role-specific terminal decision; the row
then shows the stored decision. Skip and the review passes were removed
(owner decision, 2026-10-08): a candidate is undecided until Approve or
Reject is stored, and a Decision filter narrows the run to undecided,
approved or rejected rows. Only the separate Publish selection creates
campaign membership and contact-enrichment intent. Stored feedback does not
automatically rewrite the current sourcing strategy. Reversing a stored
decision is a tracked follow-up (D5 in `plans/candidate-review-revamp.md`).
Bulk actions (V1-REV-9), company logos (V1-REV-11), AI highlights and paid
profile enrichment (V1-REV-13) remain target capabilities outside this
delivered slice.

The card uses the exact run-result snapshot. New v3 snapshots can include
verified education degree, school description and location; older v1/v2
snapshots cannot recover fields already discarded. Current/past employment and
education collections remain bounded, with known truncation shown and partial
dates preserved. Employment descriptions and field of study remain unavailable
until their returned source shapes are verified. Missing photos, history or
AI judgement render as missing evidence rather than invented content or failed
criteria. Review makes no per-card enrichment request. The
[candidate review revamp plan](plans/candidate-review-revamp.md) records
the decisions, verification status and residual limits.

- **V1-REV-1 (CPL):** The review queue is the Sourcing results section: the run's candidates as a table or, with a toggle, as profile cards. (Amended 2026-10-08; the one-card-at-a-time focus mode was removed — see `plans/candidate-review-revamp.md`.)
- **V1-REV-2:** A card shows: name, headline, current company and tenure, Tier, the ranking reason, and a LinkedIn link — plus the profile media and work history required by V1-REV-11/12.
- **V1-REV-3:** A card highlights which Criteria the profile matched and missed, so the CPL sees why it scored the way it did.
- **V1-REV-4 (CPL):** Two clearly separated buttons on every reviewable row and card: Approve, Reject. (Skip was removed 2026-10-08; a candidate is undecided until one of the two is stored.) Everything in V1 is clickable — no keyboard shortcuts (those arrive in V2 once the flows are settled — see V2-TRI-4).
- **V1-REV-5:** Rejecting requires a reason. Never optional.
- **V1-REV-6:** Rejection reasons are quick-pick chips built from the Role Brain’s anti-patterns plus standards (“too senior,” “too junior,” “wrong industry,” “tenure too long,” “already done this exact role”), plus a free-text option.
- **V1-REV-7:** Rejecting takes at most two clicks: the Reject button, then a reason chip (free text optional on top).
- **V1-REV-8:** Every rejection is stored as a Feedback Event.
- **V1-REV-9 (CPL):** A table view of the whole run supports bulk actions (e.g. approve all Tier 1, reject all Tier 3) with a confirm step.
- **V1-REV-10:** Approved candidates land in the role’s Ready pool.
- **V1-REV-11:** The card shows the candidate’s LinkedIn profile photo and the logo of each company in their history. This is not decoration. A recruiter reads a face and a row of logos faster than they read a paragraph, and “a Series B fintech you have heard of” lands as a logo in a way it never lands as a company name in body text — on a screen where CPL minutes per approved candidate is a North-Star metric, that difference compounds across a 300-profile batch. Company logos are served from the persisted company record that Crunchbase populates (V1-INT-26/27), never fetched per card. The profile photo is expected in the search-level payload and stored when the candidate is surfaced (V1-SRC-7) — but Crust Data’s documented search output does not name an image field either way, so confirming it is a go/no-go item on the same spike that clears the rest of sourcing; if search doesn’t carry it, the photo rides the Tier-1 enrichment path in V1-REV-13 rather than forcing a full-batch enrich. Either way review happens before contact enrichment (V1-OUT-17), so nothing on this card may depend on the publish-time step. A missing photo or logo renders as a neutral initial-based placeholder — the card never breaks and never blocks on a missing image.
- **V1-REV-12:** The card shows the candidate’s work experience as a readable timeline — company, title, dates, and duration for each role, most recent first — not just their current position. Each role carries the description the candidate wrote under it, where the profile has one: “trained 12 BDRs and scaled pipeline from $1M to $4M” is the line that decides an approve in a single read, and it is the richest thing on a profile for this screen (the outreach hook it also fed is cut from V1 — see V1-OUT-29) — it is the candidate stating their own achievement in their own numbers, which is both more specific than anything we could infer and safe to quote back to them. Crust Data documents a `description` field on the role beside the title, and the sourcing request already asks for the `experience` block, so expect it at search level for the current role; whether past roles carry it too is unconfirmed and belongs on the sourcing spike’s go/no-go list, because it changes how good both this card and the outreach copy can be. Where a description is missing the timeline still renders on title, company, and dates alone. Tenure pattern is the thing the CPL is actually judging: two years in one seat reads differently from three eight-month stints, and neither is visible in a headline. Alongside it the card surfaces the profile’s notable detail — promotions within a company, and education; both come out of the employment/education view every search result already carries. The candidate’s own summary text is not reliably in that view and follows the enrichment path set out in V1-REV-13. All of it is profile data as pulled, never AI-summarized prose, because the CPL cannot verify a summary at review speed and an invented detail here becomes a rejection reason that teaches the system something false. The AI’s contribution to this screen stays exactly what it was: the tier, the one-line reason, and the matched-vs-missed criteria (V1-REV-3).
- **V1-REV-13 (AI):** The card leads with standout signals — the two or three genuinely notable things this person has done, wherever the profile supports them: founded something, was employee #3, promoted twice in eighteen months, built an outbound motion from scratch, carried a number and beat it, came out of a name-brand team back when it was one. This is what a good recruiter’s eye catches in the first two seconds, and it is exactly what a tier score flattens away — the difference between “SDR, 3 years” and a person worth writing to. The AI’s job here is **selection, not authorship**: it picks facts already present in the profile and renders them as short chips, each carrying the same provenance link the Brain items use (V1-INT-20), so one click reveals the profile field it came from. It may not characterize, embellish, or infer — “grew the team” is a signal only if the profile says so, and a fabricated highlight is worse than none because it is the one thing on the card the CPL is most likely to repeat to the client. Where the profile supports nothing standout, the row is simply absent; that absence is honest and tells the CPL something on its own. Two sources, because the halves cost very differently. **Structural signals** — founded or co-founded something, was there when the company was twenty people, three titles in four years, an unusual trajectory — are computable from the employment and education view every search result already carries, so they cost nothing extra and appear on all 300. **Recognition signals** split once more, by which field holds them. Achievements the candidate wrote into a role description — “trained 12 BDRs,” “scaled pipeline to $4M,” “first rep hired” — ride along with the experience block the batch already requests (V1-REV-12), so wherever descriptions come back they cost nothing extra, and they are the best material on the card. Formal honors and certifications — President’s Club, awards, credentials — sit in dedicated fields that Crust Data’s search output does not reliably return, as does the profile-level summary; each of those needs a Profile Enrich call for that person. V1 runs that enrich on Tier 1 only, after scoring: those are the candidates the CPL reads closely and writes to, and confining it there keeps the added volume in the same order as publish-time enrichment rather than paying for all 300, half of which get rejected. Tier 2 gets a per-card “load full profile” action for when the CPL wants it; Tier 3 never enriches. These were also to have fed the outreach hook, but per-candidate personalization is cut from V1 (V1-OUT-29), so in V1 the extraction serves this screen alone; nothing else has to change if the hook returns.

### 3.4 Outreach

**What happens:** we email candidates from a lookalike client domain, in the hiring manager’s name (that’s the reply-rate driver — a founder emailing you beats a recruiter every time). Before the requirements, here is how the whole campaign system works in plain English:

**Where things live.** The campaign — the sequence, the copy, the gates, who’s in it — lives in Provena OS. Instantly is only the sending engine underneath: our OS tells it what to send, to whom, from which mailbox, and it presses send, respects the daily cap, stops on reply, and pipes replies back to us. The CPL never works inside Instantly’s dashboard; it’s plumbing. LinkedIn is the exception in V1: it runs by hand in HeyReach, outside the OS entirely.

**What a campaign is.** One campaign per role. It has three parts: (1) a sequence — 2 or 3 email steps spaced over days, ending in a polite breakup; (2) the copy — the actual words in the emails (one subject line on step 1, and a body per step), AI-drafted and CPL-edited, and **the same for every member**; (3) its members — the candidates the CPL has published into it. A candidate isn’t “in the campaign” until the CPL explicitly puts them there. The sending identity is not a fourth part: the Role’s mailboxes carry it, and a campaign sends across all of them (V1-OUT-3).

**The life of a campaign, start to finish:** approving the Role Brain asks the agent for the Role’s first sequence, so the CPL opens the role’s Outreach tab to copy already waiting → the CPL edits it, or redrafts it saying what was wrong → the CPL walks the client’s hiring manager through the sequence and marks it client-reviewed (V1-OUT-28) → meanwhile the Role’s domain and mailboxes warm up (4–5 days — still the longest single lead time in setup, so start it the day the client signs) → once at least one mailbox is warmed and the sequence is client-reviewed, the CPL publishes candidates from the Ready pool → publishing triggers enrichment to find each person’s email → candidates with an email enter the sequence via Instantly; candidates without one are flagged LinkedIn-only and exported to HeyReach → sends go out day 0, day 3, day 7 → the moment anyone replies, their sequence stops and the reply lands in Triage. From here on, that candidate belongs to Triage (§3.5), not the campaign.

**The three hard gates, and why each exists:** (1) a warmed mailbox — sending from a cold mailbox torches deliverability for every future campaign on that domain; (2) client-reviewed sequence — the emails go out in a named person’s name, from a domain wearing the client’s brand, so the client reads the words before they are sent rather than after (V1-OUT-28); (3) explicit publish — no candidate is ever emailed automatically just because they were approved, so the CPL always controls exactly who gets contacted and when. All three are enforced by the Launch button staying disabled until every gate is green.

#### Sending infrastructure

- **V1-OUT-1 (CPL):** The CPL orders a Role’s sending domain from inside the OS, via Instantly’s done-for-you domain service (pattern: {client}careers.com — e.g. warpcareers.com). One domain per Role, not one shared by a Company’s Roles. Two things force it. A Role needs up to three mailboxes of its own (V1-OUT-2), and the providers allow at most five accounts on a domain, so two Roles do not fit. And once a mailbox is simply a person on a Role’s domain, the domain is the only thing that says which Role a mailbox belongs to — a shared domain would need a second record saying it again, and two records saying one thing are two records that can disagree.

  The cost is real and accepted: a Company’s second Role warms its own domain rather than inheriting a warmed one, so the 4–5 days (V1-OUT-27) sits on every Role’s critical path rather than only the first. It runs in parallel with intake, Brain building and sourcing, none of which need a warm mailbox, so it costs calendar time only if the domain is ordered late. Order it the day the client signs the Role.

- **V1-OUT-2:** A Role has up to three mailboxes on its domain, and **every mailbox is a person**: sarah@warpcareers.com, mike@warpcareers.com, each one a different human the client has named. Not recruiting@ or talent@. The whole approach rests on a candidate being written to about their own career by a person who could plausibly have read their profile, and a function address says at a glance that nobody did. The client chooses the names — a recruiter, a founder, whoever will own the replies — and the OS validates only that a local part is a deliverable address. Three is the ceiling because three covers the volume with headroom (V1-OUT-5) and the providers allow five accounts on a domain, so the limit is ours rather than theirs and moving it is a decision rather than a re-provisioning.

  **What this gives up.** A warmed mailbox no longer outlives the person it is named for — which is exactly what function naming existed to buy. When Sarah leaves, sarah@ is dead weight: it cannot be handed to her replacement without signing one person’s mail with another’s name, so the Role retires it and warms a new mailbox. That is four to five days (V1-OUT-27) at reduced capacity, and it is an operational event somebody has to notice and act on, not a rename. The trade is deliberate: person-to-person mail is what earns the reply rate the whole model is built on, and a departure is an occasional event where a generic sender would have been on every single send.

- **V1-OUT-3:** The sender's first name, last name and title belong to the **mailbox**, not to the campaign. Mail from sarah@warpcareers.com goes out as “Sarah Chen” and closes “Sarah Chen / Head of Talent @ Warp”; mail from mike@ goes out as Mike Delgado. Both names are required because the sending provider composes the From name from them and refuses a mailbox without a last name. The title is required because Provena composes that closing itself rather than letting the provider append an account signature: the campaign copy already ends on the sender's name, so a stored sign-off sentence only repeated it, while the title carries the one thing the body cannot. Provena supplies no closing word; how the body ends is a drafting decision. Setting one name per campaign was the old shape and it cannot survive a Role that sends from three mailboxes: the first send from the second mailbox signs one person’s mail with another person’s name, and a candidate who replies to Sarah and is answered by Mike has been shown the machinery. Address, name and title are facts about one human, so they are stored on that human’s mailbox and the wrong combination cannot be written down. The campaign carries the sequence, the copy and its members, and nothing about who is sending.

  Whether a hiring manager’s own mailbox could carry the mail instead — their real address on the client’s real domain, rather than a named person on a lookalike — is an open product question, not planned behaviour. Nothing in V1 connects a personal mailbox.

- **V1-OUT-26:** The OS shows each mailbox’s warm-up status and its “safe to send from” date.
- **V1-OUT-27:** The warm-up period is 4–5 days, not the 2–3 weeks Instantly recommends. Their guidance is written for cold _sales_ outreach, where recipients mark mail as spam — and complaint rate is what deliverability actually turns on. Recruiting mail sent one-to-one in a hiring manager’s name, to people whose own careers it concerns, does not draw that complaint rate; the people who ignore it mostly just ignore it. Trading three weeks of setup for a few days is the difference between a role that starts sourcing in week one and one that starts in week four, and the first-submission target in the North-Star metrics assumes the shorter number. The gate itself does not soften: V1-OUT-4 still hard-blocks launch on an unwarmed mailbox, the slow ramp (V1-OUT-5) still applies in full, and warm-up still runs permanently in the background. This is a shortened warm-up, not a skipped one. Treat 4–5 days as a measured assumption rather than a settled fact — the OS tracks bounce rate and spam-complaint rate per mailbox from the first send, and if either climbs on the pilot client the number goes back up before a second client is onboarded.
- **V1-OUT-4:** Campaigns cannot launch until at least one of the Role’s mailboxes has finished warming up. Hard block.
- **V1-OUT-5:** A mailbox sends at most **15 emails a day**, and **that number is Provena’s, not the provider’s**. Instantly will permit more — its guidance names 30 for a standard mailbox, its done-for-you AirMail product nearer 20 — and we hold ourselves lower anyway. Complaint rate is what deliverability turns on (V1-OUT-27), low per-mailbox volume is the cheapest protection against it, and another mailbox costs less than a burnt domain. Where our number and the provider’s disagree, the lower one governs, and the lower one is always ours.

  A Role’s capacity is therefore 15 × the mailboxes that can send today: **45 a day with all three warm**, 30 with two, 15 the day the first one clears warm-up. A Role does not wait for the full set — launch asks whether any mailbox can send (V1-OUT-4), so a Role starts at 15 and rises as the others come up, and a mailbox added months later warms without interrupting a running campaign. The sizing comes from the batch: a three-step sequence over fifty published candidates is roughly a hundred and fifty sends a week, about thirty a working day, which two warm mailboxes cover and three cover with room for a bad week.

  New mailboxes still ramp — around 10/day on the first sending day, rising to the 15 ceiling over the following week (Instantly’s slow-ramp feature does this automatically — turn it on). The shortened warm-up (V1-OUT-27) makes the ramp more important, not less: it is the second half of the same protection and is not to be compressed alongside the warm-up. Warmup stays on permanently.

  **Nothing enforces the cap today, because nothing sends today.** The number is a stored policy value rather than a constant, so moving it is a settings change rather than a deploy, and the dispatcher that eventually pushes sends to Instantly is what has to read it and stay under it. Until that dispatcher exists the 15 is a stated intent and no more; do not treat a screen that displays it as evidence that anything is being held back.

#### Campaigns

- **V1-OUT-7 (CPL):** Each role has exactly one campaign in V1, built and managed on the role’s Outreach tab (V1-SCR-10). Multiple campaigns per role is a later wave.
- **V1-OUT-8 (amended):** A campaign’s sequence is **2 or 3** email steps. A new sequence starts as three steps at day 0, day 3 and day 7; the CPL can change any day and can drop to two. Day offsets are absolute days from that member’s own enrolment, not gaps between steps: step 1 is always day 0, offsets strictly increase down the sequence, and the last may not exceed 14 days. Steps are ordered _by_ their day offset — there is no separate reorder control, because position and schedule can then never disagree. The last step is the “breakup” — a short, polite final note (“closing the loop before we move forward with other candidates”) that consistently earns replies from people who meant to answer earlier; being last _is_ being the breakup, and it is not separately chosen. **Amended 2026-09-05** when the sequence slice shipped; see `docs/plans/campaign-sequences/requirements.md`.
- **V1-OUT-9 (AI, amended):** The agent drafts the whole sequence — every step’s subject and body — from the Role Brain, the Company Brain and the Role’s stored job description. **It runs once per sequence, not once per candidate**, and no candidate profile reaches it. Approving a Role Brain asks for the first draft; afterwards a CPL can redraft one step or the whole sequence, and a redraft must say what was wrong before it runs. Every draft appends a new sequence version, so nothing the CPL wrote is overwritten in place. The draft records which Role Brain, Company Brain and JD versions it read, shown as provenance on the card. **Amended 2026-09-05** when the sequence slice shipped; see `docs/plans/campaign-sequences/requirements.md`.
- **V1-OUT-10 (amended):** Copy uses explicit fill-in variables, visible in the editor exactly as written, so the CPL always knows what’s templated and what’s fixed. The registry is **closed** — an unregistered variable is refused at save, naming it, because an unknown variable either ships literally to a candidate or silently blanks, and save time is the only moment a person can fix either. V1 registers `{first_name}`, `{sender_first_name}`, `{sender_title}`, `{role_title}` and `{company_name}`. `{hook}` is cut with personalization (V1-OUT-29). `{current_company}` is also cut: it comes from search-level profile data that can be stale, and a wrong current employer in a client-branded email is the client’s embarrassment, not ours. Variables appear in text only, never inside a link’s URL. **Amended 2026-09-05** when the sequence slice shipped; see `docs/plans/campaign-sequences/requirements.md`.
- **V1-OUT-11 (CPL, amended):** Beside the editor, the CPL can preview any step exactly as it will be received: the From line, the subject, the body with variables resolved and links live, and the closing Provena composes for that mailbox. **The picker selects a mailbox, not a candidate** — one body serves every member, and what changes between senders is the From line, the composed closing and `{sender_first_name}`. Reading the same body as each sender is how a CPL confirms it is true from every seat. Steps 2 and 3 preview as the replies they will be, showing the `Re:` subject they inherit. Preview works before any mailbox exists, against a labelled placeholder sender, so copy is reviewable during warm-up. **Amended 2026-09-05** when the sequence slice shipped; see `docs/plans/campaign-sequences/requirements.md`.
- **V1-OUT-12 (CPL, amended):** Every step’s subject, body and day offset is editable, and steps can be added or removed within the 2–3 bound. While the campaign is a draft, editing is unrestricted. Once launched, the sequence cannot be edited until the campaign is **paused**; pause → edit → re-tick client review → resume is the sanctioned path, and requiring the pause means nothing goes out while the copy is half-rewritten. **Amended 2026-09-05** when the sequence slice shipped; see `docs/plans/campaign-sequences/requirements.md`.
- **V1-OUT-28 (CPL):** The sequence editor carries a “Client reviewed” checkbox, and Launch is blocked until it is ticked. No email leaves the campaign until it is ticked, whatever order the CPL does publish and launch in. The flow it records is deliberately human: the CPL walks the client’s hiring manager through the sequence on a call, takes their changes, makes the edits themselves, and ticks the box. There is no client-facing approval screen in V1 — clients have no OS login (V1-PLT-1), and a Slack approval card for copy would be a second client approval surface built before the first one (§3.6) has run once. The box is CPL-attested: the OS stores who ticked it, when, and which sequence version they ticked. Editing any step afterwards clears it — otherwise the reviewed artifact and the sent artifact drift apart, which is the exact failure this gate exists to prevent. **Amended 2026-09-05:** the tick is stored as a pointer at an exact sequence version rather than as a boolean, so nothing has to clear it — a save appends a version, the reviewed pointer stops matching the current one, and the gate shuts by arithmetic. Re-ticking over edited copy shows a diff of what changed against the version the client last saw, and deliberately does not classify a change as trivial or significant: whether it is worth another call is the CPL’s judgement.
- **V1-OUT-29 (AI, cut from V1 2026-09-05):** Per-candidate personalization is **not built**. The paragraph below states the intent it was cut from, and remains the case for restoring it; nothing in V1 implements it. One sequence is written per Role and every member receives the same body, so no drafted email carries a fact about the individual it is sent to. What survives is the grounding discipline: the draft may assert only what the Role Brain, the Company Brain and the job description actually say, an invented detail is a defect rather than a matter of taste, and four of those prohibitions — an invented link, a compensation figure, a named anti-pattern, and any claim to know the recipient — fail the draft outright rather than being flagged. The original requirement read:

  Personalization is a requirement, not a finish. A mail-merged {first_name} on otherwise generic copy reads as a blast and earns the reply rate of one, which puts the ~11% provisional bar out of reach. Every drafted email must carry both: (a) at least one specific, verifiable fact about _this_ candidate taken from their profile — something they built, a tenure, a promotion, a domain they have worked in, and first of all the standout signals already extracted and provenance-linked at review (V1-REV-13) — and (b) at least one Company Brain selling point chosen because it fits that candidate, not because it was first on the list. Both are grounded exactly as the submit note is (V1-TRI-10): the draft may assert only what the profile and the Brains actually say. An invented detail is a defect, not a matter of taste — a candidate who spots a fabricated claim about their own career is gone, and they are the kind of person who replies to say so. Where a profile is too thin to personalize honestly, the agent falls back to role-and-company-level copy and flags the candidate as generically drafted rather than inventing a hook.

#### Publishing & sending

**How contact enrichment works (plain English):** This is the second of V1’s two paid per-person calls and should not be confused with the profile enrichment that runs at review (V1-REV-13) — that one buys evidence about a person, this one buys a way to reach them. Sourcing gives us the professional profile — name, title, career history, LinkedIn URL — but not the thing we need to contact them: a personal email. (Work emails are off-limits: monitored, awkward, and dead the day they leave.) Enrichment is the publish-time step that finds that address. V1 starts with Crust Data’s own person-enrichment API as the only enrichment source — we’re already paying them for sourcing, and one vendor is simpler than two. Whatever finds an address, a verification pass (is this mailbox real and accepting mail?) always follows, because sending to dead addresses causes bounces, and bounces poison a freshly warmed domain. Only verified emails enter a sequence; “found but unverified” counts as not deliverable. The CPL never touches any of this — it’s plumbing the OS calls over API when Publish is clicked.

Clay is the contingency, not the default. Crust Data’s email coverage skews toward business emails, so its personal-email hit rate is the open risk. We measure it from day one: if fewer than ~70% of published candidates get a verified personal email from Crust Data over the first ~100 published, add Clay as the fallback layer — Clay is a waterfall over a dozen-plus contact-data providers (it tries provider #1, then #2 on a miss, paying only on hits), which is why its personal-email find-rate beats any single source. Wired in behind the same Publish button: try Crust first, fall through to Clay on a miss. Nothing about the CPL’s flow changes either way — the Publish button, the enrichment step, and the LinkedIn-only flag behave identically regardless of which vendor answers.

- **V1-OUT-16 (CPL):** “Publish to Outreach” is an explicit action: from the Outreach tab, the CPL selects candidates from the Ready pool (all of them or a hand-picked subset) and confirms. Only then do those candidates belong to the campaign. Approving a candidate in the review queue never emails anyone by itself.
- **V1-OUT-17:** Contact enrichment runs only when a candidate is published — never on the whole sourced batch. It’s the per-candidate cost of the pipeline: enriching all 300 sourced profiles would pay for the half the CPL rejects, while enriching only the ~30–50 published per batch makes the same budget go 5–10x further. V1 enriches through Crust Data’s person-enrichment API; the OS tracks the verified-personal-email hit rate, and Clay is added as the fallback waterfall only if Crust Data’s hit rate proves poor (below ~70% over the first ~100 published candidates). Results (verified email, or nothing) are stored on the Candidate record.
- **V1-OUT-18:** A published candidate with no verified email after contact enrichment — whether nothing was found, or something was found but failed verification — is flagged “LinkedIn-only” and never enters the email sequence.
- **V1-OUT-19 (CPL):** LinkedIn-only candidates export as a HeyReach-formatted CSV in one click. The CPL runs the LinkedIn campaign in HeyReach by hand; replies flow back automatically via the read-only sync (V1-TRI-16), so nothing is logged by hand.
- **V1-OUT-20:** Published candidates with a deliverable email enter the sequence, and all sends execute through the Instantly API — our OS pushes the campaign, the leads, and the sequence’s copy to Instantly — one body per step, the same for every member (V1-OUT-29) — and Instantly schedules the actual sends within the daily cap.
- **V1-OUT-21:** Any reply from a candidate stops their remaining sequence steps immediately (Instantly does this natively), and the reply flows into Triage (V1-TRI-1). A candidate who finishes all steps with no reply is marked “sequence completed — no response” and counts against the role’s runway math.

#### Suppression (non-negotiable correctness)

- **V1-OUT-25 (CPL):** The CPL can manually add a person (name plus email and/or LinkedIn URL) to a Company’s suppression list. This is how a client’s “please don’t contact these people” is handled in V1 — no CSV machinery needed.
- **V1-OUT-22 (amended 2026-09-15):** A “not interested” reply suppresses that person across the entire Company — through the Triage button, never through the AI label. The label sorts the reply into the Not interested tab and does nothing else; suppression is written only when the CPL presses Not interested (V1-TRI-23). There is no unsubscribe signal (Sending’s amendment, `docs/plans/sending/requirements.md`). See `docs/plans/triage/requirements.md`.
- **V1-OUT-23:** A bounce marks the email invalid and pauses the candidate.
- **V1-OUT-24:** Suppression takes one click for the CPL and is honored everywhere, instantly. (The US outreach-compliance question is tracked in the full PRD’s Open Questions. V1 must at minimum do suppression perfectly.)

### 3.5 Triage

**What happens:** replies from both channels land in one inbox, pre-sorted by AI. Email arrives via Instantly webhooks; LinkedIn arrives via a read-only sync from HeyReach’s API — campaigns still run in HeyReach by hand (V1-OUT-19), but replies come into Triage so the CPL works one inbox, not three tabs; the CPL turns “Interested” replies into polished submissions in seconds.

- **V1-TRI-1:** Every email reply flows into the OS Triage inbox via Instantly webhooks.
- **V1-TRI-2 (AI):** An AI labels each reply: Interested / Not Interested / Other. There is no Auto-reply category in V1, and the reason is worth recording so it doesn’t get added back: we send to personal addresses, never work ones (see the enrichment note in §3.4), and personal inboxes don’t send out-of-office autoresponders — an OOO is a corporate-email convention. The category would sit empty by construction. A machine reply that does arrive is labeled Other and worked from the manual-handling list (V1-TRI-14), which is also where V1 already sends every other odd case.
- **V1-TRI-3:** The inbox is grouped by Company, then Role (Jooba’s layout — it works).
- **V1-TRI-4 (CPL):** The CPL can correct a misclassified reply with a visible re-label control on the thread — a dropdown or button set with the three categories. One click moves the reply to the right tab, and the corrected label is stored (these corrections are the record of where the classifier errs — V2 uses them to improve it). Unmatched (V1-TRI-24) is not one of the options: it is a matching state, not a judgment about what the reply says.
- **V1-TRI-5:** Opening a reply shows the full thread history with that candidate.
- **V1-TRI-6 (CPL):** A row of buttons on every open reply: Submit, Decline, Reply, Not Interested. All clickable — no keyboard shortcuts in V1. The same row appears on every tab, because labels are guesses and buttons are decisions. Decline and Not Interested are not two names for one action and must not be built as one: **Decline** is _we_ said no — a good reply, but the CPL judges this person wrong for this role — and it closes the thread quietly **without** suppressing, so they stay contactable for another role at that company. **Not Interested** is _they_ said no, and it closes the thread **and** suppresses them company-wide (V1-OUT-22). Suppression is the whole difference between the two, and it is the consequential direction to get wrong — so the buttons are visually distinct and never rendered as an adjacent identical pair.
- **V1-TRI-22 (CPL):** Decline requires a reason. The picker is the review queue’s (V1-REV-6): quick-pick chips from the Role Brain’s anti-patterns plus the standard set, free text on top, two clicks at most. It writes a Feedback Event whose source is CPL judgment — the same kind of signal a review-queue rejection carries, arriving later and worth more, because it is a judgment made after reading what the person actually wrote rather than their profile alone.
- **V1-TRI-23 (CPL):** Not Interested requires a reason too, but a different kind: it records what _the candidate_ said, not what the CPL concluded. Its chips are the reasons people actually give — comp too low, happy where I am, not looking, wrong location, wrong seniority, bad timing — plus free text. It writes a Feedback Event tagged candidate-sourced. Keeping the two apart is the point (see the Feedback Event in §2): “too senior for this role” is a targeting error we should correct, while “the comp is below my band” is the market telling the client something, and only one of those should ever move the Strategy. Both reasons are visible on the candidate record and in the thread, so the next person to open it sees why it closed instead of finding a dead end. (Team decision, Aug 2026: Hayk Ghonaghchyan asked that a rejection in Triage always carry its specific reason rather than closing silently.)
- **V1-TRI-7 (CPL):** Reply opens a compose box that sends from the Role’s sending mailbox.
- **V1-TRI-8 (AI):** The agent suggests a draft response for common reply types — the same drafting agent serves both email and LinkedIn replies (V1-TRI-20), so building it once covers both channels.
- **V1-TRI-9 (AI):** For an Interested reply, the OS auto-drafts a submit note: 2–3 client-facing sentences about the candidate.
- **V1-TRI-10 (AI):** The submit note is built only from the candidate’s profile and their actual reply, and it displays a “grounded in: profile, reply” source line. No invented claims.
- **V1-TRI-11 (CPL):** The CPL edits the note and hits Submit; that creates a Submission and posts the card to the client’s Slack.
- **V1-TRI-13 (CPL, amended 2026-09-15):** A “use my other email” reply is tagged as an alternate-address edge case with the address recorded as evidence, and the CPL replies by hand. The one-click “update the address and resume the sequence” is deferred until Sending defines a successor enrollment for a new address; no local “resumed” state is faked. See `docs/plans/triage/requirements.md`.
- **V1-TRI-14:** Any other odd case falls to a manual-handling list.
- **V1-TRI-15:** Every edge case is logged with a type tag. This log decides what V3 automates.

#### LinkedIn replies in Triage (read-only sync)

- **V1-TRI-16:** The OS polls HeyReach’s API for new LinkedIn replies and pulls them into Triage. Read-only: campaign creation and management stay in HeyReach’s own dashboard (V1-OUT-19).
- **V1-TRI-17:** Each synced reply is matched to its Candidate record by LinkedIn URL (the same URL we exported to HeyReach). A reply that can’t be matched lands in the Unmatched bucket for the CPL to link manually (V1-TRI-24).
- **V1-TRI-18 (AI):** LinkedIn replies get the same AI labels as email (Interested / Not Interested / Other), appear in the same grouped inbox, and carry a visible channel tag (LinkedIn vs. Email) on the thread.
- **V1-TRI-19:** The full Submit flow works from a LinkedIn reply exactly as from email: grounded submit note, CPL edit, card to the client’s Slack.
- **V1-TRI-20 (AI):** The agent drafts a suggested LinkedIn reply for the CPL, same as the email suggestions (V1-TRI-8).
- **V1-TRI-21 (Should):** Sending the reply through HeyReach’s API from inside Triage — build only if the week-1 API spike confirms their reply-send endpoint works reliably on our plan. Fallback either way: a one-click “copy reply” button, and the CPL pastes it into HeyReach. Drafting is required; in-OS sending is the optional half.
- **V1-TRI-24:** Unmatched is a visible tab in Triage alongside Interested / Not Interested / Other, with its own unread count. It is a different kind of thing from the other three — those say what a reply means, this one says we do not yet know who sent it — but it shares the tab row because the alternative is a side list nobody opens, and an unmatched reply is a real candidate answering real outreach. Linking a reply to its Candidate moves it into the normal flow with its AI label applied. **Amended 2026-09-15:** email replies land here too. Instantly attaches a reply by the replying address, so a candidate answering from another address arrives tied to no lead (`docs/plans/sending/requirements.md` V1-OUT-96); such a reply is shown under the Role that owns the receiving mailbox and the CPL links it to one of that Role’s published candidates or dismisses it. LinkedIn replies (V1-TRI-17) join this tab when that project lands. See `docs/plans/triage/requirements.md`.

### 3.6 Client Approval in Slack — the feedback wedge

**What happens:** the client sees a candidate card in Slack and decides with one tap. A Pass always teaches us why. Everything here happens in the Slack Connect shared channel between our workspace and the client’s, posted by the Provena agent — our bot, which the client never has to install (per [ADR 0004](./adr/0004-slack-connect-topology.md), one Provena-workspace app whose bot is invited to each Connect channel). This module is the whole thesis — do not cut corners here.

- **V1-CLI-1 (Client):** A Submission appears in the client’s channel as a card: name, headline, the 2–3 sentence note, a LinkedIn link. The card stays short on purpose — it is a decision surface, and the evidence behind it sits one tap away in the thread (V1-CLI-13).
- **V1-CLI-2 (Client):** The card has two buttons: Approve intro and Pass.
- **V1-CLI-3 (Client):** Discussion about a candidate happens in the card’s thread, so context stays attached.
- **V1-CLI-12:** Every reply in a candidate card’s thread syncs to that candidate’s Submission record and is visible in the OS on the candidate (in the drawer’s message history, V1-SCR-9) — a transcript, so the CPL never digs through Slack for context. Thread content does NOT feed the learning loop or change sourcing in V1; only the structured Approve/Pass feedback does. (Team decision, Aug 2026: threads as learnable signal is a V2 question, gated by CPL confirmation if it happens at all.)
- **V1-CLI-13:** The full message history with that candidate — every email and LinkedIn message in both directions, in order, with timestamps and a channel tag — is posted as the first threaded reply under the submission card. A hiring manager deciding on someone should be able to read what that person actually wrote, in their own words, without asking the CPL for it: “interested, currently at a Series B, wants to hear about the comp band” is our summary, while the two sentences the candidate typed are evidence, and evidence is what a one-tap Approve/Pass decision is short of. Posting it into the thread rather than onto the card keeps the channel scannable and keeps the transcript attached to the decision, mirroring how V1-CLI-12 already syncs that thread back to the Submission record. The transcript carries message content only — the candidate’s email address and phone number are withheld until the client approves the intro (V1-SCH-2), which is the point at which we hand the relationship over.
- **V1-CLI-4 (Client):** Pass opens a short feedback form (Slack modal): quick-pick reasons drawn from the Role Brain’s anti-patterns, plus free text.
- **V1-CLI-5:** Pass feedback is required. The modal cannot be submitted empty. (This is the wedge — never make it skippable.)
- **V1-CLI-6:** Every Pass writes a Feedback Event and appends to the Role Brain’s learning corpus.
- **V1-CLI-7 (Client):** Approve optionally accepts a note.
- **V1-CLI-8:** Client decisions sync to the OS in real time.
- **V1-CLI-9:** Pending submissions display their age in the OS (e.g. “2 pending · 2d”).
- **V1-CLI-10 (AI):** When a decision is pending more than 3 business days, the OS nudges the CPL with a suggested chase message for Slack.
- **V1-CLI-11 (CPL):** Per-role toggle: client review on/off. Off means interested candidates are introduced without a client decision step. Default: on.

### 3.7 Post-Approval Handoff (manual in V1)

**What happens:** after an Approve, the CPL connects candidate and client. V1 keeps this manual on purpose — Jooba automates it by scraping Slack and it visibly breaks; we’d rather be honestly manual until V2 does it properly with calendar detection.

- **V1-SCH-1:** On Approve, the OS notifies the CPL.
- **V1-SCH-2:** The OS drafts an intro email on the candidate’s existing thread, from the Role’s sending mailbox, containing the role’s scheduling link.
- **V1-SCH-3 (CPL):** The CPL reviews and sends the intro. Nothing sends automatically.
- **V1-SCH-4 (CPL):** The CPL advances the candidate’s stage by hand: Introduced → Scheduled → Interviewing → Offer.
- **V1-SCH-5:** A simple per-role kanban shows the post-approval pipeline.

### 3.8 Roles Dashboard (minimal)

**What happens:** this is the CPL’s home screen — the “what’s the state of my world” view they land on after login. The design philosophy: an operating tool, not a reporting tool. Every element on it exists because it changes what the CPL does in the next hour; anything that merely informs (charts, funnels, trends) waits for V2, where the analytics page is built as a view over the event log that’s been recording since day one (V1-PLT-2).

- **V1-DSH-1 (CPL):** One table listing all roles, one row per role. Clicking a row opens the role. The columns, and the question each answers:
  - Role and Company — which role is this.
  - Health — is it delivering on the promise (detailed in V1-DSH-2).
  - Contacted / In-sequence — is the outreach machine actually running (raw volume counts).
  - Assignee — whose problem is it. Trivial with two CPLs, but it makes the table multi-CPL-ready with zero rework later.
- **V1-DSH-2:** The Health cell shows three numbers, each tied to a specific CPL action:
  - Approved-this-week vs. the role’s target (e.g. “2 / 3”) — behind means push more candidates through review or outreach.
  - Total submitted — climbing while approvals stall means sourcing is fine but the funnel is clogged at the client.
  - Pending submissions with their age (e.g. “2 pending · 2d”) — aging past a couple of days means chase the client (pairs with the nudge in V1-CLI-10).

  Health is the SLA the contract sells, rendered as a glance — it is the point of the whole dashboard; the other columns are context.

- **V1-DSH-3:** Three tabs separate the role lifecycle:
  - Active — the daily working book and the default view; paused roles remain here with a visible Paused status so operational records never disappear.
  - Draft — roles being set up: created but Brain unapproved, mailbox still warming.
  - Archived — filled or cancelled; history.

  Why the split: dead roles otherwise pollute the working view — within months, most roles that exist are roles you’re done with (Jooba’s own OS showed 16 active against 92 archived), and the default view should never show them.

- **V1-DSH-4:** No charts, no graphs, no analytics page in V1 — the dashboard is one table.

  This is a stop sign, not an oversight: dashboards are the classic place to burn build-weeks visualizing data that doesn’t exist yet (V1 has one pilot client).

  Nothing is lost by waiting — every state change is already timestamped into the event log (V1-PLT-2), so V2’s analytics page (V2-MET-3) renders history that’s been accumulating since the first day.

### 3.9 The V1 Screens — what the web app actually looks like

Provena OS V1 is thirteen product screens. Each one is described by what’s on it and what the CPL does there. The checked [wireframe handoff](./design_handoff_provena_os/README.md) is authoritative for layout, placement, and screen states; this PRD remains authoritative for behavior, gates, and data. Anything a screen displays, the backend must store and serve, so this list also acts as the data checklist.

#### V1-SCR-1 — Login

The Provena logo and one button: “Sign in with Google.” Nothing else on the page.

A non-allowlisted Google account lands on a plain “You’re not authorized” message with a sign-out link.

#### V1-SCR-2 — App shell (every screen below lives inside it)

Persistent left sidebar with four items: Roles, Triage, Companies, Settings.

The signed-in user’s avatar with a sign-out menu.

The page content fills the rest.

#### V1-SCR-3 — Roles home (the default screen after login)

The roles table from V1-DSH: columns Role · Company · Health · Contacted / In-sequence · Assignee.

Tabs above the table: Active / Draft / Archived.

A “+ New Role” button, top-right.

Clicking a row opens that role.

#### V1-SCR-4 — Create Role modal

The modal opens over `/roles`. Fields, per V1-INT-7–16: company picker (with inline create), role title, hiring manager name + email, JD (URL or pasted text), scheduling link, Slack channel, weekly target (pre-filled with 3), optional do-not-contact CSV upload.

Inline validation runs when a field loses focus and again on submit.

Saving creates the role as Draft and opens it.

#### V1-SCR-5 — Role header (shared across all role tabs)

Breadcrumb: Company > Role.

Status pill: Draft / Active / Paused / Archived.

The publish-gate checklist: JD ✓ / Slack channel ✓ / warmed mailbox ✓ — each unmet item in warning color with a link to fix it.

Tabs: Overview · Sourcing · Candidates · Outreach.

#### V1-SCR-6 — Role: Overview tab

Left: the role’s properties — every Create Role field, editable in place.

Left: the Role Brain panel — one section per Brain field (must-haves, nice-to-haves, anti-patterns, target backgrounds, comp band, location, seniority, sell-points).

Each extracted Brain item has a small link icon revealing the transcript line it came from.

A transcript upload/paste area — one control takes the intake call and every later weekly-sync transcript (V1-INT-28); each is listed with its date and which kind it was, so the Brain’s sources stay legible.

When a transcript is added after the first one, the agent’s proposed Brain changes render as a reviewable diff inside the Brain panel — added, changed, and removed items marked per field, each accepted or rejected on its own. Nothing applies until the CPL accepts it. Accepted changes bump the Brain version, and the approval badge tracks which version was approved (V1-INT-22), so a Brain edited after approval reads as unapproved again until the CPL re-approves it.

An “Approve Brain” button that flips to an “Approved ✓ (v2)” badge once approved.

Right: the health numbers — approved this week vs. target, submitted, pending with age.

Right: the post-approval kanban — four columns (Introduced / Scheduled / Interviewing / Offer), stage moves by drag or dropdown.

#### V1-SCR-7 — Role: Sourcing tab (amended 2026-09-20; see `docs/plans/sourcing-chat.md`)

Above everything below sits a strip of the Role's chats, one browser-like tab each (amended 2026-10-08; see `docs/plans/sourcing-chat-threads.md`). A chat has its own conversation, strategy versions, approval and runs; the chat panel, Checklist or Filters card, Run, Find N more, activation readiness and results table beneath the strip are all about the selected chat, and the URL's `?thread=` carries which. New chat opens a blank chat (the Role Brain and Company Brain still apply) that reads “New chat” until the first message names it; a tab can be renamed in place, and closing a tab archives the chat (refused while it has an agent turn or a search in flight) to an Archived chats menu where it opens read-only with Restore. A Role keeps at most ten open chats. A Role still runs one search at a time: while a search runs in one chat, Run and Find N more in the others are disabled with a reason that names and links to that chat, and chatting continues. Candidacies, the Ready pool and every review decision stay Role-wide, so approving from any chat lands in the same pool. A person a chat's run finds who already has a Candidacy on the Role is shown as “Also in “<chat>” · Pending, Approved or Rejected” (or “Also in Run N” for an earlier run of the same chat), linking to that run, with no review action: the decision stays the Candidacy's. The unfinished-review list labels each run with its chat.

Top of the selected chat: the chat panel — a message box, the CPL’s and agent’s turns, the agent’s stated assumptions, a thinking indicator naming what the agent is doing (looking something up, checking the data’s vocabulary, finding companies, checking who matches), a labelled list of any web sources it consulted, and, when the agent needs an answer, a bundle of up to three closed-option questions (one radio group each, the default preselected) and, once it has tested a checklist, a one-line estimate of pool size, sample pass rate and cost.

Below the chat, a checklist version shows the Checklist card — Search pool (chips, with “assumed”, “you chose” and “safe narrowing” badges), Requirements (each with its rule, tolerance and origin, an inline tolerance stepper for a numeric rule, and an “AI-judged” label where the whole rule is plain English), Preferences (each with a weight selector) and, where present, Definitions (each rendered in plain English with a structured inline edit form). A legacy version shows the Filters | Ranking tabs instead, with a filter chip’s own remove control and a ranking criterion’s weight and parameters. Approve strategy / Undo approval sits beside them; approving one exact version, separately from writing it, is what gates Run.

A Run control: for a legacy version, a batch-size selector (100 to 500, default 300); for a checklist version, a “Matches to find” selector (25/50/100/200, default 50) beside a sibling “Find N more” control shown once a run has completed. Both are enabled only once a version is approved and no search is already active on the Role, and Run asks for confirmation before submitting a projection that would exceed the fixed credit cap.

Below: the run status — queued, running with scan progress, a completed count and why it stopped, credits spent, or a named failure — and, once complete, the results table. A checklist run’s table has Matches and Near-misses tabs with run-wide counts, Score and Why columns (one chip per requirement with its met/near/not met/unverified status as text, and a judged requirement’s verdict and the judge’s sentence), current company and title, and a LinkedIn link; a person awaiting AI judgement reads “Scoring…” and counts only provisionally. A legacy run’s table has Tier, score, reason, Match/Growth trajectory/Tenure, current company and title, and a LinkedIn link, and shows a brief “Scoring candidates…” note while judging is in progress.

There is no Expand prompt or import control on this tab in the shipped design (V1-SRC-13/14/15/16/17/26 remain deferred, tracked as a follow-up in the Strategy + Sourcing v2 Linear project). A completed persisted run's rows carry Approve and Reject in the results table and the card view. Approve atomically records the decision and moves the exact surfaced Candidacy into Ready. Reject requires a reason and atomically records feedback and the rejected decision for that Role. There is no Skip; a Decision filter shows the undecided rows, and unfinished runs remain discoverable on Sourcing. Publish (V1-OUT-14 onward) remains a separate explicit step.

#### V1-SCR-8 — Review (on the Sourcing results section; table and card view)

The current slice reviews the completed run's saved profiles and pinned scoring evidence on the results section: the table, or the card view behind a Table / Cards toggle (`?resultsView=cards`, URL only). Approve and Reject are live on every reviewable row and card and show the stored decision — the word, the reason, who decided and when — once persistence is confirmed; no row advances or disappears before that. Reject opens a dialog: a standard or current approved Role Brain reason saves on the second click; custom text uses Save. A Decision filter (All / Undecided / Approved / Rejected) narrows the run, and the Unfinished candidate reviews list on Sourcing opens a run on Undecided. Skip and the review passes were removed on 2026-10-08. Bulk decisions shown in the target design are not available yet.

Each candidate card: profile photo, name, headline, current company + tenure, tier badge, ranking reason, matched-vs-missed criteria, LinkedIn link (opens a new tab).

Directly under the name: the standout-signal chips (V1-REV-13), each clicking through to the profile field it came from. The row is absent, not empty-stated, when the profile supports nothing.

Below that header, the work-experience timeline — one row per role with the company logo, title, dates, and duration — plus education and the profile’s own summary text (V1-REV-11/12). Missing photos and logos render as initial-based placeholders.

Approve · Reject in the card footer.

Whole-run counts (undecided · approved · rejected) above the cards.

Pressing Reject slides in the reason picker: chips from the Brain’s anti-patterns + the standard set, a free-text field, “Save.”

A toggle switches between the table and the card view; bulk actions on the table remain a target capability (V1-REV-9).

#### V1-SCR-9 — Role: Candidates tab

A filterable table of every candidate on the role; filter by pipeline state (§3.0).

Clicking a row opens a right-side drawer.

Drawer contents: profile summary, tier + reason, contact info (once enriched), the state timeline with timestamps, the full message history (email, LinkedIn, and client-thread comments per V1-CLI-12).

Drawer manual controls: change state, add to suppression, export to HeyReach CSV if LinkedIn-only.

#### V1-SCR-10 — Role: Outreach tab (the campaign builder)

Top: the sending setup card — the Role’s domain, its mailboxes with the person each one is, warmup status and safe-to-send date per mailbox (4–5 days, V1-OUT-27), and the Role’s daily capacity as 15 × the mailboxes that can send (V1-OUT-5). Before setup, one action that orders the domain and its mailboxes together (V1-OUT-1).

Middle: the sequence editor — one card per step showing day offset, subject and body with visible {variables}; steps are added and removed within the 2–3 bound, and ordered _by_ their day offset rather than dragged, so position and schedule can never disagree. Only step 1 carries a subject; the follow-ups inherit it as a `Re:`. Above the editor, the drafting card: **Draft the sequence** or **Write it myself** before anything is written, **Redraft** on a step or the whole sequence afterwards, and six named failure states — configuration missing, out of credit, refusal, timeout, invalid output, retries exhausted — each of which keeps writing by hand open. A redraft asks what was wrong before it runs. A history sheet lists every version the campaign has had, readable and restorable; restoring appends rather than rewinds.

With the editor: the “Client reviewed” checkbox, showing who ticked it, when, and which version they ticked. Nothing clears it — a save appends a version and the pointer stops matching, which closes the gate by arithmetic (V1-OUT-28). Re-ticking over edited copy shows the diff against what the client last saw first. A launched campaign carries one action, Pause to edit, and resumes with the re-tick carried by the resume.

Next to it: the preview pane with a **mailbox** picker rendering the step exactly as it will arrive — From line, subject, variables resolved, links live, and the closing Provena composes for that sender. One body serves every member, so switching sender changes the From line, the closing and `{sender_first_name}` and nothing else (V1-OUT-11).

Bottom: the “Publish candidates” flow — pick from the Ready pool, confirm, watch contact-enrichment results come back (email found vs. LinkedIn-only).

The Launch button, disabled until at least one mailbox is warmed and the sequence is marked client-reviewed. The disabled state names which gate is unmet, and when no mailbox is ready it names the one closest to ready rather than refusing without a reason.

#### V1-SCR-11 — Triage

Two-pane email-client layout.

Left pane: the reply list grouped Company > Role, filter tabs across the top (Interested / Not Interested / Other / Unmatched), a channel tag on each row (Email / LinkedIn), unread counts.

Right pane: the selected thread in full.

The button row: Submit · Decline · Reply · Not Interested, plus the re-label control (V1-TRI-4). Decline and Not Interested each slide in their own required reason picker before the thread closes (V1-TRI-22/23).

Pressing Submit opens the submit-note composer: the grounded draft pre-filled, the “grounded in: profile, reply” source line, an edit box, “Send to client Slack.”

Pressing Reply opens a compose box sending from the Role’s sending mailbox (email) or the drafted-reply flow for LinkedIn (V1-TRI-20/21).

#### V1-SCR-12 — Company page

Header with the company name and status.

The Company Brain in editable sections: what they do, stage/funding, competitors, talent pool, sell-points. Machine-sourced fields show when they were last refreshed (V1-INT-27); CPL-edited fields are marked as such and survive the monthly refresh.

The company’s roles as a mini-table.

The sending infrastructure register: every domain at this Company, the Role that owns each one, and its mailboxes with their warmup states. Read-only — sending is set up from the Role that will use it (V1-SCR-10), because there is no Company-level sending to order.

The suppression list: viewable, searchable, with the manual-add form (V1-OUT-25).

#### V1-SCR-13 — Settings

The member allowlist (V1-PLT-7): add or remove a member by Google email.

The Instantly connection status.

The HeyReach connection status (for the read-only inbox sync, V1-TRI-16).

The Slack connection status: the Provena agent’s health and the list of Connect channels it’s in, with invite instructions for new clients.

Nothing else.

### 3.10 Platform notes for V1

- **V1-PLT-1:** No client logins, no roles/permissions model beyond the member allowlist below, no billing.
- **V1-PLT-4:** Authentication is Supabase Auth with Google sign-in, and that is the only sign-in method — no email/password, no self-serve sign-up.
- **V1-PLT-5:** Access is allowlist-only: a Google account that isn’t on the Provena member list sees a “not authorized” screen and nothing else.
- **V1-PLT-6:** Every page and every backend route requires a signed-in, allowlisted user. The only public page is login.
- **V1-PLT-7 (CPL):** The member allowlist is editable in Settings — add or remove a member by their Google email.
- **V1-PLT-2:** Every candidate state change is timestamped and written to an event log. (V2’s analytics is a view over this log, not a new system.)

A5 implementation evidence is tracked in the
[acceptance matrix](plans/a5-crustdata-sourcing/acceptance-evidence.md).
The provider-free integrated journey creates a Role through the UI, executes a
300-profile Search and scoring workflow on PostgreSQL with injected external
providers, reloads the results/review surface, and exercises imports, recent-contact
override, expansion and exact feedback before a second Run. This test boundary
does not establish real account grants, URL-lookup cardinality, ranking quality or
hosted activation; those remain the A5-15 release gates. A6 candidate decisions and
Engineer B publication/outreach remain their separately owned workflows.
