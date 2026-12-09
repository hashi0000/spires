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
const sohoFare_1 = require("./sohoFare");
const table = [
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
(0, node_test_1.describe)("Soho Farmhouse fares", () => {
    (0, node_test_1.it)("matches the website price list in both directions", () => {
        const code = node_fs_1.default.readFileSync(node_path_1.default.join(__dirname, "../../../spires-website/js/airport-prices.js"), "utf8");
        const ctx = { window: {}, document: { readyState: "complete", querySelectorAll: () => [], getElementById: () => null, addEventListener: () => { }, dispatchEvent: () => { } }, Event: function Event() { } };
        node_vm_1.default.runInNewContext(code, ctx);
        const website = ctx.window.SPIRES_sohoFare;
        const names = {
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
            strict_1.default.equal(sohoFare_1.SOHO_FARES[route][vehicle].oneWay, oneWay);
            strict_1.default.equal(sohoFare_1.SOHO_FARES[route][vehicle].return, returnFare);
            const vehicleType = vehicle === "eight" ? "8_seater" : "standard";
            const outward = (0, sohoFare_1.sohoFarmhouseFare)({ pickup: names[route], destination: "Soho Farmhouse", vehicleType });
            const inward = (0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Soho Farmhouse", destination: names[route], vehicleType });
            strict_1.default.equal(outward?.amount, oneWay);
            strict_1.default.equal(inward?.amount, oneWay);
            strict_1.default.equal(website({ pickup: names[route], destination: "Soho Farmhouse", vehicle: vehicleType })?.amount, oneWay);
            const back = (0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Soho Farmhouse", destination: names[route], vehicleType, bookingType: "return" });
            strict_1.default.equal(back?.amount, returnFare);
            if (returnFare != null)
                strict_1.default.notEqual(returnFare, oneWay * 2);
        }
        strict_1.default.equal((0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Headington, Oxford", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
        strict_1.default.equal((0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Oxford", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
        strict_1.default.equal((0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Oxford Railway Station", destination: "Soho Farmhouse", vehicleType: "standard" })?.amount, 55);
        strict_1.default.equal((0, sohoFare_1.sohoFarmhouseFare)({ pickup: "Birmingham", destination: "Soho Farmhouse", vehicleType: "standard" }), null);
    });
});
