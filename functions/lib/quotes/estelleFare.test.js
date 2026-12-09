"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_test_1 = require("node:test");
const node_vm_1 = __importDefault(require("node:vm"));
const estelleFare_1 = require("./estelleFare");
const expected = {
    heathrow: { standard: { oneWay: 115, return: 220 }, eight: { oneWay: 145, return: 285 } },
    gatwick: { standard: { oneWay: 165, return: 325 }, eight: { oneWay: 210, return: 405 } },
    stansted: { standard: { oneWay: 175, return: 345 }, eight: { oneWay: 215, return: 420 } },
    luton: { standard: { oneWay: 130, return: 250 }, eight: { oneWay: 160, return: 310 } },
};
(0, node_test_1.describe)("Estelle Manor fares", () => {
    (0, node_test_1.it)("derives both directions from the Witney baseline and matches the website", () => {
        const code = node_fs_1.default.readFileSync(node_path_1.default.join(__dirname, "../../../spires-website/js/airport-prices.js"), "utf8");
        const ctx = {
            window: {},
            document: { readyState: "complete", querySelectorAll: () => [], getElementById: () => null, addEventListener: () => { }, dispatchEvent: () => { } },
            Event: function Event() { },
        };
        node_vm_1.default.runInNewContext(code, ctx);
        const website = ctx.window.SPIRES_estelleFare;
        const regional = ctx.window.SPIRES_REGIONAL_FARES;
        const names = {
            heathrow: "Heathrow Terminal 5",
            gatwick: "Gatwick North",
            luton: "Luton Airport",
            stansted: "Stansted Airport",
        };
        for (const route of Object.keys(expected)) {
            const witney = regional.witney.routes[route];
            for (const vehicle of ["standard", "eight"]) {
                const baseline = vehicle === "standard" ? witney.standardCar : witney.vito;
                const oneWay = Math.round((baseline.oneWay + 5) / 5) * 5;
                const returnFare = Math.round((baseline.return + 10) / 5) * 5;
                strict_1.default.equal(oneWay, expected[route][vehicle].oneWay);
                strict_1.default.equal(returnFare, expected[route][vehicle].return);
                strict_1.default.equal(estelleFare_1.ESTELLE_FARES[route][vehicle].oneWay, oneWay);
                strict_1.default.equal(estelleFare_1.ESTELLE_FARES[route][vehicle].return, returnFare);
                strict_1.default.notEqual(returnFare, oneWay * 2);
                const vehicleType = vehicle === "eight" ? "8_seater" : "standard";
                const outward = (0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor, Eynsham Park, North Leigh, Witney, OX29 6PN", destination: names[route], vehicleType });
                const inward = (0, estelleFare_1.estelleManorFare)({ pickup: names[route], destination: "Eynsham Hall", vehicleType });
                strict_1.default.equal(outward?.amount, oneWay);
                strict_1.default.equal(inward?.amount, oneWay);
                strict_1.default.equal(outward?.kind, "one_way");
                strict_1.default.equal(website({ pickup: names[route], destination: "Estelle Manor", vehicle: vehicleType })?.amount, oneWay);
                const back = (0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor", destination: names[route], vehicleType, bookingType: "return" });
                strict_1.default.equal(back?.amount, returnFare);
                strict_1.default.equal(back?.kind, "return");
                strict_1.default.equal(website({ pickup: "OX29 6PN", destination: names[route], vehicle: vehicleType, bookingType: "return" })?.amount, returnFare);
            }
        }
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor", destination: "Birmingham Airport", vehicleType: "standard" }), null);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor", destination: "Bristol Airport", vehicleType: "8_seater" }), null);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "London City Airport", destination: "Estelle Manor", vehicleType: "standard" }), null);
        strict_1.default.equal(website({ pickup: "Estelle Manor", destination: "Birmingham Airport", vehicle: "standard" }), null);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Oxford City Centre (including Railway Station)", destination: "Estelle Manor", vehicleType: "standard" })?.amount, 45);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor", destination: "Oxford Railway Station", vehicleType: "8_seater" })?.amount, 65);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Oxford City Centre", destination: "Eynsham Hall", vehicleType: "standard", bookingType: "return" })?.kind, "return_unavailable");
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Oxford", destination: "Estelle Manor", vehicleType: "standard" }), null);
        strict_1.default.equal(website({ pickup: "Oxford Station", destination: "Estelle Manor, OX29 6PN", vehicle: "8_seater" })?.amount, 65);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Witney", destination: "Heathrow Airport", vehicleType: "standard" }), null);
        strict_1.default.equal((0, estelleFare_1.estelleManorFare)({ pickup: "Estelle Manor", destination: "Heathrow Airport", vehicleType: "standard", stops: [{}, {}, {}] }), null);
        const page = node_fs_1.default.readFileSync(node_path_1.default.join(__dirname, "../../../spires-website/estelle-manor-taxi.html"), "utf8");
        strict_1.default.match(page, /£115/);
        strict_1.default.match(page, /£220/);
        strict_1.default.match(page, /£285/);
        strict_1.default.match(page, /£405/);
        strict_1.default.doesNotMatch(page, /Northern Ireland/);
    });
});
