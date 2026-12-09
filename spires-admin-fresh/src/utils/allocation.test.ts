import { suggestVehicleForDriver, vehicleSuitability } from "./allocation";

const standard = { id: "car", registration: "AB12 CDE", make: "Toyota", model: "Corolla", seats: 4 };
const eight = { id: "van", registration: "EF34 GHI", make: "Mercedes", model: "Vito", seats: 8 };

describe("driver vehicle suggestion", () => {
  it("uses the driver's default vehicle for a new assignment", () => {
    const result = suggestVehicleForDriver({
      previousDriverId: "",
      nextDriverId: "ada",
      currentVehicleId: "car",
      defaultVehicleId: "van",
      bookedType: "standard",
      vehicles: [standard, eight],
    });
    expect(result.vehicleId).toBe("van");
    expect(result.requireManual).toBe(false);
  });

  it("does not keep another driver's vehicle when the new driver has no default", () => {
    const result = suggestVehicleForDriver({
      previousDriverId: "ada",
      nextDriverId: "ben",
      currentVehicleId: "car",
      defaultVehicleId: "",
      bookedType: "standard",
      vehicles: [standard],
    });
    expect(result.vehicleId).toBe("");
    expect(result.requireManual).toBe(true);
  });

  it("does not assign a standard car to an 8-seater booking", () => {
    const result = suggestVehicleForDriver({
      previousDriverId: "",
      nextDriverId: "ada",
      currentVehicleId: "",
      defaultVehicleId: "car",
      bookedType: "8_seater",
      vehicles: [standard, eight],
    });
    expect(result.vehicleId).toBe("");
    expect(result.notice).toMatch(/8-seater/);
    expect(vehicleSuitability(standard, "8_seater", 6).block).toBe(true);
    expect(vehicleSuitability(eight, "8_seater", 6).block).toBe(false);
    expect(vehicleSuitability(standard, "standard", 2, true).block).toBe(true);
    expect(vehicleSuitability({ id: "rav", make: "Toyota", model: "RAV4 Hybrid", seats: 5 }, "standard", 2, true).block).toBe(false);
  });

  it("asks which vehicle when the driver has two", () => {
    const result = suggestVehicleForDriver({
      previousDriverId: "",
      nextDriverId: "ada",
      currentVehicleId: "",
      defaultVehicleId: "car",
      secondaryVehicleId: "van",
      bookedType: "standard",
      vehicles: [standard, eight],
    });
    expect(result.vehicleId).toBe("");
    expect(result.requireManual).toBe(true);
    expect(result.notice).toMatch(/two vehicles/);
  });

  it("leaves an existing allocation alone when the driver does not change", () => {
    const result = suggestVehicleForDriver({
      previousDriverId: "ada",
      nextDriverId: "ada",
      currentVehicleId: "car",
      defaultVehicleId: "van",
      bookedType: "standard",
      vehicles: [standard, eight],
    });
    expect(result.vehicleId).toBe("car");
  });
});
