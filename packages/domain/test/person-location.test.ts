import { describe, expect, it } from "vitest";

import { personLocationCountry } from "../src/index.js";

describe("person location country", () => {
  it("reads the forms a United States location takes", () => {
    for (const location of [
      "Austin, TX",
      "Austin, Texas",
      "Austin, Texas, United States",
      "San Francisco, CA, USA",
      "Washington, DC",
      "Washington, D.C.",
      "New York, NY",
      "United States",
      "USA",
      "U.S.",
      "Texas",
      "Remote, United States",
      "Remote - US",
      "Boise, Idaho (Remote)",
      "AUSTIN, TX ",
    ]) {
      expect(personLocationCountry(location), location).toBe("US");
    }
  });

  it("reads another country by name, province or state", () => {
    expect(personLocationCountry("Berlin, Germany")).toBe("DE");
    expect(personLocationCountry("London, England, United Kingdom")).toBe("GB");
    expect(personLocationCountry("Toronto, ON")).toBe("CA");
    expect(personLocationCountry("Vancouver, British Columbia")).toBe("CA");
    expect(personLocationCountry("Toronto, Canada")).toBe("CA");
    expect(personLocationCountry("México")).toBe("MX");
    expect(personLocationCountry("Tbilisi, Georgia")).toBeNull();
  });

  it("does not read a code that is also an ISO country code as a US state or Canadian province", () => {
    for (const location of [
      "Berlin, DE",
      "Bengaluru, IN",
      "Bogotá, CO",
      "Tel Aviv, IL",
      "Vancouver, CA",
      "San Francisco, CA",
      "Boise, ID",
      "Saskatoon, SK",
      "St. John's, NL",
      "Panama City, PA",
      "Lima, PE",
      "Tunis, TN",
      "Valletta, MT",
    ]) {
      expect(personLocationCountry(location), location).toBeNull();
    }
  });

  it("still reads the country when the text says more than the code", () => {
    expect(personLocationCountry("Vancouver, BC, CA")).toBe("CA");
    expect(personLocationCountry("Berlin, DE, Germany")).toBe("DE");
    expect(personLocationCountry("Austin, TX, US")).toBe("US");
    expect(personLocationCountry("Los Angeles, California")).toBe("US");
    expect(personLocationCountry("Seattle, WA")).toBe("US");
    expect(personLocationCountry("Calgary, AB")).toBe("CA");
  });

  it("does not take a US state abbreviation without a place before it", () => {
    expect(personLocationCountry("TX")).toBeNull();
    expect(personLocationCountry("CA")).toBeNull();
  });

  it("answers null when the text does not name a country", () => {
    for (const location of [
      null,
      "",
      "   ",
      "Remote",
      "Hybrid",
      "Greater Boston Area",
      "San Francisco Bay Area",
      "Dallas-Fort Worth Metroplex",
      "Springfield",
      "Georgia",
      "Earth",
      "Washington",
    ]) {
      expect(personLocationCountry(location), String(location)).toBeNull();
    }
  });
});

describe("countriesNamedInLocationText", () => {
  it("names the countries a rule sentence says, sorted and unique", async () => {
    const { countriesNamedInLocationText } =
      await import("../src/person-location.ts");
    expect(countriesNamedInLocationText("Based in the US or Canada")).toEqual([
      "CA",
      "US",
    ]);
    expect(countriesNamedInLocationText("Hybrid, Berlin, Germany")).toEqual([
      "DE",
    ]);
    expect(
      countriesNamedInLocationText("United States, USA and U.S. only"),
    ).toEqual(["US"]);
  });

  it("reads US as the United States only when it is written in capitals", async () => {
    const { countriesNamedInLocationText } =
      await import("../src/person-location.ts");
    expect(countriesNamedInLocationText("join us in London")).toEqual([]);
    expect(countriesNamedInLocationText("Anywhere in America")).toEqual([]);
    expect(countriesNamedInLocationText("Remote within the U.S.")).toEqual([
      "US",
    ]);
  });

  it("reads a state or province as its country and ignores Georgia", async () => {
    const { countriesNamedInLocationText } =
      await import("../src/person-location.ts");
    expect(countriesNamedInLocationText("Texas or Ontario")).toEqual([
      "CA",
      "US",
    ]);
    expect(countriesNamedInLocationText("Washington State")).toEqual(["US"]);
    expect(countriesNamedInLocationText("Tbilisi, Georgia")).toEqual([]);
  });

  it("sets a state aside so its name is not also read as a country", async () => {
    const { countriesNamedInLocationText } =
      await import("../src/person-location.ts");
    expect(countriesNamedInLocationText("New Mexico")).toEqual(["US"]);
    expect(countriesNamedInLocationText("Mexico City, Mexico")).toEqual(["MX"]);
  });

  it("reads whole words only", async () => {
    const { countriesNamedInLocationText } =
      await import("../src/person-location.ts");
    expect(countriesNamedInLocationText("Indiana or Indianapolis")).toEqual([
      "US",
    ]);
    expect(countriesNamedInLocationText("")).toEqual([]);
  });
});
