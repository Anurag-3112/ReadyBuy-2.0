import { beforeEach, describe, expect, it, vi } from "vitest";
import AppError from "../../src/shared/errors/AppError.js";

const mocks = vi.hoisted(() => ({
    claimNextRefundReconciliation: vi.fn(),
    markRefundInitiated: vi.fn(),
    scheduleRefundRetry: vi.fn(),
    razorpayRefund: vi.fn(),
}));

vi.mock("../../src/modules/refunds/refund-reconciliation.repository.js", () => ({
    claimNextRefundReconciliation: mocks.claimNextRefundReconciliation,
    markRefundInitiated: mocks.markRefundInitiated,
    scheduleRefundRetry: mocks.scheduleRefundRetry,
}));

vi.mock("../../src/config/razorpay-client.js", () => ({
    default: () => ({
        payments: {
            refund: mocks.razorpayRefund,
        },
    }),
}));

import { processOnePendingRefund } from "../../src/modules/refunds/refund-execution.service.js";

describe("Refund execution service", () => {
    const baseNow = new Date("2026-04-01T10:00:00.000Z");

    beforeEach(() => {
        vi.resetAllMocks();
    });

    it("returns NO_PENDING_REFUND when no eligible reconciliation task exists", async () => {
        mocks.claimNextRefundReconciliation.mockResolvedValue(null);

        const result = await processOnePendingRefund({ now: baseNow });

        expect(result).toEqual({
            processed: false,
            reason: "NO_PENDING_REFUND",
        });
        expect(mocks.razorpayRefund).not.toHaveBeenCalled();
    });

    it("initiates Razorpay refund and marks reconciliation REFUND_INITIATED", async () => {
        const task = {
            _id: { toString: () => "rec_1" },
            order: { toString: () => "ord_1" },
            payment: { toString: () => "pay_1" },
            gatewayPaymentId: "pay_rzp_123",
            amountPaise: 49900,
            lockToken: "lock_1",
            attempts: 1,
        };
        mocks.claimNextRefundReconciliation.mockResolvedValue(task);
        mocks.razorpayRefund.mockResolvedValue({ id: "rfnd_rzp_999" });
        mocks.markRefundInitiated.mockResolvedValue({
            _id: "rec_1",
            status: "REFUND_INITIATED",
            gatewayRefundId: "rfnd_rzp_999",
        });

        const result = await processOnePendingRefund({ now: baseNow });

        expect(mocks.razorpayRefund).toHaveBeenCalledWith("pay_rzp_123", {
            amount: 49900,
            speed: "normal",
            notes: {
                reconciliationId: "rec_1",
                orderId: "ord_1",
                paymentId: "pay_1",
            },
        });
        expect(mocks.markRefundInitiated).toHaveBeenCalledWith({
            reconciliationId: task._id,
            lockToken: "lock_1",
            gatewayRefundId: "rfnd_rzp_999",
        });
        expect(result).toEqual({
            processed: true,
            status: "REFUND_INITIATED",
            gatewayRefundId: "rfnd_rzp_999",
        });
    });

    it("throws 409 if the lock is lost after calling Razorpay", async () => {
        mocks.claimNextRefundReconciliation.mockResolvedValue({
            _id: "rec_1",
            order: "ord_1",
            payment: "pay_1",
            gatewayPaymentId: "pay_rzp_123",
            amountPaise: 5000,
            lockToken: "lock_1",
            attempts: 1,
        });
        mocks.razorpayRefund.mockResolvedValue({ id: "rfnd_1" });
        mocks.markRefundInitiated.mockResolvedValue(null);

        await expect(processOnePendingRefund({ now: baseNow })).rejects.toThrow(
            AppError
        );
        expect(mocks.scheduleRefundRetry).not.toHaveBeenCalled();
    });

    it("schedules exponential backoff retry when Razorpay refund fails", async () => {
        const task = {
            _id: "rec_2",
            order: "ord_2",
            payment: "pay_2",
            gatewayPaymentId: "pay_rzp_456",
            amountPaise: 12000,
            lockToken: "lock_2",
            attempts: 3,
        };
        mocks.claimNextRefundReconciliation.mockResolvedValue(task);
        mocks.razorpayRefund.mockRejectedValue({
            error: { description: "Gateway temporarily unavailable" },
        });
        const expectedNextAttemptAt = new Date(baseNow.getTime() + 120_000);
        mocks.scheduleRefundRetry.mockResolvedValue({
            status: "RETRY_PENDING",
            nextAttemptAt: expectedNextAttemptAt,
        });

        const result = await processOnePendingRefund({ now: baseNow });

        expect(mocks.scheduleRefundRetry).toHaveBeenCalledWith({
            reconciliationId: "rec_2",
            lockToken: "lock_2",
            nextAttemptAt: expectedNextAttemptAt,
            error: "Gateway temporarily unavailable",
        });
        expect(result).toEqual({
            processed: true,
            status: "RETRY_PENDING",
            reason: "RETRY_SCHEDULED",
            nextAttemptAt: expectedNextAttemptAt,
        });
    });

    it("schedules retry if Razorpay response omits refund id", async () => {
        const task = {
            _id: "rec_3",
            order: "ord_3",
            payment: "pay_3",
            gatewayPaymentId: "pay_rzp_789",
            amountPaise: 9000,
            lockToken: "lock_3",
            attempts: 1,
        };
        mocks.claimNextRefundReconciliation.mockResolvedValue(task);
        mocks.razorpayRefund.mockResolvedValue({});
        const expectedNextAttemptAt = new Date(baseNow.getTime() + 30_000);
        mocks.scheduleRefundRetry.mockResolvedValue({
            status: "RETRY_PENDING",
            nextAttemptAt: expectedNextAttemptAt,
        });

        const result = await processOnePendingRefund({ now: baseNow });

        expect(mocks.scheduleRefundRetry).toHaveBeenCalledWith({
            reconciliationId: "rec_3",
            lockToken: "lock_3",
            nextAttemptAt: expectedNextAttemptAt,
            error: "Razorpay refund response is missing refund ID",
        });
        expect(result.reason).toBe("RETRY_SCHEDULED");
    });
});
