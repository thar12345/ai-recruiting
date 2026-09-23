/**
 * Synthetic coverage for education response paths documented in Crustdata's
 * Search reference/examples as of 2026-09-21. Unlike the observed-shape
 * sourcing fixture, this does not claim a local provider probe saw these
 * values. All text is invented.
 */
export const syntheticDocumentationBackedEducationRow = Object.freeze({
  basic_profile: Object.freeze({ name: "Synthetic Education Person" }),
  crustdata_person_id: "crust-synthetic-education-docs",
  education: Object.freeze({
    schools: Object.freeze([
      Object.freeze({
        degree: "Master of Science",
        description: "Robotics lab\nGraduate teaching assistant",
        location: Object.freeze({ raw: "Cambridge, Massachusetts" }),
        school: "Example Institute of Technology",
      }),
    ]),
  }),
  experience: Object.freeze({
    employment_details: Object.freeze({ current: [], past: [] }),
  }),
  professional_network: Object.freeze({}),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({}),
  }),
});
