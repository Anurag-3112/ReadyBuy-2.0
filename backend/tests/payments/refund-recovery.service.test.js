
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getRazorpayClient: vi.fn(),
    claimStaleRefundReconciliation: vi.fn(),
    markReconciledRefundInitiated: vi.fn(),
    markRefundManualReview: vi.fn(),
    refundsAll: vi.fn(),
}));

vi.mock("../../src/config/razorpay-client.js", () => ({
    default: mocks.getRazorpayClient,
}));

vi.mock("../../src/modules/refunds/refund-reconciliation.repository.js", () => ({
    claimStaleRefundReconciliation:
        mocks.claimStaleRefundReconciliation,
    markReconciledRefundInitiated:
        mocks.markReconciledRefundInitiated,
    markRefundManualReview:
        mocks.markRefundManualReview,
}));

import {
    reconcileOneStaleRefund,
} from "../../src/modules/refunds/refund-reconciliation.service";

const taskId = "507f1f77bcf86cd799439099";

const taskFixture = (overrides = {}) => ({
    _id: {
        toString: () => taskId,
    },
    gatewayPaymentId: "pay_test_123",
    amountPaise: 100000,
    currency: "INR",
    status: "RECONCILIATION_REQUIRED",
    lockToken: "recovery-lock-123",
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

describe("Refund recovery service", () => {
    beforeEach(() => {
        vi.resetAllMocks();

        mocks.getRazorpayClient.mockReturnValue({
            refunds: {
                all: mocks.refundsAll,
            },
        });

        mocks.claimStaleRefundReconciliation.mockResolvedValue(
            taskFixture()
        );

        mocks.markReconciledRefundInitiated.mockResolvedValue({
            status: "REFUND_INITIATED",
            gatewayRefundId: "rfnd_test_123",
        });

        mocks.markRefundManualReview.mockResolvedValue({
            status: "MANUAL_REVIEW",
        });

        mocks.refundsAll.mockResolvedValue({
            items: [refundFixture()],
        });
    });

    it("does not call Razorpay when no stale task exists", async () => {
        mocks.claimStaleRefundReconciliation.mockResolvedValue(null);

        const result = await reconcileOneStaleRefund();

        expect(result).toEqual({
            processed: false,
            reason: "NO_STALE_TASK",
        });

        expect(mocks.getRazorpayClient).not.toHaveBeenCalled();
        expect(mocks.refundsAll).not.toHaveBeenCalled();
    });

    it("matches a refund and marks the task REFUND_INITIATED", async () => {
        const result = await reconcileOneStaleRefund();

        expect(mocks.refundsAll).toHaveBeenCalledWith({
            payment_id: "pay_test_123",
            count: 100,
        });

        expect(mocks.markReconciledRefundInitiated).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "recovery-lock-123",
            gatewayRefundId: "rfnd_test_123",
        });

        expect(result.reconciled).toBe(true);
        expect(result.status).toBe("REFUND_INITIATED");
    });

    it("does not match a refund with the wrong amount", async () => {
        mocks.refundsAll.mockResolvedValue({
            items: [
                refundFixture({
                    amount: 50000,
                }),
            ],
        });

        const result = await reconcileOneStaleRefund();

        expect(mocks.markReconciledRefundInitiated)
            .not.toHaveBeenCalled();

        expect(mocks.markRefundManualReview)
            .not.toHaveBeenCalled();

        expect(result.reason).toBe("NO_MATCH_FOUND");
    });

    it("does not match a refund with the wrong currency", async () => {
        mocks.refundsAll.mockResolvedValue({
            items: [
                refundFixture({
                    currency: "USD",
                }),
            ],
        });

        const result = await reconcileOneStaleRefund();

        expect(mocks.markReconciledRefundInitiated)
            .not.toHaveBeenCalled();

        expect(result.reason).toBe("NO_MATCH_FOUND");
    });

    it("moves multiple matching refunds to MANUAL_REVIEW", async () => {
        mocks.refundsAll.mockResolvedValue({
            items: [
                refundFixture({
                    id: "rfnd_1",
                }),
                refundFixture({
                    id: "rfnd_2",
                }),
            ],
        });

        const result = await reconcileOneStaleRefund();

        expect(mocks.markRefundManualReview).toHaveBeenCalledWith({
            reconciliationId: taskId,
            lockToken: "recovery-lock-123",
            error: expect.stringContaining("Multiple Razorpay refunds"),
        });

        expect(result.reason).toBe("MULTIPLE_MATCHES");
        expect(result.status).toBe("MANUAL_REVIEW");
    });

    it("does not initiate another refund when Razorpay lookup fails", async () => {
        mocks.refundsAll.mockRejectedValue(
            new Error("Razorpay unavailable")
        );

        const result = await reconcileOneStaleRefund();

        expect(result.reason).toBe("GATEWAY_LOOKUP_FAILED");

        expect(mocks.markReconciledRefundInitiated)
            .not.toHaveBeenCalled();

        expect(mocks.markRefundManualReview)
            .not.toHaveBeenCalled();
    });

    it("keeps the task in reconciliation when no refund is found", async () => {
        mocks.refundsAll.mockResolvedValue({
            items: [],
        });

        const result = await reconcileOneStaleRefund();

        expect(result.reason).toBe("NO_MATCH_FOUND");
        expect(mocks.markReconciledRefundInitiated)
            .not.toHaveBeenCalled();

        expect(mocks.markRefundManualReview)
            .not.toHaveBeenCalled();
    });

    it("rejects when the recovery worker has lost its lock", async () => {
        mocks.markReconciledRefundInitiated.mockResolvedValue(null);

        await expect(
            reconcileOneStaleRefund()
        ).rejects.toThrow("Refund reconciliation lock was lost");
    });
});
