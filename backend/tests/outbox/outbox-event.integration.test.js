
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from "vitest";

import mongoose from "mongoose";
import OutboxEvent from "../../src/modules/outbox/outbox-event.model.js";

import {
    claimNextOutboxEvent,
    markOutboxEventPublished,
    markOutboxEventFailed,
} from "../../src/modules/outbox/outbox-event.repository.js";

import {
    connectTestDatabase,
    clearDatabase,
    disconnectDatabase,
} from "../setup/test-db.js";

const createPendingEvent = async (overrides = {}) => {
    return OutboxEvent.create({
        eventId: `order.confirmed:${new mongoose.Types.ObjectId()}`,
        eventType: "ORDER_CONFIRMED",
        aggregateType: "Order",
        aggregateId: new mongoose.Types.ObjectId().toString(),
        payload: {
            orderId: new mongoose.Types.ObjectId().toString(),
            items: [],
        },
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: new Date(Date.now() - 1000),
        ...overrides,
    });
};

describe("Outbox repository integration tests", () => {
    beforeAll(async () => {
        await connectTestDatabase();

        // Ensure indexes, including the unique eventId index, exist.
        await OutboxEvent.init();
    });

    beforeEach(async () => {
        await clearDatabase();
    });

    afterAll(async () => {
        await disconnectDatabase();
    });

    it("allows only one worker to claim a single eligible event", async () => {
        const event = await createPendingEvent();

        const [workerA, workerB] = await Promise.all([
            claimNextOutboxEvent(),
            claimNextOutboxEvent(),
        ]);

        const claimedEvents = [workerA, workerB].filter(Boolean);

        expect(claimedEvents).toHaveLength(1);
        expect(claimedEvents[0].eventId).toBe(event.eventId);

        const persisted = await OutboxEvent.findById(event._id);

        expect(persisted.status).toBe("PROCESSING");
        expect(persisted.attempts).toBe(1);
        expect(persisted.lockToken).toBe(claimedEvents[0].lockToken);
        expect(persisted.lockToken).toEqual(expect.any(String));
    });

    it("reclaims a stale processing event with a new lock token", async () => {
        const oldLockedAt = new Date(Date.now() - 120_000);

        const event = await createPendingEvent({
            status: "PROCESSING",
            attempts: 1,
            lockedAt: oldLockedAt,
            lockToken: "previous-worker-token",
        });

        const reclaimed = await claimNextOutboxEvent({
            staleLockMs: 60_000,
        });

        expect(reclaimed).not.toBeNull();
        expect(reclaimed.eventId).toBe(event.eventId);
        expect(reclaimed.status).toBe("PROCESSING");
        expect(reclaimed.lockToken).not.toBe("previous-worker-token");
        expect(reclaimed.attempts).toBe(2);
        expect(reclaimed.lockedAt.getTime()).toBeGreaterThan(
            oldLockedAt.getTime()
        );

        const persisted = await OutboxEvent.findById(event._id);

        expect(persisted.lockToken).toBe(reclaimed.lockToken);
        expect(persisted.attempts).toBe(2);
    });

    it("rejects the previous worker's token after an event is reclaimed", async () => {
        const event = await createPendingEvent({
            status: "PROCESSING",
            attempts: 1,
            lockedAt: new Date(Date.now() - 120_000),
            lockToken: "old-worker-token",
        });

        const reclaimed = await claimNextOutboxEvent({
            staleLockMs: 60_000,
        });

        expect(reclaimed).not.toBeNull();
        expect(reclaimed.lockToken).not.toBe("old-worker-token");

        const result = await markOutboxEventPublished(
            event.eventId,
            "old-worker-token"
        );

        expect(result).toBeNull();

        const persisted = await OutboxEvent.findById(event._id);

        expect(persisted.status).toBe("PROCESSING");
        expect(persisted.lockToken).toBe(reclaimed.lockToken);
        expect(persisted.publishedAt).toBeUndefined();
    });

    it("does not schedule a retry using a stale worker's token", async () => {
        const event = await createPendingEvent({
            status: "PROCESSING",
            attempts: 1,
            lockedAt: new Date(Date.now() - 120_000),
            lockToken: "old-worker-token",
        });

        const reclaimed = await claimNextOutboxEvent({
            staleLockMs: 60_000,
        });

        expect(reclaimed).not.toBeNull();

        const result = await markOutboxEventFailed(
            event.eventId,
            "old-worker-token",
            new Error("Failure from stale worker")
        );

        expect(result).toBeNull();

        const persisted = await OutboxEvent.findById(event._id);

        expect(persisted.status).toBe("PROCESSING");
        expect(persisted.lockToken).toBe(reclaimed.lockToken);
        expect(persisted.lastError).toBeUndefined();
    });

    it("does not claim a processing event whose lock is still fresh", async () => {
        const event = await createPendingEvent({
            status: "PROCESSING",
            attempts: 1,
            lockedAt: new Date(),
            lockToken: "active-worker-token",
        });

        const result = await claimNextOutboxEvent({
            staleLockMs: 60_000,
        });

        expect(result).toBeNull();

        const persisted = await OutboxEvent.findById(event._id);

        expect(persisted.lockToken).toBe("active-worker-token");
        expect(persisted.attempts).toBe(1);
    });
});
