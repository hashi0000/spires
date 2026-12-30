import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Drivers from "./Drivers";

jest.mock("firebase/functions", () => ({ httpsCallable: () => () => Promise.resolve({ data: {} }) }));
jest.mock("../utils/firebase", () => ({ functions: {} }));
jest.mock("../utils/driverFirestoreWrite", () => ({ applyDriverComplianceUpdate: jest.fn() }));

test("lists fleet vehicles on the inline usual and second vehicle dropdowns", () => {
  render(
    <Drivers
      drivers={[{ id: "d1", name: "Sam", licenseNumber: "", phoneNumber: "", email: "sam@example.com", active: true, licenseExpiry: "" }]}
      vehicles={[{ id: "v1", registration: "AB12 CDE", make: "Toyota", model: "Prius", year: "", color: "", available: true }]}
      onAddDriver={() => undefined}
      onEditDriver={() => undefined}
      onDeleteDriver={() => undefined}
    />
  );
  expect(screen.getByLabelText("Usual vehicle for Sam")).toHaveTextContent("AB12 CDE");
  expect(screen.getByLabelText("Second vehicle for Sam")).toHaveTextContent("AB12 CDE");
});

test("asks for confirmation before generating a driver access code", () => {
  render(
    <Drivers
      drivers={[{ id: "d1", name: "Sam", licenseNumber: "", phoneNumber: "", email: "sam@example.com", active: true, licenseExpiry: "" }]}
      vehicles={[]}
      onAddDriver={() => undefined}
      onEditDriver={() => undefined}
      onDeleteDriver={() => undefined}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "New access code" }));
  expect(screen.getByRole("dialog", { name: "Generate a new access code" })).toBeTruthy();
  expect(screen.getByText(/single-use six-digit code/)).toBeTruthy();
  expect(screen.getByText(/revokes previous sessions/)).toBeTruthy();
});
