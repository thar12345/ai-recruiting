# PRO-265 visual evidence

All candidates and organizations shown here are synthetic.

## Before

The baseline is the unchanged `ReviewScreen` and English messages from commit
`4822acb746942364fbbbad6023a8a246c1fbe8fe`, rendered as a standalone component
with the repository stylesheet and a synthetic Company/Role. It records the
fixture screen before PRO-265; it is not a capture of production data or the
full authenticated shell.

- [Desktop, 1280px](before-desktop.png)
- [Narrow, 320px](before-320.png)

## After

The implemented `ReviewScreen` is rendered as a standalone component with the
same repository stylesheet and explicit synthetic read-model props. The example
includes concurrent current jobs, two positions at a past employer, school
dates, initials, signal evidence and unavailable model judgement. These are
visual-layout captures, not evidence of a persisted browser journey or the full
authenticated shell.

- [Desktop, 1280px](after-desktop.png)
- [Narrow, 320px](after-320.png)

Both after captures were visually inspected and measured zero horizontal
document overflow. The persisted 55-result browser journey is covered by
`apps/web/e2e/candidate-review.spec.ts`; local execution was blocked by an
unrelated Inngest process occupying the repository's required test ports.
Its result, along with the complete browser and database suites, is tracked in
the pull request's current-head CI evidence.
