import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import { ESTELLE_FARES, estelleManorFare } from "./estelleFare";

const expected = {
  heathrow: { standard: { oneWay: 115, return: 220 }, eight: { oneWay: 145, return: 285 } },
  gatwick: { standard: { oneWay: 165, return: 325 }, eight: { oneWay: 210, return: 405 } },
  stansted: { standard: { oneWay: 175, return: 345 }, eight: { oneWay: 215, return: 420 } },
  luton: { standard: { oneWay: 130, return: 250 }, eight: { oneWay: 160, return: 310 } },
} as const;

describe("Estelle Manor fares", () => {
  it("derives both directions from the Witney baseline and matches the website", () => {
    const code = fs.readFileSync(path.join(__dirname, "../../../spires-website/js/airport-prices.js"), "utf8");
    const ctx = {
      window: {} as Record<string, unknown>,
      document: { readyState: "complete", querySelectorAll: () => [], getElementById: () => null, addEventListener: () => {}, dispatchEvent: () => {} },
      Event: function Event() {},
    };
    vm.runInNewContext(code, ctx);
    const website = ctx.window.SPIRES_estelleFare as (journey: Record<string, unknown>) => { amount: number | null; kind: string };
    const regional = ctx.window.SPIRES_REGIONAL_FARES as {
      witney: { routes: Record<string, { standardCar: { oneWay: number; return: number }; vito: { oneWay: number; return: number } }> };
    };
    const names: Record<string, string> = {
      heathrow: "Heathrow Terminal 5",
      gatwick: "Gatwick North",
      luton: "Luton Airport",
      stansted: "Stansted Airport",
    };
    for (const route of Object.keys(expected) as Array<keyof typeof expected>) {
      const witney = regional.witney.routes[route];
      for (const vehicle of ["standard", "eight"] as const) {
        const baseline = vehicle === "standard" ? witney.standardCar : witney.vito;
        const oneWay = Math.round((baseline.oneWay + 5) / 5) * 5;
        const returnFare = Math.round((baseline.return + 10) / 5) * 5;
        assert.equal(oneWay, expected[route][vehicle].oneWay);
        assert.equal(returnFare, expected[route][vehicle].return);
        assert.equal(ESTELLE_FARES[route][vehicle].oneWay, oneWay);
        assert.equal(ESTELLE_FARES[route][vehicle].return, returnFare);
        assert.notEqual(returnFare, oneWay * 2);
        const vehicleType = vehicle === "eight" ? "8_seater" : "standard";
        const outward = estelleManorFare({ pickup: "Estelle Manor, Eynsham Park, North Leigh, Witney, OX29 6PN", destination: names[route], vehicleType });
        const inward = estelleManorFare({ pickup: names[route], destination: "Eynsham Hall", vehicleType });
        assert.equal(outward?.amount, oneWay);
        assert.equal(inward?.amount, oneWay);
        assert.equal(outward?.kind, "one_way");
        assert.equal(website({ pickup: names[route], destination: "Estelle Manor", vehicle: vehicleType })?.amount, oneWay);
        const back = estelleManorFare({ pickup: "Estelle Manor", destination: names[route], vehicleType, bookingType: "return" });
        assert.equal(back?.amount, returnFare);
        assert.equal(back?.kind, "return");
        assert.equal(website({ pickup: "OX29 6PN", destination: names[route], vehicle: vehicleType, bookingType: "return" })?.amount, returnFare);
      }
    }
    assert.equal(estelleManorFare({ pickup: "Estelle Manor", destination: "Birmingham Airport", vehicleType: "standard" }), null);
    assert.equal(estelleManorFare({ pickup: "Estelle Manor", destination: "Bristol Airport", vehicleType: "8_seater" }), null);
    assert.equal(estelleManorFare({ pickup: "London City Airport", destination: "Estelle Manor", vehicleType: "standard" }), null);
    assert.equal(website({ pickup: "Estelle Manor", destination: "Birmingham Airport", vehicle: "standard" }), null);
    assert.equal(estelleManorFare({ pickup: "Oxford City Centre (including Railway Station)", destination: "Estelle Manor", vehicleType: "standard" })?.amount, 45);
    assert.equal(estelleManorFare({ pickup: "Estelle Manor", destination: "Oxford Railway Station", vehicleType: "8_seater" })?.amount, 65);
    assert.equal(estelleManorFare({ pickup: "Oxford City Centre", destination: "Eynsham Hall", vehicleType: "standard", bookingType: "return" })?.kind, "return_unavailable");
    assert.equal(estelleManorFare({ pickup: "Oxford", destination: "Estelle Manor", vehicleType: "standard" }), null);
    assert.equal(website({ pickup: "Oxford Station", destination: "Estelle Manor, OX29 6PN", vehicle: "8_seater" })?.amount, 65);
    assert.equal(estelleManorFare({ pickup: "Witney", destination: "Heathrow Airport", vehicleType: "standard" }), null);
    assert.equal(estelleManorFare({ pickup: "Estelle Manor", destination: "Heathrow Airport", vehicleType: "standard", stops: [{}, {}, {}] }), null);
    const page = fs.readFileSync(path.join(__dirname, "../../../spires-website/estelle-manor-taxi.html"), "utf8");
    assert.match(page, /£115/);
    assert.match(page, /£220/);
    assert.match(page, /£285/);
    assert.match(page, /£405/);
    assert.doesNotMatch(page, /Northern Ireland/);
  });
});
