import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import { SOHO_FARES, sohoFarmhouseFare } from "./sohoFare";

const table: Array<[string, "standard" | "eight", number, number | null]> = [
  ["oxford", "standard", 55, null],
  ["oxford", "eight", 75, null],
  ["heathrow", "standard", 150, 290],
  ["heathrow", "eight", 190, 370],
  ["gatwick", "standard", 205, 400],
  ["gatwick", "eight", 250, 485],
  ["luton", "standard", 150, 290],
  ["luton", "eight", 190, 370],
  ["stansted", "standard", 200, 390],
  ["stansted", "eight", 245, 475],
  ["birmingham", "standard", 135, 260],
  ["birmingham", "eight", 170, 330],
  ["bristol", "standard", 180, 350],
  ["bristol", "eight", 220, 425],
  ["londonCity", "standard", 210, 410],
  ["londonCity", "eight", 260, 505],
];

describe("Soho Farmhouse fares", () => {
  it("matches the website price list in both directions", () => {
    const code = fs.readFileSync(path.join(__dirname, "../../../spires-website/js/airport-prices.js"), "utf8");
    const ctx = { window: {} as Record<string, unknown>, document: { readyState: "complete", querySelectorAll: () => [], getElementById: () => null, addEventListener: () => {}, dispatchEvent: () => {} }, Event: function Event() {} };
    vm.runInNewContext(code, ctx);
    const website = ctx.window.SPIRES_sohoFare as (journey: Record<string, unknown>) => { amount: number | null };
    const names: Record<string, string> = {
      oxford: "Oxford City Centre (including Railway Station)",
      heathrow: "Heathrow Terminal 5",
      gatwick: "Gatwick North",
      luton: "Luton Airport",
      stansted: "Stansted Airport",
      birmingham: "Birmingham Airport",
      bristol: "Bristol Airport",
      londonCity: "London City Airport",
    };
    for (const [route, vehicle, oneWay, returnFare] of table) {
      assert.equal(SOHO_FARES[route as keyof typeof SOHO_FARES][vehicle].oneWay, oneWay);
      assert.equal(SOHO_FARES[route as keyof typeof SOHO_FARES][vehicle].return, returnFare);
      const vehicleType = vehicle === "eight" ? "8_seater" : "standard";
      const outward = sohoFarmhouseFare({ pickup: names[route], destination: "Soho Farmhouse", vehicleType });
      const inward = sohoFarmhouseFare({ pickup: "Soho Farmhouse", destination: names[route], vehicleType });
      assert.equal(outward?.amount, oneWay);
      assert.equal(inward?.amount, oneWay);
      assert.equal(website({ pickup: names[route], destination: "Soho Farmhouse", vehicle: vehicleType })?.amount, oneWay);
      const back = sohoFarmhouseFare({ pickup: "Soho Farmhouse", destination: names[route], vehicleType, bookingType: "return" });
      assert.equal(back?.amount, returnFare);
      if (returnFare != null) assert.notEqual(returnFare, oneWay * 2);
    }
    assert.equal(sohoFarmhouseFare({ pickup: "Headington, Oxford", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
    assert.equal(sohoFarmhouseFare({ pickup: "Oxford", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
    assert.equal(sohoFarmhouseFare({ pickup: "Oxford Railway Station", destination: "Soho Farmhouse", vehicleType: "standard" })?.amount, 55);
    assert.equal(sohoFarmhouseFare({ pickup: "Birmingham", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
  });
});
