---
name: testing-in-the-browser
description: "Signs a synthetic Member into the locally running web app and exercises a feature through the Playwright browser tools: navigating, clicking, filling forms and trying prompts at phone and desktop widths, capturing screenshots and video. Use when proving a user-visible change works in the real UI, checking a feature by hand, or capturing evidence of it."
---

# Testing in the browser

This drives the real web app on the local stack as a synthetic Member called Agent Tester. It never needs Google. It complements browser specs and never replaces them: a behaviour worth keeping gets a spec through `writing-browser-tests`.

## Never do these

- Point the browser at staging, production or any hosted URL, or sign in with a real Google account. The browser tools only reach `http://127.0.0.1` (`apps/web/playwright-mcp.config.json`).
- Type real names, emails, company data or message bodies into the app or a prompt. Use synthetic values (`AGENTS.md`, "Security and authority").
- Print or upload `.provena-agent/storage-state.json`. It holds the session's tokens.
- Leave a session or a dev server you started running when you finish.

## 1. Prepare the stack

1. Run `pnpm local:health`. If it fails, run `pnpm local:setup`. Both need Docker. In a cloud session whose start hook reported no Docker, stop and report that browser testing is unavailable.
2. Chromium comes with cloud sessions. On a new machine run `pnpm test:e2e:install` once.
3. Start the web app in the background with `pnpm --filter @provena/web dev`, which serves `http://127.0.0.1:3000`. Do not use `pnpm dev` or `pnpm dev:web`: they run `pnpm local:members:sync`, which activates the developer's own Members.
4. A feature with background jobs also needs `pnpm dev:workflows` and `pnpm dev:inngest`, each in the background.
5. Wait until `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login` prints 200.
6. The browser tools come from the `playwright` server that `.mcp.json` registers for Claude Code and `.codex/config.toml` registers for Codex.

## 2. Sign in

1. Run `pnpm agent:session`. It creates the Member, writes `.provena-agent/storage-state.json` and refuses to start while another session is active.
2. Call `browser_set_storage_state` with `.provena-agent/storage-state.json`.
3. Call `browser_navigate` to `http://127.0.0.1:3000/roles`. Always use `127.0.0.1`, never `localhost`: the session cookies are set for `127.0.0.1`.
4. If the page shows the login screen, the session did not load. Repeat step 2. If it still fails, run `pnpm agent:session:end`, then `pnpm agent:session`.

## 3. Test the feature

1. List what to prove from the ticket's acceptance criteria or the change description, one line per criterion.
2. Call `browser_start_video` before the main flow with a filename such as `.provena-agent/evidence/<ticket>-flow.webm`. Start every evidence filename with `.provena-agent/evidence/`: a bare name lands in the repository root.
3. Work through each criterion like a user would:
   - Read the page with `browser_snapshot` and act on the element references it returns: `browser_click`, `browser_type`, `browser_fill_form`, `browser_select_option`, `browser_press_key`.
   - Wait for results with `browser_wait_for`, and confirm them with `browser_verify_text_visible` or `browser_verify_element_visible`.
   - Check the happy path first, then the empty, loading, error and not-allowed states the change touches.
   - Complete the main action with the keyboard alone at least once.
4. Check both widths. `browser_resize` to 390 by 844 for phone and 1280 by 800 for desktop.
5. After each verified state, call `browser_take_screenshot` with a filename `.provena-agent/evidence/<ticket>-<state>-<width>.png`.
6. Read `browser_console_messages` at the end. An error there is a finding.
7. Call `browser_stop_video`.

### Prompts and AI features

- AI features call providers with keys from `.env.local` locally, or from the environment's variables in a cloud session. A key already in the process environment wins over the blank value `pnpm local:setup` writes, so cloud sessions reach the real model and Crustdata.
- Those calls spend real money. Make only the few the change needs, then report the runs from `app.ai_runs` and the Crustdata credits used (`AGENTS.md`).
- A capability needs an active local prompt. Check with `pnpm local:ai:prompts -- preview` before testing it.
- Sourcing stays locked until the role's Role Brain is approved. Extract one from a short synthetic intake transcript and approve it first. Company Brain fails for a made-up company with no domain. That is expected.
- With a key missing, a feature shows its unavailable state. Then test the flow around the model and list real model output under "Not run".
- Write prompts with synthetic roles and companies only.

## 4. Finish

1. Call `browser_close`.
2. Run `pnpm agent:session:end`. It removes the Member and the storage state and keeps `.provena-agent/evidence/`.
3. Stop the dev servers you started.
4. Data you created in the app stays in the local database. Run `pnpm local:setup` before `pnpm db:test` or `pnpm test:e2e` (`AGENTS.md`, "Validation contract").

## Report

For each criterion, give pass or fail and the screenshot that shows it. A failure is a bug to fix before hand-off, not evidence. List what you could not check and why.

## Hand-offs

- Upload the screenshots and video for review: `attaching-visual-evidence`.
- Keep a behaviour under regression: `writing-browser-tests`.
- Choose the remaining checks: `validating-a-change`.
