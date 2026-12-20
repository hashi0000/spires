import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyQueueCounter,
  canCountEntry,
  canUndoManualResponse,
  manualResponsePatch,
  nextCounter,
  otherEnquiryCount,
  queueClosed,
  queueCopy,
  responseClearsQueue,
  shouldEnterQueue,
} from "./enquiryQueue";

describe("enquiry queue", () => {
  it("counts only open customer enquiries and excludes the current request", () => {
    assert.equal(shouldEnterQueue({ source: "website", status: "pending" }), true);
    assert.equal(shouldEnterQueue({ source: "customer_app", status: "pending" }), true);
    assert.equal(shouldEnterQueue({ source: "admin", status: "pending" }), false);
    assert.equal(shouldEnterQueue({ source: "website", syntheticMeasurementTest: true }), false);
    assert.equal(shouldEnterQueue({ source: "website", duplicate: true }), false);
    assert.equal(otherEnquiryCount(1, true), 0);
    assert.equal(otherEnquiryCount(2, true), 1);
    assert.equal(otherEnquiryCount(5, true), 4);
    assert.equal(otherEnquiryCount(12, true), 11);
    assert.equal(otherEnquiryCount(4, false), 4);
    assert.equal(otherEnquiryCount(Number.NaN, true), null);
    assert.equal(otherEnquiryCount(-1, true), null);
    assert.equal(otherEnquiryCount(0, true), null);
  });

  it("uses the count wording and never treats a failed count as zero", () => {
    assert.match(queueCopy(0).line, /only enquiry/);
    assert.match(queueCopy(1).line, /1 other enquiry/);
    assert.match(queueCopy(4).line, /4 other enquiries/);
    assert.match(queueCopy(10).line, /working through 10/);
    assert.equal(queueCopy(0).line.includes("within"), false);
  });

  it("keeps a return as one enquiry and ignores acknowledgement, viewing and failed quotes", () => {
    assert.equal(responseClearsQueue("acknowledgement"), false);
    assert.equal(responseClearsQueue("viewed"), false);
    assert.equal(responseClearsQueue("quote_failed"), false);
    assert.equal(responseClearsQueue("quote_skipped"), false);
    assert.equal(responseClearsQueue("quote_queued"), false);
    assert.equal(responseClearsQueue("quote_sent"), true);
    for (const status of ["confirmed", "allocated", "completed", "cancelled", "declined", "archived"]) {
      assert.equal(queueClosed({ status, source: "website" }), true);
    }
    assert.equal(queueClosed({ status: "pending", source: "website" }), false);
    assert.equal(queueClosed({ status: "awaiting_customer_confirmation", source: "website" }), false);
    assert.equal(queueClosed({ status: "awaiting_deposit", source: "website" }), false);
    assert.equal(queueClosed({ status: "disputed", source: "website" }), false);
    assert.equal(queueClosed({ status: "no_show", source: "website" }), true);
    assert.equal(queueClosed({ status: "pending", archived: true }), true);
  });

  it("marks a manual response without a status and allows undo", () => {
    const patch = manualResponsePatch("alex@spires-taxis.com", "telephone");
    assert.equal(patch.awaitingStaffResponse, false);
    assert.equal(patch.staffResponseMethod, "telephone");
    assert.equal("status" in patch, false);
    assert.equal(canUndoManualResponse({ awaitingStaffResponse: false, staffResponseMethod: "telephone", status: "pending" }), true);
    assert.equal(canUndoManualResponse({ awaitingStaffResponse: false, staffResponseMethod: "quote", status: "pending" }), false);
    assert.equal(canUndoManualResponse({ awaitingStaffResponse: true, staffResponseMethod: "telephone" }), false);
    assert.equal(canUndoManualResponse({ staffResponseMethod: "email", status: "cancelled" }), false);
  });

  it("does not corrupt the counter when submissions or leaves are retried together", () => {
    let count = 0;
    const rows = [false, false];
    const entered = rows.map((inQueue, index) => {
      const next = applyQueueCounter(count, "enter", inQueue);
      count = next.count;
      rows[index] = next.inQueue;
      return next;
    });
    assert.equal(entered.length, 2);
    assert.equal(count, 2);
    const retry = applyQueueCounter(count, "retry-enter", true);
    assert.equal(retry.count, 2);
    const left = applyQueueCounter(count, "leave", true);
    const again = applyQueueCounter(left.count, "retry-leave", false);
    assert.equal(again.count, 1);
    const restored = applyQueueCounter(again.count, "restore", false);
    assert.equal(restored.count, 2);
    assert.equal(nextCounter(0, -1), 0);
    assert.equal(nextCounter(Number.NaN, -1), 0);
    assert.equal(nextCounter(2, 1), 3);
    assert.equal(canCountEntry({ awaitingStaffResponse: true, source: "website", status: "pending" }), true);
    assert.equal(canCountEntry({ awaitingStaffResponse: true, queueCounted: true, source: "website" }), false);
    assert.equal(canCountEntry({ awaitingStaffResponse: true, source: "website", status: "cancelled" }), false);
    assert.equal(canCountEntry({ awaitingStaffResponse: true, source: "website", status: "confirmed" }), false);
  });
});
