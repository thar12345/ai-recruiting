# SLK-07 private UI evidence — 2026-09-23

Screenshots contain only seeded synthetic candidates and fixture mailboxes.
Chrome used local web 3100, private Auth 55921 and private app PostgreSQL 55832.
Workflows were stopped; the web process had synthetic Slack credentials. No card,
invitation or email was sent. This is UI/action evidence, not HG-1 or HG-2.

The initial pending screen exposed a stale “awaiting client delivery” footer.
The corrected desktop screen retains the submitter/date without that suffix.
The first Withdraw committed but showed an error because the adapter rejected a
native PostgreSQL bigint lock version. After the adapter fix, the real protected
Withdraw action closed its dialog, showed Withdrawn and restored Submit without
reload. Retry queued the same failed Submission; the UI showed “Posting to
Slack…”. Members showed Replied with the
Withdrawn line and a link back to Triage. Native bigint and stale-footer regression
tests accompany the fixes.

Desktop 1440, tablet 768 and mobile 390 widths showed no horizontal overflow.
The mobile confirmation is shown before the adapter fix; its visual layout did
not change. Final screen code is represented by visual worktree `1880193e`
(the reviewed delivery implementation plus native-bigint and footer fixes).
Automated browser accessibility and complete provider-free worker continuity
remain CI evidence; no manual accessibility or sandbox gate pass is claimed.
