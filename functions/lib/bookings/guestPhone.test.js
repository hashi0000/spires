"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const guestPhone_1 = require("./guestPhone");
(0, node_test_1.describe)("guest telephone numbers", () => {
    (0, node_test_1.it)("accepts UK and international numbers", () => {
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("07776 897772"), "07776897772");
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("+44 1865 249000"), "+441865249000");
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("+1 415 555 2671"), "+14155552671");
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("+81 90 1234 5678"), "+819012345678");
    });
    (0, node_test_1.it)("rejects empty, short, and placeholder numbers", () => {
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)(""), null);
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("123"), null);
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("00000000"), null);
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("11111111111"), null);
        strict_1.default.equal((0, guestPhone_1.requireGuestPhone)("12345678"), null);
        strict_1.default.equal((0, guestPhone_1.isPlaceholderGuestPhone)("07000000000"), true);
    });
    (0, node_test_1.it)("matches the same number written with spaces or a UK country code", () => {
        strict_1.default.equal((0, guestPhone_1.guestPhonesMatch)("07776 897772", "+44 7776 897772"), true);
        strict_1.default.equal((0, guestPhone_1.guestPhonesMatch)("07776897772", "01865249000"), false);
    });
});
