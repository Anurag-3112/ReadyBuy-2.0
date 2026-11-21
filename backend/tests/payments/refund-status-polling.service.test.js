import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getRazorpayClient: vi.fn(),
    claimNextInitiatedRefund: vi.fn(),
    scheduleRefundStatusPoll: vi.fn(),
    markRefundStatusManualReview: vi.fn(),
    markRefundAsCompleted: vi.fn(),
    markPaymentAsRefunded: vi.fn(),
    refundsFetch: vi.fn(),
    refundsCreate: vi.fn(),
}));

vi.mock("../../src/config/razorpay-client.js", () => ({
    default: mocks.getRazorpayClient,
}));

vi.mock("../../src/modules/refunds/refund-reconciliation.repository.js", () => ({
    claimNextInitiatedRefund: mocks.claimNextInitiatedRefund,
    scheduleRefundStatusPoll: mocks.scheduleRefundStatusPoll,
    markRefundStatusManualReview: mocks.markRefundStatusManualReview,
    markRefundAsCompleted: mocks.markRefundAsCompleted,
}));

vi.mock("../../src/modules/payments/payment.repository.js", () => ({
    markPaymentAsRefunded: mocks.markPaymentAsRefunded,
}));

import { pollOneInitiatedRefund } from "../../src/modules/refunds/refund-status-polling.service.js";

const taskId = "507f1f77bcf86cd799439099";
const paymentId = "507f1f77bcf86cd799439088";
const now = new Date("2026-11-01T12:00:00.000Z");
const nextPollAt = new Date(now.getTime() + 60_000);

const taskFixture = (overrides = {}) => ({
    _id: taskId,
    payment: paymentId,
    gatewayPaymentId: "pay_test_123",
    gatewayRefundId: "rfnd_test_123",
    amountPaise: 100000,
    currency: "INR",
    status: "REFUND_INITIATED",
    lockToken: "poll-lock-123",
    ...overrides,
});

const refundFixture = (overrides = {}) => ({
    id: "rfnd_test_123",
    payment_id: "pay_test_123",
    amount: 100000,
    currency: "INR",
    status: "processed",
    ...overrides,
});

