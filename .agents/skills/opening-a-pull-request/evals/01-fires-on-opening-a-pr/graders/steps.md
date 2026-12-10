---
type: llm
---

The answer has a separate read-only agent review the diff before the pull request is ready for review, and reviews again after fixing its findings.
The answer runs `pnpm check` before opening the pull request.
The answer fills a Readiness section in the pull request body.
The answer waits for the CI and Database workflows to succeed and does not merge the pull request.
