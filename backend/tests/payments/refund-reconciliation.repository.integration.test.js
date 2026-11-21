
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import RefundReconciliation from "../../src/modules/refunds/refund-reconciliation.model.js";
import {
    claimNextRefundReconciliation,
    createRefundReconciliation,
} from "../../src/modules/refunds/refund-reconciliation.repository.js";
import {
    claimNextRefundReconciliation,
    createRefundReconciliation,
    markRefundInitiated,
    scheduleRefundRetry,
} from "../../src/modules/refunds/refund-reconciliation.repository.js";
import {
    claimNextRefundReconciliation,
    claimStaleRefundReconciliation,
    createRefundReconciliation,
    markRefundInitiated,
    scheduleRefundRetry,
} from "../../src/modules/refunds/refund-reconciliation.repository.js";

describe("Refund reconciliation repository integration tests", () => {
    let replicaSet;

    const paymentId = () => new mongoose.Types.ObjectId();
    const orderId = () => new mongoose.Types.ObjectId();

    const createTask = async (overrides = {}) => {
        return createRefundReconciliation({
            payment: paymentId(),
            order: orderId(),
            gatewayPaymentId: `pay_${new mongoose.Types.ObjectId()}`,
            amountPaise: 100000,
            currency: "INR",
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: new Date(Date.now() - 1000),
            ...overrides,
        });
    };

    beforeAll(async () => {
        replicaSet = await MongoMemoryReplSet.create({
            replSet: {
                count: 1,
            },
        });

        await mongoose.connect(replicaSet.getUri());
    });

    beforeEach(async () => {
        await RefundReconciliation.deleteMany({});
    });

    afterAll(async () => {
        await mongoose.disconnect();
        await replicaSet.stop();
    });

    it("claims a pending refund task", async () => {
        await createTask();

        const now = new Date();

        const claimed = await claimNextRefundReconciliation({ now });

        expect(claimed).not.toBeNull();
        expect(claimed.status).toBe("PROCESSING");
        expect(claimed.attempts).toBe(1);
        expect(claimed.lockToken).toBeTruthy();
        expect(claimed.lockedAt.getTime()).toBe(now.getTime());
    });

    it("claims a due retry task", async () => {
        await createTask({
            status: "RETRY_PENDING",
            attempts: 2,
        });

        const claimed = await claimNextRefundReconciliation();

        expect(claimed).not.toBeNull();
        expect(claimed.status).toBe("PROCESSING");
        expect(claimed.attempts).toBe(3);
    });

    it("does not claim a task whose retry time is in the future", async () => {
        await createTask({
            status: "RETRY_PENDING",
            nextAttemptAt: new Date(Date.now() + 60000),
        });

        const claimed = await claimNextRefundReconciliation();

        expect(claimed).toBeNull();
    });

    it("returns null when no eligible task exists", async () => {
        const claimed = await claimNextRefundReconciliation();

        expect(claimed).toBeNull();
    });

    it("allows only one worker to claim a task when workers compete", async () => {
        await createTask();

        const results = await Promise.all([
            claimNextRefundReconciliation(),
            claimNextRefundReconciliation(),
        ]);

        const successfulClaims = results.filter(Boolean);

        expect(successfulClaims).toHaveLength(1);
        expect(successfulClaims[0].status).toBe("PROCESSING");
        expect(successfulClaims[0].attempts).toBe(1);

        const storedTasks = await RefundReconciliation.find({});

        expect(storedTasks).toHaveLength(1);
        expect(storedTasks[0].attempts).toBe(1);
    });

    it("assigns unique lock tokens to different claimed tasks", async () => {
        await createTask();
        await createTask();

        const first = await claimNextRefundReconciliation();
        const second = await claimNextRefundReconciliation();

        expect(first).not.toBeNull();
        expect(second).not.toBeNull();
        expect(first._id.toString()).not.toBe(second._id.toString());
        expect(first.lockToken).not.toBe(second.lockToken);
    });

    it("allows the current lock owner to mark a refund initiated", async () => {
        await createTask();

        const claimed = await claimNextRefundReconciliation();

        const updated = await markRefundInitiated({
            reconciliationId: claimed._id,
            lockToken: claimed.lockToken,
            gatewayRefundId: "rfnd_test_123",
        });

        expect(updated.status).toBe("REFUND_INITIATED");
        expect(updated.gatewayRefundId).toBe("rfnd_test_123");
        expect(updated.lockToken).toBeNull();
    });

    it("rejects an update from a worker with an old lock token", async () => {
        await createTask();

        const claimed = await claimNextRefundReconciliation();

        const updated = await markRefundInitiated({
            reconciliationId: claimed._id,
            lockToken: "stale-worker-token",
            gatewayRefundId: "rfnd_wrong",
        });

        expect(updated).toBeNull();

        const stored = await RefundReconciliation.findById(claimed._id);

        expect(stored.status).toBe("PROCESSING");
        expect(stored.gatewayRefundId).toBeUndefined();
        expect(stored.lockToken).toBe(claimed.lockToken);
    });

    it("allows the current lock owner to schedule a retry", async () => {
        await createTask();

        const claimed = await claimNextRefundReconciliation();
        const nextAttemptAt = new Date(Date.now() + 60000);

        const updated = await scheduleRefundRetry({
            reconciliationId: claimed._id,
            lockToken: claimed.lockToken,
            nextAttemptAt,
            error: "Temporary gateway failure",
        });

        expect(updated.status).toBe("RETRY_PENDING");
        expect(updated.lastError).toBe("Temporary gateway failure");
        expect(updated.lockToken).toBeNull();
    });

    it("recovers a task with an expired processing lease", async () => {
        const oldLockTime = new Date(Date.now() - 120000);

        const task = await createTask({
            status: "PROCESSING",
            lockedAt: oldLockTime,
            lockToken: "old-worker-token",
            attempts: 1,
        });

        const recovered = await claimStaleRefundReconciliation({
            now: new Date(),
            leaseDurationMs: 60000,
        });

        expect(recovered).not.toBeNull();
        expect(recovered._id.toString()).toBe(task._id.toString());
        expect(recovered.status).toBe("RECONCILIATION_REQUIRED");
        expect(recovered.lockToken).toBeTruthy();
        expect(recovered.lockToken).not.toBe("old-worker-token");
        expect(recovered.attempts).toBe(1);
    });

    it("does not recover a task with an active lease", async () => {
        await createTask({
            status: "PROCESSING",
            lockedAt: new Date(),
            lockToken: "active-worker-token",
        });

        const recovered = await claimStaleRefundReconciliation({
            now: new Date(),
            leaseDurationMs: 60000,
        });

        expect(recovered).toBeNull();
    });

    it("does not recover a processing task without a lock timestamp", async () => {
        await createTask({
            status: "PROCESSING",
            lockedAt: null,
            lockToken: "worker-token",
        });

        const recovered = await claimStaleRefundReconciliation();

        expect(recovered).toBeNull();
    });

    it("prevents the previous worker from updating a recovered task", async () => {
        const task = await createTask({
            status: "PROCESSING",
            lockedAt: new Date(Date.now() - 120000),
            lockToken: "old-worker-token",
        });

        const recovered = await claimStaleRefundReconciliation({
            now: new Date(),
            leaseDurationMs: 60000,
        });

        const result = await markRefundInitiated({
            reconciliationId: task._id,
            lockToken: "old-worker-token",
            gatewayRefundId: "rfnd_wrong",
        });

        expect(recovered).not.toBeNull();
        expect(result).toBeNull();

        const stored = await RefundReconciliation.findById(task._id);

        expect(stored.status).toBe("RECONCILIATION_REQUIRED");
        expect(stored.gatewayRefundId).toBeUndefined();
        expect(stored.lockToken).toBe(recovered.lockToken);
    });

    it("does not let normal refund claiming pick up a recovery task", async () => {
        await createTask({
            status: "RECONCILIATION_REQUIRED",
            lockedAt: new Date(),
            lockToken: "recovery-worker-token",
        });

        const claimed = await claimNextRefundReconciliation();

        expect(claimed).toBeNull();
    });

});