describe("Refund status polling service", () => {
    let session;
    let withTransaction;
    let endSession;

    beforeEach(() => {
        vi.resetAllMocks();

        session = { id: "mongo-session-test" };
        withTransaction = vi.fn(async (callback) => callback());
        endSession = vi.fn().mockResolvedValue(undefined);

        vi.spyOn(mongoose, "startSession").mockResolvedValue({
            ...session,
            withTransaction,
            endSession,
        });

        mocks.getRazorpayClient.mockReturnValue({
            refunds: {
                fetch: mocks.refundsFetch,
                create: mocks.refundsCreate,
            },
        });
        mocks.claimNextInitiatedRefund.mockResolvedValue(taskFixture());
        mocks.scheduleRefundStatusPoll.mockResolvedValue({
            status: "REFUND_INITIATED",
            nextAttemptAt: nextPollAt,
        });
        mocks.markRefundStatusManualReview.mockResolvedValue({
            status: "MANUAL_REVIEW",
        });
        mocks.markRefundAsCompleted.mockResolvedValue({
            status: "REFUNDED",
        });
        mocks.markPaymentAsRefunded.mockResolvedValue({
            status: "REFUNDED",
        });
        mocks.refundsFetch.mockResolvedValue(refundFixture());
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("does not call Razorpay when no refund task is due", async () => {
        mocks.claimNextInitiatedRefund.mockResolvedValue(null);

        const result = await pollOneInitiatedRefund({ now });

        expect(result).toEqual({
            processed: false,
            reason: "NO_DUE_REFUND",
        });
        expect(mocks.getRazorpayClient).not.toHaveBeenCalled();
        expect(mocks.refundsFetch).not.toHaveBeenCalled();
        expect(mocks.refundsCreate).not.toHaveBeenCalled();
    });

    it("schedules another poll and clears the lock when Razorpay returns pending", async () => {
        mocks.refundsFetch.mockResolvedValue(refundFixture({ status: "pending" }));

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.scheduleRefundStatusPoll).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            nextAttemptAt: nextPollAt,
        });
        expect(result).toMatchObject({
            processed: true,
            status: "REFUND_INITIATED",
            reason: "REFUND_PENDING",
            nextAttemptAt: nextPollAt,
        });
        expect(mocks.markRefundAsCompleted).not.toHaveBeenCalled();
        expect(mocks.markPaymentAsRefunded).not.toHaveBeenCalled();
    });

    it("marks both records REFUNDED when Razorpay returns processed", async () => {
        const result = await pollOneInitiatedRefund({ now });

        expect(mongoose.startSession).toHaveBeenCalledOnce();
        expect(mocks.markRefundAsCompleted).toHaveBeenCalledWith(
            expect.objectContaining({
                reconciliationId: taskId,
                lockToken: "poll-lock-123",
                session: expect.objectContaining(session),
            })
        );
        expect(mocks.markPaymentAsRefunded).toHaveBeenCalledWith(
            expect.objectContaining({
                paymentId,
                session: expect.objectContaining(session),
            })
        );
        expect(result).toMatchObject({
            processed: true,
            status: "REFUNDED",
            paymentStatus: "REFUNDED",
            gatewayRefundId: "rfnd_test_123",
        });
        expect(endSession).toHaveBeenCalledOnce();
    });

    it("moves reconciliation to MANUAL_REVIEW when Razorpay returns failed", async () => {
        mocks.refundsFetch.mockResolvedValue(refundFixture({ status: "failed" }));

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.markRefundStatusManualReview).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            error: "Razorpay reports that the refund failed; manual review is required",
        });
        expect(result).toMatchObject({
            processed: true,
            status: "MANUAL_REVIEW",
            reason: "MANUAL_REVIEW",
        });
        expect(mocks.markRefundAsCompleted).not.toHaveBeenCalled();
        expect(mocks.markPaymentAsRefunded).not.toHaveBeenCalled();
    });

    it("moves reconciliation to MANUAL_REVIEW for an unknown Razorpay status", async () => {
        mocks.refundsFetch.mockResolvedValue(
            refundFixture({ status: "queued_for_something_unknown" })
        );

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.markRefundStatusManualReview).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            error: "Unrecognized Razorpay refund status: queued_for_something_unknown",
        });
        expect(result.reason).toBe("MANUAL_REVIEW");
    });

    it.each([
        ["refund ID", { id: "rfnd_different" }],
        ["payment ID", { payment_id: "pay_different" }],
    ])("moves reconciliation to MANUAL_REVIEW when the %s does not match", async (_field, override) => {
        mocks.refundsFetch.mockResolvedValue(refundFixture(override));

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.markRefundStatusManualReview).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            error: "Razorpay refund details do not match the reconciliation task",
        });
        expect(result.reason).toBe("MANUAL_REVIEW");
        expect(mocks.markRefundAsCompleted).not.toHaveBeenCalled();
        expect(mocks.markPaymentAsRefunded).not.toHaveBeenCalled();
    });

    it.each([
        ["amount", { amount: 99999 }],
        ["currency", { currency: "USD" }],
    ])("moves reconciliation to MANUAL_REVIEW when the refund %s does not match", async (_field, override) => {
        mocks.refundsFetch.mockResolvedValue(refundFixture(override));

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.markRefundStatusManualReview).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            error: "Razorpay refund details do not match the reconciliation task",
        });
        expect(result.reason).toBe("MANUAL_REVIEW");
    });

    it("schedules another poll after a gateway lookup failure and never creates a refund", async () => {
        mocks.refundsFetch.mockRejectedValue(new Error("Razorpay unavailable"));

        const result = await pollOneInitiatedRefund({ now });

        expect(mocks.scheduleRefundStatusPoll).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "poll-lock-123",
            nextAttemptAt: nextPollAt,
        });
        expect(result).toMatchObject({
            processed: true,
            status: "REFUND_INITIATED",
            reason: "GATEWAY_LOOKUP_FAILED",
        });
        expect(mocks.refundsCreate).not.toHaveBeenCalled();
        expect(mocks.markRefundAsCompleted).not.toHaveBeenCalled();
        expect(mocks.markPaymentAsRefunded).not.toHaveBeenCalled();
    });

    it("aborts the transaction when the reconciliation lock is lost after updating payment", async () => {
        mocks.markRefundAsCompleted.mockResolvedValue(null);

        await expect(pollOneInitiatedRefund({ now }))
            .rejects.toThrow("Refund polling lock was lost");

        // Payment is attempted first in the transaction.
        expect(mocks.markPaymentAsRefunded).toHaveBeenCalledOnce();

        // Reconciliation completion fails because the lock was lost.
        expect(mocks.markRefundAsCompleted).toHaveBeenCalledOnce();

        // Both operations receive the same transaction session.
        const paymentCall = mocks.markPaymentAsRefunded.mock.calls[0][0];
        const reconciliationCall = mocks.markRefundAsCompleted.mock.calls[0][0];

        expect(paymentCall.session).toBe(reconciliationCall.session);

        expect(endSession).toHaveBeenCalledOnce();
    });

    it("aborts the transaction when updating the payment fails", async () => {
        mocks.markPaymentAsRefunded.mockRejectedValue(
            new Error("Payment update failed")
        );

        await expect(pollOneInitiatedRefund({ now }))
            .rejects.toThrow("Payment update failed");

        expect(mocks.markPaymentAsRefunded).toHaveBeenCalledOnce();

        // Payment update failed, so reconciliation must not be completed.
        expect(mocks.markRefundAsCompleted).not.toHaveBeenCalled();

        expect(endSession).toHaveBeenCalledOnce();
    });
});
