# Phase 3 acceptance — approved introduction

**Status:** In progress, 2026-09-23. This record distinguishes checked code,
provider-free acceptance, sandbox observation, and the owner's staging step.

SLK-15's guarded send hook is [PR #578](https://github.com/provena-eng/provena-os/pull/578).
Its private isolated 227-migration replay passed Slack pgTAP 361/361,
foundation 91/91 and scoring 85/85. It claims an exact approved, unsent intro
on a handled thread, rechecks Role and task before delivery, and moves to
Introduced only on confirmed send. SLK-16's editable intro composer is
[PR #579](https://github.com/provena-eng/provena-os/pull/579). Its full local
`pnpm check` passed with 2,928 web and 737 workflow tests and both builds;
thread-pane states passed 88/88. Both PRs require exact-head CI after their
predecessors merge.

The SLK-17 provider-free browser/worker journey must prove the full path in
GitHub CI's disposable database with injected Slack and reply-send effects:

1. Approve a synthetic Submission, see the intro task and auto-opened template,
   edit and queue the intro, then confirm one fake send. The task disappears,
   the candidate becomes Introduced, and Outreach Members remains Approved.
2. Reopen through a synthetic candidate reply; keep the intro-sent banner and
   use ordinary Reply without a second intro.
3. With no Role scheduling link, show the guidance and empty composer; after
   adding the link, show the prefilled template.
4. Archive a Role with a pending card through the isolated database command;
   the card becomes withdrawn and receives the SL4 update. Separately, the
   SLK-15 database tests prove an archived Role refuses an approved-intro
   claim.

**Evidence pending:** exact SLK-17 commit, local full check, private rig run,
exact-head Verify and Database foundation URLs, screenshots, and HG-4 local
checklist outcome. Update this section with observed results rather than
marking a planned case passed.

HG-4's local checklist uses only injected fake reply delivery and synthetic
people. Its separate staging step — one real intro to the owner's own address
through the existing reply-send drill — belongs to the owner alone and is not
authorized by this record. No hosted Slack gate is enabled, no real client
workspace is connected, and no real candidate is put on a card.
