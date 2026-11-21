import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
    fetchRefund: vi.fn(),
    createRefund: vi.fn(),
}));

vi.mock("../../src/config/razorpay-client.js", () => ({
    default: () => ({
        refunds: {
            fetch: mocks.fetchRefund,
            create: mocks.createRefund,
        },
    }),
}));

import Payment from "../../src/modules/payments/payment.model.js";
import RefundReconciliation from "../../src/modules/refunds/refund-reconciliation.model.js";
import {
    claimNextInitiatedRefund,
} from "../../src/modules/refunds/refund-reconciliation.repository.js";
import {
    pollOneInitiatedRefund,
} from "../../src/modules/refunds/refund-status-polling.service.js";

let replicaSet;

const createInitiatedRefund = async ({
    paymentStatus = "PAID",
    nextAttemptAt = new Date(Date.now() - 1_000),
} = {}) => {
    const orderId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();

    const payment = await Payment.create({
        order: orderId,
        user: userId,
        amount: 1250,
        currency: "INR",
        method: "RAZORPAY",
        gateway: "RAZORPAY",
        status: paymentStatus,
        gatewayOrderId: `order_${new mongoose.Types.ObjectId()}`,
        gatewayPaymentId: "pay_gateway_123",
    });

    const task = await RefundReconciliation.create({
        payment: payment._id,
        order: orderId,
        gatewayPaymentId: "pay_gateway_123",
        amountPaise: 125000,
        currency: "INR",
        status: "REFUND_INITIATED",
        attempts: 1,
        nextAttemptAt,
        gatewayRefundId: "rfnd_gateway_123",
        lockedAt: null,
        lockToken: null,
    });

    return { payment, task };
};

const processedGatewayRefund = () => ({
    id: "rfnd_gateway_123",
    payment_id: "pay_gateway_123",
    amount: 125000,
    currency: "INR",
    status: "processed",
});

const deferred = () => {
    let resolve;
    const promise = new Promise((res) => {
        resolve = res;
    });
    return { promise, resolve };
};

describe("Refund status polling integration", () => {
    beforeAll(async () => {
        replicaSet = await MongoMemoryReplSet.create({
            replSet: { count: 1 },
        });

        await mongoose.connect(replicaSet.getUri());

        await Promise.all([
            Payment.init(),
            RefundReconciliation.init(),
        ]);
    }, 60_000);

    beforeEach(async () => {
        mocks.fetchRefund.mockReset();
        mocks.createRefund.mockReset();

        await Promise.all([
            Payment.deleteMany({}),
            RefundReconciliation.deleteMany({}),
        ]);
    });

    afterAll(async () => {
        await mongoose.disconnect();

        if (replicaSet) {
            await replicaSet.stop();
        }
    });

    it("reclaims an expired polling lease after a worker stops during the gateway request", async () => {
        const { payment, task } = await createInitiatedRefund({
            nextAttemptAt: new Date(Date.now() - 10 * 60_000),
        });

        const crashedWorkerClaimTime = new Date(Date.now() - 5 * 60_000);

        const abandonedClaim = await claimNextInitiatedRefund({
            now: crashedWorkerClaimTime,
        });

        expect(abandonedClaim).not.toBeNull();
        expect(abandonedClaim._id.toString()).toBe(task._id.toString());
        expect(abandonedClaim.lockToken).toBeTruthy();

        mocks.fetchRefund.mockResolvedValue(processedGatewayRefund());

        const pollTime = new Date();
        const result = await pollOneInitiatedRefund({ now: pollTime });

        const persistedTask = await RefundReconciliation.findById(task._id);
        const persistedPayment = await Payment.findById(payment._id);

        expect(result).toMatchObject({
            processed: true,
            status: "REFUNDED",
            paymentStatus: "REFUNDED",
        });

        expect(mocks.fetchRefund).toHaveBeenCalledTimes(1);
        expect(mocks.fetchRefund).toHaveBeenCalledWith("rfnd_gateway_123");

        // Polling is read-only with respect to Razorpay refund creation.
        expect(mocks.createRefund).not.toHaveBeenCalled();

        expect(persistedTask.status).toBe("REFUNDED");
        expect(persistedTask.lockToken).toBeNull();
        expect(persistedPayment.status).toBe("REFUNDED");
    });

    it("allows only one of two concurrent application workers to poll the same refund", async () => {
        const { payment, task } = await createInitiatedRefund();
        const fetchStarted = deferred();
        const allowGatewayResponse = deferred();

        mocks.fetchRefund.mockImplementation(async () => {
            fetchStarted.resolve();
            await allowGatewayResponse.promise;
            return processedGatewayRefund();
        });

        const now = new Date();

        const firstWorker = pollOneInitiatedRefund({ now });
        await fetchStarted.promise;

        // Worker A still owns the lease while waiting for Razorpay.
        const secondWorker = await pollOneInitiatedRefund({ now });

        expect(secondWorker).toEqual({
            processed: false,
            reason: "NO_DUE_REFUND",
        });
        expect(mocks.fetchRefund).toHaveBeenCalledTimes(1);

        allowGatewayResponse.resolve();

        const firstResult = await firstWorker;

        const persistedTask = await RefundReconciliation.findById(task._id);
        const persistedPayment = await Payment.findById(payment._id);

        expect(firstResult.status).toBe("REFUNDED");
        expect(persistedTask.status).toBe("REFUNDED");
        expect(persistedPayment.status).toBe("REFUNDED");
        expect(mocks.fetchRefund).toHaveBeenCalledTimes(1);
        expect(mocks.createRefund).not.toHaveBeenCalled();
    });

    it("moves the reconciliation task to MANUAL_REVIEW when the payment is no longer PAID", async () => {
        const { payment, task } = await createInitiatedRefund({
            paymentStatus: "FAILED",
        });

        mocks.fetchRefund.mockResolvedValue(processedGatewayRefund());

        const result = await pollOneInitiatedRefund({
            now: new Date(),
        });

        const persistedTask = await RefundReconciliation.findById(task._id);
        const persistedPayment = await Payment.findById(payment._id);

        expect(result).toMatchObject({
            processed: true,
            status: "MANUAL_REVIEW",
            reason: "MANUAL_REVIEW",
        });

        expect(persistedTask.status).toBe("MANUAL_REVIEW");
        expect(persistedTask.lastError).toMatch(/not in PAID state/i);
        expect(persistedTask.lockToken).toBeNull();
        expect(persistedPayment.status).toBe("FAILED");
        expect(persistedPayment.refundedAt).toBeUndefined();
    });
});