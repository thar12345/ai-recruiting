# Stage-2 scoring limits measurement (PRO-211, 2026-09-13)

Aggregate-only record of the OpenAI measurement behind the Stage-2 scoring limits. Every
request used a synthetic profile; the reports hold counts, closed tokens and checksums only.

## Why

The end-state re-run (PRO-206, Run 9) lost four Stage-2 scores to limits: three attempts ended
`provider_incomplete` at exactly the 4,000-token cap after 24 to 27 seconds, and one ended
`provider_timeout` at the 30-second deadline. Stage-2 output averaged about 2,430 tokens.

## Method

- Command: `node --conditions=react-server --import tsx scripts/providers/a5-scoring-canary.ts
--case scorer_v5_stage2_measure_<size>_s<n> --execute --source-sha <sha>
--request-checksum <checksum> --live-verification-authorized`, from clean commit
  `30bd5617bc3045cf1a301245e83094b3bbd1d4aa`.
- Prompt: scorer v5 (`a5080000-0000-4000-8000-000000000005`, template sha256 `004f0e08…`),
  classifier `strategy-criterion-evidence-v4`, evidence scope `profile_enrich`.
- Profile: a synthetic enriched engineer with two current and five past roles, each with a
  distinct description, a summary, 24 skills and GitHub evidence; the complete envelope is about
  40 KB (about 8,200 input tokens, close to Run 9's Stage-2 average).
- Rubric: Run 9's shape. `15c` scores 15 criteria (three Search-resolvable, nine prose
  positives, three penalties) with the hard exclusion's ordinal left as a gap; `16c` scores a
  sixteenth positive in that place.
- Limits: the production adapter with a measurement-only 16,000-token cap and 180-second
  deadline, so natural size and latency were observed rather than cut. Request checksums:
  `19faab8d…` (15 criteria) and `84f5d7b0…` (16 criteria).

## Results

| Case     | Outcome   | Latency (s) | Input tokens | Output tokens | Reasoning tokens | Visible output (KB) | Explanations (KB) | Cited values (KB) | Validation | Cost (milli-USD) |
| -------- | --------- | ----------- | ------------ | ------------- | ---------------- | ------------------- | ----------------- | ----------------- | ---------- | ---------------- |
| `15c_s1` | succeeded | 14.5        | 8,216        | 2,226         | 182              | 10.1                | 1.30              | 5.34              | accepted   | 44               |
| `15c_s2` | succeeded | 13.6        | 8,216        | 2,201         | 154              | 10.1                | 1.31              | 5.37              | accepted   | 43               |
| `15c_s3` | succeeded | 13.2        | 8,216        | 2,178         | 134              | 10.1                | 1.28              | 5.34              | accepted   | 43               |
| `16c_s1` | succeeded | 19.2        | 8,271        | 2,350         | 133              | 11.0                | 1.31              | 5.94              | accepted   | 45               |
| `16c_s2` | succeeded | 17.2        | 8,271        | 2,535         | 382              | 10.6                | 1.21              | 5.66              | accepted   | 47               |
| `16c_s3` | succeeded | 18.0        | 8,271        | 2,607         | 516              | 10.3                | 1.27              | 5.34              | accepted   | 48               |

Redacted reports: `stage2-15c_s1.json` to `stage2-16c_s3.json` in this directory.

## Decision

- Explanations are about 12% of the visible output and cited evidence values about half, so a
  per-criterion explanation bound would not keep a longer enriched profile under the cap. No
  scorer prompt changed.
- Stage 2 gets its own limits in immutable cost policy
  `openai-gpt-5.6-terra-2026-09-13-v6`: 8,000 output tokens (about three times the measured
  mean, twice Run 9's cap hits) and 90 seconds. At Run 9's observed rate of about 150 tokens a
  second, 8,000 tokens take about 55 seconds, which a 60-second deadline would barely hold.
- Each attempt reserves 64,000 × 2 + 8,000 × 12 = 224,000 micro-USD (224 milli-USD); sixty
  Stage-2 attempts pin a 13,440 milli-USD ceiling. Stage 1 keeps 4,000 tokens, 30 seconds and
  176 milli-USD.
- The claim lease is twice the deadline plus 30 seconds: 210 seconds for Stage 2, within the
  Inngest route's 300-second `maxDuration`.

## Canary under the reviewed Stage-2 limits

Cases `scorer_v5_stage2_limits_<size>_s<n>` send the same request through the production
adapter without any override, with the reviewed 8,000 tokens and 90 seconds, from clean commit
`b1862c9ebdd26b139d1aa996030181f8c328844b`. Four consecutive attempts passed.

| Case     | Outcome   | Latency (s) | Input tokens | Output tokens | Reasoning tokens | Failure cause | Validation | Cost (milli-USD) |
| -------- | --------- | ----------- | ------------ | ------------- | ---------------- | ------------- | ---------- | ---------------- |
| `16c_s1` | completed | 17.6        | 8,271        | 2,590         | 330              | none          | accepted   | 48               |
| `16c_s2` | completed | 16.6        | 8,271        | 2,642         | 383              | none          | accepted   | 49               |
| `16c_s3` | completed | 22.0        | 8,271        | 2,794         | 516              | none          | accepted   | 51               |
| `15c_s1` | completed | 17.1        | 8,216        | 2,215         | 168              | none          | accepted   | 44               |

Redacted reports: `limits-16c_s1.json`, `limits-16c_s2.json`, `limits-16c_s3.json` and
`limits-15c_s1.json` in this directory. The largest output used 35% of the cap and the slowest
request 24% of the deadline.
