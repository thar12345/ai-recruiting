#!/usr/bin/env bash
# Deterministic convention check for one skill directory. Run from the repository root.
# The limits below come from the library conventions in .claude/skills/writing-a-skill/SKILL.md.
set -euo pipefail

[[ $# == 1 && -f "$1/SKILL.md" ]] || {
  echo 'Usage: bash .claude/skills/writing-a-skill/scripts/check-skill.sh <skill-dir>' >&2
  exit 2
}

readonly skill_dir="${1%/}"
readonly skill_file="$skill_dir/SKILL.md"
readonly max_name=64
readonly max_description=400
readonly max_body_lines=150
readonly max_reference_lines=300
readonly toc_threshold_lines=100
readonly min_eval_cases=3
readonly em_dash=$'\xe2\x80\x94'
readonly allowed_keys='name description paths user-invocable disable-model-invocation argument-hint allowed-tools context agent'

failures=0
fail() {
  echo "FAIL: $*"
  failures=$((failures + 1))
}

[[ "$(sed -n 1p "$skill_file")" == '---' ]] || fail 'SKILL.md must start with a frontmatter fence'
closing_line="$(awk 'NR > 1 && /^---$/ { print NR; exit }' "$skill_file")"
[[ -n "$closing_line" ]] || fail 'frontmatter has no closing fence'
closing_line="${closing_line:-1}"
frontmatter="$(sed -n "2,$((closing_line - 1))p" "$skill_file")"

name="$(sed -n 's/^name: *//p' <<< "$frontmatter" | tr -d '"'"'")"
[[ "$name" == "$(basename "$skill_dir")" ]] || fail "name '$name' must equal the directory name '$(basename "$skill_dir")'"
[[ "$name" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || fail "name '$name' must be lowercase words joined by hyphens"
((${#name} <= max_name)) || fail "name is longer than $max_name characters"
[[ "$name" =~ (helper|utils|anthropic|claude) ]] && fail "name '$name' contains a banned word (helper, utils, anthropic, claude)"

while IFS= read -r key; do
  [[ " $allowed_keys " == *" $key "* ]] || fail "frontmatter key '$key' is not used in this library"
done < <(grep -oE '^[a-z][a-z-]*:' <<< "$frontmatter" | tr -d ':')

description="$(sed -n 's/^description: *//p' <<< "$frontmatter")"
if [[ -z "$description" || "$description" == '>'* || "$description" == '|'* ]]; then
  fail 'description must be a single line on the description: key'
elif ((${#description} > max_description)); then
  fail "description is ${#description} characters; the limit is $max_description"
fi
grep -q 'Use when' <<< "$description" || fail "description must include 'Use when'"

body_lines=$(($(wc -l < "$skill_file") - closing_line))
((body_lines <= max_body_lines)) || fail "SKILL.md body is $body_lines lines; the limit is $max_body_lines"

shopt -s nullglob
text_files=("$skill_file" "$skill_dir"/references/*.md)
[[ -z "$(find "$skill_dir/references" -mindepth 1 -type d 2> /dev/null)" ]] || fail 'references/ must be one level deep'
for reference in "$skill_dir"/references/*.md; do
  lines="$(wc -l < "$reference")"
  ((lines <= max_reference_lines)) || fail "$reference is $lines lines; the limit is $max_reference_lines"
  # A *-template.md file is one fenced block to copy, so it needs no contents list.
  if ((lines > toc_threshold_lines)) && [[ "$reference" != *-template.md ]]; then
    head -n 15 "$reference" | grep -qi 'contents' || fail "$reference is over $toc_threshold_lines lines and needs a Contents list in its first 15 lines"
  fi
done

for script in "$skill_dir"/scripts/*; do
  [[ -x "$script" ]] || fail "$script is not executable"
  [[ "$script" != *.sh ]] || grep -q '^set -euo pipefail$' "$script" || fail "$script must contain 'set -euo pipefail'"
done

for file in "${text_files[@]}" "$skill_dir"/evals/*/prompt.md "$skill_dir"/evals/*/graders/*.md; do
  ! grep -q "$em_dash" "$file" || fail "$file contains an em-dash"
  ! grep -qiE '\b(opus|sonnet|haiku|gemini)\b|co-authored-by: *claude|generated with claude' "$file" || fail "$file names a model or carries AI attribution"
  ! grep -qE '[0-9]{4}-[0-9]{2}-[0-9]{2}|\bcurrently\b|\bas of\b' "$file" || fail "$file has time-sensitive wording"
done

while IFS= read -r token; do
  first_segment="${token%%/*}"
  # A path whose first segment is not a repository or skill directory may be package-relative, so it only warns.
  if [[ -z "$first_segment" || "$first_segment" == . || "$first_segment" == .. || ! (-e "$first_segment" || -e "$skill_dir/$first_segment") ]]; then
    echo "WARN: cited path starts outside the repository root or skill directory, confirm it by hand: $token"
    continue
  fi
  git check-ignore -q "$token" 2> /dev/null && continue
  # scripts/ and evals/ also exist at the repository root, so either location satisfies a citation.
  [[ -e "$token" || -e "$skill_dir/$token" ]] || fail "cited path does not exist: $token"
done < <(grep -ohE '`[^`[:space:]]+`' "${text_files[@]}" | tr -d '`' |
  grep -E '/' | grep -vE '[<>*${}~^]|://|^-' | grep -E '(/|\.[A-Za-z0-9]+)$' | sort -u)

while IFS= read -r script_name; do
  grep -q "\"$script_name\":" package.json || fail "pnpm script is not in package.json: $script_name"
done < <(grep -ohE '(`|^[[:space:]]*)pnpm [a-z][a-z0-9:-]*[a-z0-9]([^:a-z0-9*-]|$)' "${text_files[@]}" | sed -E 's/^.*pnpm //; s/[^a-z0-9]$//' |
  grep -vxE 'exec|install|dlx|run|add|remove|why|list|update|audit|outdated|store|config|fetch|patch|create' | sort -u)

eval_cases=0
for case_dir in "$skill_dir"/evals/*/; do
  [[ -f "$case_dir/prompt.md" ]] || { fail "$case_dir has no prompt.md"; continue; }
  compgen -G "$case_dir/graders/*.md" > /dev/null || fail "$case_dir has no graders/*.md"
  eval_cases=$((eval_cases + 1))
done
((eval_cases >= min_eval_cases)) || fail "found $eval_cases eval cases; the minimum is $min_eval_cases"

if ((failures > 0)); then
  echo "$failures problem(s) in $skill_dir"
  exit 1
fi
echo "OK: $skill_dir"
