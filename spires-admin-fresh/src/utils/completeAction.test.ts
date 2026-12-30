import { completeActionPlan, completeActionVisible } from "./completeAction";

describe("completeActionPlan", () => {
  it("shows Complete & record with the leg balance", () => {
    const plan = completeActionPlan(
      {
        status: "allocated",
        actualFare: 235,
        amountReceivedPence: 0,
        paymentMethod: "cash",
        dueOnOutbound: 176.25,
        dueOnReturn: 58.75,
        bookingType: "return",
        returnPickupTime: "2026-11-20T18:00:00Z",
      },
      "outbound"
    );
    expect(plan.mode).toBe("complete_and_record");
    expect(plan.amountPence).toBe(17625);
    expect(plan.primaryLabel).toBe("Complete & record £176.25 received");
  });

  it("does not offer to collect again when the booking is already paid", () => {
    const plan = completeActionPlan(
      { status: "allocated", actualFare: 85, paymentStatus: "paid", amountReceivedPence: 0, paymentMethod: "cash" },
      "outbound"
    );
    expect(plan.mode).toBe("complete_only");
    expect(plan.primaryLabel).toBe("Mark journey complete");
    expect(plan.reason).toBe("paid");
  });

  it("hides completion for future journeys, quotes, completed legs and cancelled bookings", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    expect(completeActionVisible({ id: "1", status: "allocated", pickupTime: "2027-01-06T09:00:00Z" }, "outbound", now)).toBe(false);
    expect(completeActionVisible({ id: "1", status: "pending", pickupTime: "2026-12-30T09:00:00Z" }, "outbound", now)).toBe(false);
    expect(completeActionVisible({ id: "1", status: "cancelled", pickupTime: "2026-12-29T09:00:00Z" }, "outbound", now)).toBe(false);
    expect(completeActionVisible({ id: "1", status: "completed", outboundStatus: "completed", pickupTime: "2026-12-29T09:00:00Z" }, "outbound", now)).toBe(false);
    expect(completeActionVisible({ id: "1", status: "allocated", pickupTime: "2026-12-29T09:00:00Z" }, "outbound", now)).toBe(true);
  });

  it("shows Mark complete for account jobs", () => {
    const plan = completeActionPlan(
      { status: "allocated", actualFare: 120, paymentMethod: "account", amountReceivedPence: 0 },
      "outbound"
    );
    expect(plan.mode).toBe("complete_only");
    expect(plan.primaryLabel).toBe("Mark journey complete");
    expect(plan.reason).toBe("account");
  });
});
