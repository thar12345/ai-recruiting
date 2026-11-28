/**
 * Synthetic records shared by every /v2 screen. Nothing here is read from, or
 * written to, the database: the UI refresh is a sample-data preview.
 */
export const sampleCompanies = [
  { id: "string", name: "String", domain: "string.example" },
  { id: "northwind", name: "Northwind", domain: "northwind.example" },
  { id: "lumen", name: "Lumen", domain: "lumen.example" },
  { id: "harbor", name: "Harbor", domain: "harbor.example" },
] as const;

export type SampleCompanyId = (typeof sampleCompanies)[number]["id"];

export const sampleRoles = [
  { id: "fe", companyId: "string", title: "Founding Engineer" },
  { id: "pe", companyId: "string", title: "Product Engineer" },
  { id: "ae", companyId: "northwind", title: "Senior Account Executive" },
  { id: "hod", companyId: "lumen", title: "Head of Design" },
] as const;

export type SampleRoleId = (typeof sampleRoles)[number]["id"];

export type SampleCompany = (typeof sampleCompanies)[number];
export type SampleRole = (typeof sampleRoles)[number];

/** The signed-in identity every /v2 screen shows. It is not the real Member. */
export const sampleAccount = {
  email: "you@example.com",
  initials: "YN",
  name: "Your Name",
} as const;
