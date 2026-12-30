import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guestPhonesMatch, isPlaceholderGuestPhone, requireGuestPhone } from "./guestPhone";

describe("guest telephone numbers", () => {
  it("accepts UK mobiles and international numbers", () => {
    assert.equal(requireGuestPhone("07700 900423"), "07700900423");
    assert.equal(requireGuestPhone("+44 7700 900423"), "+447700900423");
    assert.equal(requireGuestPhone("+1 415 555 2671"), "+14155552671");
    assert.equal(requireGuestPhone("+81 90 1234 5678"), "+819012345678");
  });

  it("rejects a UK landline on a new guest enquiry", () => {
    assert.equal(requireGuestPhone("01865 249000"), null);
    assert.equal(requireGuestPhone("+44 1865 249000"), null);
  });

  it("rejects empty, short, and placeholder numbers", () => {
    assert.equal(requireGuestPhone(""), null);
    assert.equal(requireGuestPhone("123"), null);
    assert.equal(requireGuestPhone("00000000"), null);
    assert.equal(requireGuestPhone("11111111111"), null);
    assert.equal(requireGuestPhone("12345678"), null);
    assert.equal(isPlaceholderGuestPhone("07000000000"), true);
  });

  it("matches the same number written with spaces or a UK country code", () => {
    assert.equal(guestPhonesMatch("07700 900423", "+44 7700 900423"), true);
    assert.equal(guestPhonesMatch("07700900423", "01865249000"), false);
  });
});
