import * as assert from "assert";
import { describe, it } from "node:test";
import { curatedMatches, isUkPostcode, photonFeatureToSuggestion, searchLocationSuggestions } from "./places";
import { placeRecord } from "./placeRecord";

describe("location suggestions", () => {
  it("keeps London Oxford Airport distinct from Heathrow", () => {
    const heathrow = curatedMatches("heathrow").map((place) => place.label);
    assert.equal(heathrow.some((label) => /oxford/i.test(label)), false);
    assert.equal(heathrow.length, 4);
    const oxfordAirport = curatedMatches("kidlington");
    assert.equal(oxfordAirport[0].label, "London Oxford Airport, Kidlington");
  });

  it("offers the short popular list when the field is empty", () => {
    const popular = curatedMatches("");
    assert.equal(popular.some((place) => place.id === "oxford-station"), true);
    assert.equal(popular.some((place) => place.id === "heathrow-t5"), true);
  });

  it("uses a postcode result that still needs a property", async () => {
    const fetchImpl = (async () =>
      ({
        ok: true,
        json: async () => ({ result: { latitude: 51.75, longitude: -1.25, postcode: "OX1 1HS" } }),
      })) as unknown as typeof fetch;
    const result = await searchLocationSuggestions({ query: "OX1 1HS", fetchImpl });
    const postcode = result.suggestions.find((row) => row.kind === "postcode");
    assert.equal(postcode?.needsProperty, true);
    assert.equal(postcode?.latitude, 51.75);
    assert.equal(isUkPostcode("OX1 1HS"), true);
  });

  it("keeps a Photon house number only when Photon returned one", () => {
    const numbered = photonFeatureToSuggestion({
      geometry: { coordinates: [-1.2, 51.7] },
      properties: { housenumber: "24", street: "High Street", city: "Witney", postcode: "OX28 6HG", countrycode: "GB" },
    }, 0);
    assert.equal(numbered?.label.includes("24 High Street"), true);
    assert.equal(numbered?.needsProperty, false);
    const street = photonFeatureToSuggestion({
      geometry: { coordinates: [-1.2, 51.7] },
      properties: { street: "High Street", city: "Witney", countrycode: "GB" },
    }, 1);
    assert.equal(street?.label.includes("24"), false);
    assert.equal(street?.needsProperty, true);
    const named = photonFeatureToSuggestion({
      geometry: { coordinates: [-1.4, 51.8] },
      properties: { name: "Soho Farmhouse", city: "Great Tew", countrycode: "GB" },
    }, 2);
    assert.equal(named?.label.startsWith("Soho Farmhouse"), true);
    assert.equal(named?.needsProperty, false);
  });

  it("does not call Google Places", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("photon.komoot.io")) {
        return { ok: true, json: async () => ({ features: [] }) };
      }
      return { ok: true, json: async () => ({ result: ["OX7 6AA", "OX7 6AB"] }) };
    }) as unknown as typeof fetch;
    const result = await searchLocationSuggestions({ query: "OX7 6", apiKey: "should-not-be-used", fetchImpl });
    assert.equal(urls.some((url) => url.includes("googleapis.com")), false);
    assert.equal(result.suggestions.some((row) => row.label === "OX7 6AA"), true);
  });

  it("drops coordinates when the address text changes", () => {
    const selected = placeRecord(
      { label: "Oxford Station, OX1 1HS", latitude: 51.75, longitude: -1.27, postcode: "OX1 1HS" },
      "Oxford Station, OX1 1HS"
    );
    assert.equal(selected?.latitude, 51.75);
    assert.equal(
      placeRecord(
        { label: "Oxford Station, OX1 1HS", latitude: 51.75, longitude: -1.27 },
        "12 High Street, Oxford"
      ),
      null
    );
  });
});
