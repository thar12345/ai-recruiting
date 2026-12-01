# Autonomous sourcing persona lessons

The learning agent's second prompt version writes lessons that can be about one persona, and the database
keeps a name out of them. The same decisions also give the fit judge real examples. This page covers what
that version adds to [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md). The list
itself is in [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).

## Prompt versions

`autonomous_sourcing_learning` has two versions. Version 1 reads the first request and answers lines and
examples. Version 2 reads the persona-aware request and answers lines only, because code picks the examples.
Version 2 is seeded inactive by `supabase/migrations/20261130133836_autonomous_sourcing_persona_lessons.sql`
and is never activated by a migration. A run pins the active row on its first attempt and the second attempt
keeps it.

`private.begin_autonomous_sourcing_learning_attempt_v4` wraps the `_v3` door, refuses a prompt that is
neither version as `prompt_unavailable` before anything is written, and returns `prompt_version_number`.
`runAutonomousSourcingLearningAttemptStep` in `packages/application/src/autonomous-sourcing-learning-run.ts`
builds the request that number names. Both versions settle through `private.complete_autonomous_sourcing_learning_run_v2`.
Version 1's answer is turned into the same completion shape in code, with no persona on any line.

## What the agent reads

`buildAutonomousSourcingPersonaLearningRequest` in
`packages/application/src/autonomous-sourcing/persona-learnings.ts` adds two things to the first request.

- `personas`: the personas that found the people in the run's decisions, numbered `p1`, `p2` by when each was
  written, with the label of the current version and whether the persona is active. A retired persona is listed
  and marked.
- On each decision: `persona`, `personaLabel`, the search `source` (`company` or `market`) and
  `inferredMustHaves`, the number of must-haves the judge read as inferred.

`private.autonomous_sourcing_learning_run_personas` and
`private.autonomous_sourcing_learning_run_decision_facts` read them from the run's snapshot. They read no
profile, title, judge reason, willingness read or note, so the facts are the same for every attempt. The
adapter `packages/integrations/src/autonomous-sourcing/openai-learning-agent.ts` sends an allowlist under the
format name `autonomous_sourcing_learning_v2`.

## Checks on the answer

`resolveAutonomousSourcingPersonaLearningAnswer` drops a line, counting each drop, for the first rule that
applies. The completion door runs the same rules it can.

1. The line holds the first or last name of any person in the run's decisions. The match is a whole word in
   any case, on name parts of at least two characters, so "Al" does not match "Annual". The line is counted
   as `droppedNamedPerson` and stored nowhere: not in the lines, the AI run, the job summary or the audit row.
   The AI run keeps `{lines}` of the kept lines only.
2. The line cites fewer than 3 distinct decisions, mixes outcomes, mentions a protected attribute or personal
   data, repeats a Member's line or a kept line, or is past the limit, as in the first version.
3. The line names a persona and some cited decision was found by another one. It counts as
   `droppedPersonaMismatch`.

A line written for a persona keeps it as `role_persona_id` on `app.autonomous_sourcing_learning_lines`. A Member's
save keeps the persona of a line whose text changed, because the trigger
`autonomous_sourcing_learning_lines_inherit_persona` copies the parent line's persona by stable key for a
`human_edit` version. A line a Member adds has none. The name check covers only the people in the run's
decisions, so a name outside them is caught only by the personal data screen.

## Examples for the judge

The version's examples are no longer the agent's. `private.autonomous_sourcing_learning_example_picks` chooses
them in the completion door, at most `learning_examples_max`, in this order: the newest approval and the
newest rejection, then every overrule newest first, then approvals and rejections alternately, an approval first.
A decision is a candidate only when `private.autonomous_sourcing_usable_example_decisions` accepts it. It is the
head of its chain and an approval or rejection, its judgement is judged, its profile snapshot is unredacted,
its person is not suppressed for the Company, and the profile text holds neither name of the person.
Decisions of another Role never qualify.

`private.load_autonomous_sourcing_fit_judge_examples` serves them to a fit judge call after the call is
admitted and before the model is paid for. It checks the batch claim, the open AI run and the persona mode,
reads the version the cycle pinned, and writes the shown decision ids to the AI run manifest as
`exampleDecisionIds`. A repair turn shows the ids its first turn showed. A cycle with no pinned version
shows none. Each example is the profile projected as the judged profile is, the outcome and, for a rejection,
the quick picks. No note and no judge reason is returned. The application drops an example whose projection
holds an email address, a link or a credential, see `toAutonomousSourcingFitJudgeExamples` in
`packages/application/src/autonomous-sourcing/fit-judge.ts`. A door that cannot answer leaves the judge asked
with none and is counted as `examplesUnavailable`, with `examplesSent` counting what calls carried.

## Persona writer

`private.load_autonomous_sourcing_persona_run_lesson_personas` gives the writer the persona each lesson of
its pinned version is about, by the lesson's ref. `buildAutonomousSourcingRolePersonaWriterInput` sends a
lesson against that persona's ref, sends a lesson with no persona as about the Role, and holds back a lesson
about a persona that is not sent. The held-back count is `lessonsForInactivePersonas`. See
[autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md).

## Data and authority

| Object                                                           | Purpose                                                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_learning_lines.role_persona_id`         | The persona a line is about. A foreign key with the Role keeps it inside the Role. Null for a Role-wide line. |
| `app.autonomous_sourcing_learning_runs.dropped_named_person`     | Lines dropped for a name. A count, no text.                                                                   |
| `app.autonomous_sourcing_learning_runs.dropped_persona_mismatch` | Lines dropped for citing another persona's decisions. A count, no text.                                       |
| `private.complete_autonomous_sourcing_learning_run_v2`           | Applies the checks, writes the version, its lines with personas and its picked examples. Worker only.         |
| `private.load_autonomous_sourcing_fit_judge_examples`            | Serves a call's examples. Worker only.                                                                        |
| `private.load_autonomous_sourcing_persona_run_lesson_personas`   | Serves a lesson's persona. Worker only.                                                                       |

The helpers are granted to no role. The doors are `security definer` with an empty search path and the first
version's doors stay for a worker that has not been replaced. The doors read neither the market nor the
willingness reads, which `scripts/database/autonomous-sourcing-move-read-isolation.test.ts` keeps true.
`scripts/database/autonomous-sourcing-learning-run-catalogue.test.ts` keeps the count keys, the citation floor,
the name token length, the prompt versions and the output schema equal to the domain and contract files.

## Known gaps

- A name is refused only for people in the run's own decisions.
- `packages/database/src/autonomous-sourcing-learning-run-repository.ts` still reads the first request's
  context for the learning replay, which cannot replay version 2, see
  [autonomous-sourcing-learning-replay.md](autonomous-sourcing-learning-replay.md).
- The fit replay sends no examples, see [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md).
- The target company agent reads the learnings version in force when it begins, not one a cycle pinned,
  because a target list build belongs to no cycle. The persona writer and the fit judge read the pinned version.
