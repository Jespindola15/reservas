import { describe, expect, it } from "vitest";
import { hasTransferFlow, transferIsOpen, transferReviewKey } from "@/modules/booking/transfer-review";

const now = new Date("2026-12-15T15:00:00Z");
const later = new Date("2026-12-15T16:00:00Z");

describe("revisión de transferencia desde la reserva", () => {
  it("una reserva pendiente SIN cobro por transferencia no está en revisión (conserva Confirmar/Rechazar genéricos)", () => {
    const b = { status: "PENDING", paymentStatus: null, expiresAt: later };
    expect(hasTransferFlow(b)).toBe(false);
    expect(transferIsOpen(b, now)).toBe(false);
    expect(transferIsOpen({ ...b, paymentStatus: "NOT_REQUIRED" }, now)).toBe(false);
  });
  it("abierta solo mientras espera o fue informada y no venció", () => {
    expect(transferIsOpen({ status: "PENDING", paymentStatus: "AWAITING_TRANSFER", expiresAt: later }, now)).toBe(true);
    expect(transferIsOpen({ status: "PENDING", paymentStatus: "TRANSFER_REPORTED", expiresAt: later }, now)).toBe(true);
    expect(transferIsOpen({ status: "PENDING", paymentStatus: "TRANSFER_REPORTED", expiresAt: now }, now)).toBe(false);
    expect(transferIsOpen({ status: "CONFIRMED", paymentStatus: "VERIFIED", expiresAt: null }, now)).toBe(false);
    expect(transferIsOpen({ status: "REJECTED", paymentStatus: "TRANSFER_REPORTED", expiresAt: later }, now)).toBe(false);
  });
  it("clasifica los estados terminales", () => {
    expect(transferReviewKey({ status: "REJECTED", paymentStatus: "TRANSFER_REPORTED", expiresAt: null }, now)).toBe("REJECTED");
    expect(transferReviewKey({ status: "CONFIRMED", paymentStatus: "VERIFIED", expiresAt: null }, now)).toBe("VERIFIED");
  });
});
