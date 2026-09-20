/**
 * F10 (PRO-260). `POST /person/search/autocomplete` with an empty `query`,
 * confirmed by an owner-authorized, bounded, free probe (2026-09-19, via the
 * vendor's MCP wrapper, 0 credits, balance unchanged at 103.81) to return the
 * field's most common values by frequency rather than an error or an empty
 * array. These are real public job-title/function vocabulary the provider
 * returned, not personal data, recorded here as a synthetic fixture per the
 * brief's own instruction.
 *
 * The same probe confirmed a field outside the account's allowlist answers
 * `400` with a message naming the rejected field
 * (`Field 'x' is not supported on scope 'person'. Valid fields: ...`), and
 * that the wrapper's own passthrough of a `filters` scope produced a
 * byte-identical list to the unscoped call for every shape tried (an
 * and-group, a single leaf, a bare list, the `in` operator, and an
 * employer-name scope), while a bogus scope field name was rejected --
 * inconclusive evidence recorded in `docs/plans/sourcing-chat.md`'s F10 row
 * rather than trusted, since no direct (non-wrapper) call could be repeated
 * in this environment (no `CRUSTDATA_API_KEY` was available locally).
 */

export const syntheticExploreCurrentTitleEmptyQueryResponse = Object.freeze([
  "Owner",
  "Manager",
  "Project Manager",
  "Intern",
  "Software Engineer",
  "Director",
  "Teacher",
  "Assistant Manager",
  "Consultant",
  "Sales Manager",
  "Account Manager",
  "Administrative Assistant",
  "Customer Service Representative",
  "General Manager",
  "Associate",
  "Retired",
  "Sales Associate",
  "President",
  "Student",
  "Research Assistant",
  "Supervisor",
  "Senior Software Engineer",
  "Operations Manager",
  "Managing Director",
  "Founder",
]);

export const syntheticExploreCurrentTitleFoundingQueryResponse = Object.freeze([
  "Founding Partner",
  "Founding Member",
  "Founding Engineer",
  "Founding Director",
  "Founding Board Member",
  "Founding President",
  "Founding Principal",
  "Founding Software Engineer",
  "Founding Executive Director",
  "Founding Team",
  "Founding Account Executive",
  "Founding Product Designer",
  "Founding Designer",
  "Founding Editor",
  "Founding CEO",
  "Founding GTM",
  "Founding Investor",
  "Founding SDR",
  "Founding Trustee",
  "Founding Recruiter",
  "Founding Artistic Director",
  "Founding Consultant",
  "Founding Product Engineer",
  "Founding Business Development Representative",
  "Founding and Managing Partner",
]);

export const syntheticExploreCurrentFunctionEmptyQueryResponse = Object.freeze([
  "Engineering",
  "Sales",
  "Consulting",
  "Marketing",
  "Operations",
  "Finance",
  "Research",
  "Customer Success and Support",
  "Arts and Design",
  "Human Resources",
  "Legal",
  "Product Management",
]);

/** The account's own 400 body for a field outside its autocomplete
 * allowlist -- `years_of_experience`'s provider path, `years_of_experience_raw`,
 * is a real example the probe observed rejected this way. Message text is
 * server prose and is never surfaced to the model or a Member. */
export const syntheticExploreUnsupportedFieldResponse = Object.freeze({
  error:
    "Field 'years_of_experience_raw' is not supported on scope 'person'. Valid fields: [...]",
});
