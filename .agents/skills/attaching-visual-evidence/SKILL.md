---
name: attaching-visual-evidence
description: "Uploads the screenshots and video from a browser test session to the change's Linear ticket and points the pull request's Visual evidence section at them. Use when a user-visible change is ready for review and its PR needs visual evidence, or when asked to attach screenshots or a recording to a ticket or PR."
---

# Attaching visual evidence

Evidence comes from `testing-in-the-browser`, which saves it under `.provena-agent/evidence/`. It goes to the Linear ticket, because GitHub has no API for attaching files to a pull request. The pull request links to it.

## Never do these

- Upload a file from outside `.provena-agent/evidence/`, or `.provena-agent/storage-state.json`.
- Upload an image that shows real personal data, a token, an environment value or a hosted URL. Screenshots use synthetic data only (`.agents/skills/finishing-a-change/references/pr-body.md`, "Visual evidence").
- Attach evidence to any ticket but the one the change refs.
- Commit evidence to the repository.

## 1. Choose the files

1. List the `.png` and `.webm` files in `.provena-agent/evidence/`.
2. Keep one screenshot per acceptance criterion state at each width tested, and the flow video when there is one. Drop duplicates and failed attempts.
3. Open each kept image with the Read tool and check it against "Never do these". Drop any that fails.

## 2. Find the ticket

1. Take the `PRO-nnn` id from the `Refs:` footer of the branch's commits (`git log origin/main..HEAD`), the branch name, or the PR's Tracking section.
2. Call `get_issue` (a tool whose name starts with `mcp__Linear__`) with that id and keep its URL.
3. With no ticket or no Linear tool, stop. Say the evidence is in `.provena-agent/evidence/` and was not uploaded.

## 3. Upload one file at a time

The signed upload URL expires within a minute, so finish each file before preparing the next.

1. Read the size with `wc -c < <file>`. The content type is `image/png` for `.png` and `video/webm` for `.webm`.
2. Call `prepare_attachment_upload` with the ticket id, the filename, the content type, the size and a title naming the state and width, such as "Empty state, phone".
3. Upload at once with `curl -sS --fail -X PUT --data-binary @<file>`, passing every header in `uploadRequest.headers` exactly as returned, then the `uploadRequest.url`.
4. Call `create_attachment_from_upload` with the ticket id, the `assetUrl` and the same title.
5. If the upload fails or the URL expired, prepare the file again. Do not retry the old URL.

## 4. Point the pull request at it

Fill the PR's "Visual evidence" section, in the draft or by editing the open PR's body:

```markdown
## Visual evidence

Uploaded to [PRO-nnn](<ticket url>):

- Empty state, phone (390x844) and desktop (1280x800)
- Filled state, desktop
- Flow recording: create, edit, delete
```

Name the widths inspected. Never paste an asset URL or a file into the PR body.

## 5. Clean up

Delete each uploaded file from `.provena-agent/evidence/`. Report the ticket, the titles uploaded and any file you dropped and why.
