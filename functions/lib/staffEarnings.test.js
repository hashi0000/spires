"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const assert = __importStar(require("assert"));
const node_test_1 = require("node:test");
const staffEarnings_1 = require("./staffEarnings");
(0, node_test_1.describe)("staff earnings", () => {
    (0, node_test_1.it)("keeps a deposit as retained income when the driver has already collected their earnings", () => {
        const result = (0, staffEarnings_1.jobPosition)({
            farePence: 18000,
            spiresReceivedPence: 3000,
            staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 15000 }],
        });
        assert.equal(result.retainedPence, 3000);
        assert.equal(result.outstandingStaffPence, 0);
        assert.equal(result.owedBackPence, 0);
    });
    (0, node_test_1.it)("owes the driver and the passenger assistant when Spires holds the fare", () => {
        const result = (0, staffEarnings_1.jobPosition)({
            farePence: 18000,
            spiresReceivedPence: 18000,
            staff: [
                { staffId: "ada", role: "driver", mode: "fixed", amountPence: 14000 },
                { staffId: "sam", role: "pa", mode: "fixed", amountPence: 2000 },
            ],
        });
        assert.equal(result.retainedPence, 2000);
        assert.equal(result.outstandingStaffPence, 16000);
    });
    (0, node_test_1.it)("records money the driver has to return", () => {
        const result = (0, staffEarnings_1.jobPosition)({
            farePence: 18000,
            staff: [{ staffId: "ada", role: "driver", mode: "fixed", amountPence: 15000, collectedPence: 18000 }],
        });
        assert.equal(result.owedBackPence, 3000);
        assert.equal(result.outstandingStaffPence, 0);
        assert.equal(result.retainedPence, 3000);
    });
    (0, node_test_1.it)("does not treat a month-end decision as zero", () => {
        const result = (0, staffEarnings_1.jobPosition)({ farePence: 18000, staff: [{ staffId: "ada", role: "driver", mode: "month_end" }] });
        assert.equal(result.pending, true);
        assert.equal(result.staffEarningsPence, null);
        assert.equal(result.retainedPence, null);
    });
    (0, node_test_1.it)("counts one customer fare when two legs have their own earnings", () => {
        const result = (0, staffEarnings_1.jobPosition)({
            farePence: 10000,
            staff: [
                { staffId: "ada", role: "driver", leg: "outbound", mode: "percent", percent: 70 },
                { staffId: "ben", role: "driver", leg: "return", mode: "percent", percent: 10 },
            ],
        });
        assert.equal(result.farePence, 10000);
        assert.equal(result.staffEarningsPence, 8000);
    });
    (0, node_test_1.it)("attaches a whole-booking amount to one leg only", () => {
        const rows = [{ staffId: "ada", role: "driver", leg: "booking", mode: "fixed", amountPence: 4000 }];
        assert.equal((0, staffEarnings_1.rowsForLeg)(rows, "ada", "outbound", ["outbound", "return"]).length, 1);
        assert.equal((0, staffEarnings_1.rowsForLeg)(rows, "ada", "return", ["outbound", "return"]).length, 0);
        assert.equal((0, staffEarnings_1.lineKey)("job", "ada", "outbound"), "job:ada:outbound");
        assert.equal((0, staffEarnings_1.payablePence)(15000, -3000), 12000);
    });
});
