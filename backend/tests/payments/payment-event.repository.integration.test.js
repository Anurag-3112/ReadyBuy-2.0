
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from "vitest";

import PaymentEvent from "../../src/modules/payments/payment-event.model.js";

import {
    claimEvent,
    markEventProcessed,
    markEventFailed,
} from "../../src/modules/payments/payment-event.repository.js";

describe("Payment event repository integration tests", () => {
    let replicaSet;

    beforeAll(async () => {
        replicaSet = await MongoMemoryReplSet.create({
            replSet: {
                count: 1,
            },
        });

        await mongoose.connect(replicaSet.getUri());

        await PaymentEvent.init();
    });

    beforeEach(async () => {
        await PaymentEvent.deleteMany({});
    });

    afterAll(async () => {
        await mongoose.disconnect();
        await replicaSet.stop();
    });

    it("creates and claims a new webhook event", async () => {
        const now = new Date();

        const result = await claimEvent({
            eventId: "event-new-1",
            event: "payment.captured",
            now,
        });

        expect(result.status).toBe("CLAIMED");
        expect(result.lockToken).toBeTruthy();
        expect(result.event.processing).toBe(true);
        expect(result.event.processed).toBe(false);
        expect(result.event.attempts).toBe(1);
        expect(result.event.lockToken).toBe(result.lockToken);
        expect(result.event.lockedAt.getTime()).toBe(now.getTime());
    });

    it("allows only one request to claim a new event during concurrent delivery", async () => {
        const results = await Promise.all([
            claimEvent({
                eventId: "event-concurrent-1",
                event: "payment.captured",
            }),
            claimEvent({
                eventId: "event-concurrent-1",
                event: "payment.captured",
            }),
        ]);

        const claimed = results.filter(
            (result) => result.status === "CLAIMED"
        );

        const inProgress = results.filter(
            (result) => result.status === "IN_PROGRESS"
        );

        expect(claimed).toHaveLength(1);
        expect(inProgress).toHaveLength(1);

        expect(claimed[0].lockToken).toBeTruthy();

        const storedEvents = await PaymentEvent.find({
            eventId: "event-concurrent-1",
        });

        expect(storedEvents).toHaveLength(1);
        expect(storedEvents[0].attempts).toBe(1);
        expect(storedEvents[0].processing).toBe(true);
    });

    it("returns IN_PROGRESS when another request owns an active lease", async () => {
        const first = await claimEvent({
            eventId: "event-active-1",
            event: "payment.captured",
        });

        const second = await claimEvent({
            eventId: "event-active-1",
            event: "payment.captured",
        });

        expect(first.status).toBe("CLAIMED");
        expect(second.status).toBe("IN_PROGRESS");
        expect(second.lockToken).toBeUndefined();
        expect(second.event.lockToken).toBe(first.lockToken);
    });

    it("returns ALREADY_PROCESSED for a completed event", async () => {
        const claimed = await claimEvent({
            eventId: "event-completed-1",
            event: "payment.captured",
        });

        await markEventProcessed({
            eventId: "event-completed-1",
            lockToken: claimed.lockToken,
        });

        const duplicate = await claimEvent({
            eventId: "event-completed-1",
            event: "payment.captured",
        });

        expect(duplicate.status).toBe("ALREADY_PROCESSED");
        expect(duplicate.event.processed).toBe(true);
        expect(duplicate.event.processing).toBe(false);
    });

    it("allows a failed event to be claimed again", async () => {
        const first = await claimEvent({
            eventId: "event-retry-1",
            event: "payment.captured",
        });

        await markEventFailed({
            eventId: "event-retry-1",
            lockToken: first.lockToken,
            error: new Error("Temporary database failure"),
        });

        const second = await claimEvent({
            eventId: "event-retry-1",
            event: "payment.captured",
        });

        expect(second.status).toBe("CLAIMED");
        expect(second.lockToken).toBeTruthy();
        expect(second.lockToken).not.toBe(first.lockToken);
        expect(second.event.attempts).toBe(2);
        expect(second.event.processing).toBe(true);
        expect(second.event.error).toBeNull();
    });

    it("reclaims an event after its processing lease expires", async () => {
        const oldTime = new Date(Date.now() - 120_000);

        await PaymentEvent.create({
            eventId: "event-expired-1",
            event: "payment.captured",
            processed: false,
            processing: true,
            lockedAt: oldTime,
            lockToken: "old-lock-token",
            attempts: 1,
        });

        const now = new Date();

        const recovered = await claimEvent({
            eventId: "event-expired-1",
            event: "payment.captured",
            now,
            leaseDurationMs: 60_000,
        });

        expect(recovered.status).toBe("CLAIMED");
        expect(recovered.lockToken).not.toBe("old-lock-token");
        expect(recovered.event.lockToken).toBe(recovered.lockToken);
        expect(recovered.event.attempts).toBe(2);
        expect(recovered.event.lockedAt.getTime()).toBe(now.getTime());
    });

    it("does not reclaim an event with an active lease", async () => {
        const now = new Date();

        await PaymentEvent.create({
            eventId: "event-active-2",
            event: "payment.captured",
            processed: false,
            processing: true,
            lockedAt: now,
            lockToken: "active-lock-token",
            attempts: 1,
        });

        const result = await claimEvent({
            eventId: "event-active-2",
            event: "payment.captured",
            now,
            leaseDurationMs: 60_000,
        });

        expect(result.status).toBe("IN_PROGRESS");
        expect(result.event.lockToken).toBe("active-lock-token");
    });

    it("does not reclaim an unprocessed event with no active processing lease", async () => {
        await PaymentEvent.create({
            eventId: "event-unlocked-1",
            event: "payment.captured",
            processed: false,
            processing: false,
            lockedAt: null,
            lockToken: null,
            attempts: 1,
        });

        const result = await claimEvent({
            eventId: "event-unlocked-1",
            event: "payment.captured",
        });

        expect(result.status).toBe("CLAIMED");
        expect(result.event.attempts).toBe(2);
    });

    it("allows only the current lock owner to mark an event processed", async () => {
        const claimed = await claimEvent({
            eventId: "event-lock-owner-1",
            event: "payment.captured",
        });

        const rejected = await markEventProcessed({
            eventId: "event-lock-owner-1",
            lockToken: "wrong-lock-token",
        });

        expect(rejected).toBeNull();

        const completed = await markEventProcessed({
            eventId: "event-lock-owner-1",
            lockToken: claimed.lockToken,
        });

        expect(completed.processed).toBe(true);
        expect(completed.processing).toBe(false);
        expect(completed.lockToken).toBeNull();
        expect(completed.lockedAt).toBeNull();
        expect(completed.processedAt).toBeInstanceOf(Date);
    });

    it("allows only the current lock owner to mark an event failed", async () => {
        const claimed = await claimEvent({
            eventId: "event-lock-owner-2",
            event: "payment.captured",
        });

        const rejected = await markEventFailed({
            eventId: "event-lock-owner-2",
            lockToken: "wrong-lock-token",
            error: new Error("Wrong worker"),
        });

        expect(rejected).toBeNull();

        const failed = await markEventFailed({
            eventId: "event-lock-owner-2",
            lockToken: claimed.lockToken,
            error: new Error("Temporary failure"),
        });

        expect(failed.processed).toBe(false);
        expect(failed.processing).toBe(false);
        expect(failed.lockToken).toBeNull();
        expect(failed.error).toBe("Temporary failure");
    });

    it("prevents an old worker from completing an event after lease recovery", async () => {
        const oldTime = new Date(Date.now() - 120_000);

        await PaymentEvent.create({
            eventId: "event-old-worker-1",
            event: "payment.captured",
            processed: false,
            processing: true,
            lockedAt: oldTime,
            lockToken: "old-worker-token",
            attempts: 1,
        });

        const recovered = await claimEvent({
            eventId: "event-old-worker-1",
            event: "payment.captured",
            now: new Date(),
            leaseDurationMs: 60_000,
        });

        const oldWorkerUpdate = await markEventProcessed({
            eventId: "event-old-worker-1",
            lockToken: "old-worker-token",
        });

        expect(recovered.status).toBe("CLAIMED");
        expect(oldWorkerUpdate).toBeNull();

        const stored = await PaymentEvent.findOne({
            eventId: "event-old-worker-1",
        });

        expect(stored.processed).toBe(false);
        expect(stored.processing).toBe(true);
        expect(stored.lockToken).toBe(recovered.lockToken);
    });

    it("does not allow a failed old worker to release a newer worker's lease", async () => {
        const oldTime = new Date(Date.now() - 120_000);

        await PaymentEvent.create({
            eventId: "event-old-worker-2",
            event: "payment.captured",
            processed: false,
            processing: true,
            lockedAt: oldTime,
            lockToken: "old-worker-token",
            attempts: 1,
        });

        const recovered = await claimEvent({
            eventId: "event-old-worker-2",
            event: "payment.captured",
            now: new Date(),
            leaseDurationMs: 60_000,
        });

        const oldWorkerUpdate = await markEventFailed({
            eventId: "event-old-worker-2",
            lockToken: "old-worker-token",
            error: new Error("Old worker failed"),
        });

        expect(oldWorkerUpdate).toBeNull();

        const stored = await PaymentEvent.findOne({
            eventId: "event-old-worker-2",
        });

        expect(stored.processing).toBe(true);
        expect(stored.lockToken).toBe(recovered.lockToken);
        expect(stored.error).toBeNull();
    });
});
