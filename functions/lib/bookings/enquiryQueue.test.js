"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const enquiryQueue_1 = require("./enquiryQueue");
(0, node_test_1.describe)("enquiry queue", () => {
    (0, node_test_1.it)("counts only open customer enquiries and excludes the current request", () => {
        strict_1.default.equal((0, enquiryQueue_1.shouldEnterQueue)({ source: "website", status: "pending" }), true);
        strict_1.default.equal((0, enquiryQueue_1.shouldEnterQueue)({ source: "customer_app", status: "pending" }), true);
        strict_1.default.equal((0, enquiryQueue_1.shouldEnterQueue)({ source: "admin", status: "pending" }), false);
        strict_1.default.equal((0, enquiryQueue_1.shouldEnterQueue)({ source: "website", syntheticMeasurementTest: true }), false);
        strict_1.default.equal((0, enquiryQueue_1.shouldEnterQueue)({ source: "website", duplicate: true }), false);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(1, true), 0);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(2, true), 1);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(5, true), 4);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(12, true), 11);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(4, false), 4);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(Number.NaN, true), null);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(-1, true), null);
        strict_1.default.equal((0, enquiryQueue_1.otherEnquiryCount)(0, true), null);
    });
    (0, node_test_1.it)("uses the count wording and never treats a failed count as zero", () => {
        strict_1.default.match((0, enquiryQueue_1.queueCopy)(0).line, /only enquiry/);
        strict_1.default.match((0, enquiryQueue_1.queueCopy)(1).line, /1 other enquiry/);
        strict_1.default.match((0, enquiryQueue_1.queueCopy)(4).line, /4 other enquiries/);
        strict_1.default.match((0, enquiryQueue_1.queueCopy)(10).line, /working through 10/);
        strict_1.default.equal((0, enquiryQueue_1.queueCopy)(0).line.includes("within"), false);
    });
    (0, node_test_1.it)("keeps a return as one enquiry and ignores acknowledgement, viewing and failed quotes", () => {
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("acknowledgement"), false);
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("viewed"), false);
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("quote_failed"), false);
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("quote_skipped"), false);
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("quote_queued"), false);
        strict_1.default.equal((0, enquiryQueue_1.responseClearsQueue)("quote_sent"), true);
        for (const status of ["confirmed", "allocated", "completed", "cancelled", "declined", "archived"]) {
            strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status, source: "website" }), true);
        }
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "pending", source: "website" }), false);
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "awaiting_customer_confirmation", source: "website" }), false);
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "awaiting_deposit", source: "website" }), false);
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "disputed", source: "website" }), false);
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "no_show", source: "website" }), true);
        strict_1.default.equal((0, enquiryQueue_1.queueClosed)({ status: "pending", archived: true }), true);
    });
    (0, node_test_1.it)("marks a manual response without a status and allows undo", () => {
        const patch = (0, enquiryQueue_1.manualResponsePatch)("alex@spires-taxis.com", "telephone");
        strict_1.default.equal(patch.awaitingStaffResponse, false);
        strict_1.default.equal(patch.staffResponseMethod, "telephone");
        strict_1.default.equal("status" in patch, false);
        strict_1.default.equal((0, enquiryQueue_1.canUndoManualResponse)({ awaitingStaffResponse: false, staffResponseMethod: "telephone", status: "pending" }), true);
        strict_1.default.equal((0, enquiryQueue_1.canUndoManualResponse)({ awaitingStaffResponse: false, staffResponseMethod: "quote", status: "pending" }), false);
        strict_1.default.equal((0, enquiryQueue_1.canUndoManualResponse)({ awaitingStaffResponse: true, staffResponseMethod: "telephone" }), false);
        strict_1.default.equal((0, enquiryQueue_1.canUndoManualResponse)({ staffResponseMethod: "email", status: "cancelled" }), false);
    });
    (0, node_test_1.it)("does not corrupt the counter when submissions or leaves are retried together", () => {
        let count = 0;
        const rows = [false, false];
        const entered = rows.map((inQueue, index) => {
            const next = (0, enquiryQueue_1.applyQueueCounter)(count, "enter", inQueue);
            count = next.count;
            rows[index] = next.inQueue;
            return next;
        });
        strict_1.default.equal(entered.length, 2);
        strict_1.default.equal(count, 2);
        const retry = (0, enquiryQueue_1.applyQueueCounter)(count, "retry-enter", true);
        strict_1.default.equal(retry.count, 2);
        const left = (0, enquiryQueue_1.applyQueueCounter)(count, "leave", true);
        const again = (0, enquiryQueue_1.applyQueueCounter)(left.count, "retry-leave", false);
        strict_1.default.equal(again.count, 1);
        const restored = (0, enquiryQueue_1.applyQueueCounter)(again.count, "restore", false);
        strict_1.default.equal(restored.count, 2);
        strict_1.default.equal((0, enquiryQueue_1.nextCounter)(0, -1), 0);
        strict_1.default.equal((0, enquiryQueue_1.nextCounter)(Number.NaN, -1), 0);
        strict_1.default.equal((0, enquiryQueue_1.nextCounter)(2, 1), 3);
        strict_1.default.equal((0, enquiryQueue_1.canCountEntry)({ awaitingStaffResponse: true, source: "website", status: "pending" }), true);
        strict_1.default.equal((0, enquiryQueue_1.canCountEntry)({ awaitingStaffResponse: true, queueCounted: true, source: "website" }), false);
        strict_1.default.equal((0, enquiryQueue_1.canCountEntry)({ awaitingStaffResponse: true, source: "website", status: "cancelled" }), false);
        strict_1.default.equal((0, enquiryQueue_1.canCountEntry)({ awaitingStaffResponse: true, source: "website", status: "confirmed" }), false);
    });
});
