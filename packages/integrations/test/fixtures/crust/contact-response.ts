export const syntheticCrustProfileUrl =
  "https://www.linkedin.com/in/synthetic-ce-person";
export const syntheticCrustResponse = [
  {
    matched_on: syntheticCrustProfileUrl,
    match_type: "professional_network_profile_url",
    matches: [
      {
        confidence_score: 1,
        person_data: {
          crustdata_person_id: 123456,
          name: "Synthetic private name",
          contact: {
            personal_emails: [
              { email: "Synthetic+test@example.test", status: "deliverable" },
              { email: "second@example.test", status: "catch_all" },
            ],
            business_emails: [
              { email: "business-private@example.test", status: "deliverable" },
            ],
            phone_numbers: ["+1 202 555 0199"],
            websites: ["https://private-synthetic.example.test"],
          },
        },
      },
    ],
  },
];
