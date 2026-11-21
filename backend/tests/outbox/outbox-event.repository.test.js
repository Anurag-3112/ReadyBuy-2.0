
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    findOneAndUpdate: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
}));

vi.mock("../../src/modules/outbox/outbox-event.model.js", () => ({
    default: {
        findOneAndUpdate: mocks.findOneAndUpdate,
        findOne: mocks.findOne,
        create: mocks.create,
    },
}));

import {
    claimNextOutboxEvent,
    markOutboxEventPublished,
    markOutboxEventFailed,
    createOutboxEvent,
} from "../../src/modules/outbox/outbox-event.repository.js";

describe("outbox-event.repository", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.findOneAndUpdate.mockResolvedValue(null);
        mocks.findOne.mockResolvedValue(null);
        mocks.create.mockResolvedValue([]);
    });

    it("claims an eligible event and assigns a unique lock token", async () => {
        await claimNextOutboxEvent();

        expect(mocks.findOneAndUpdate).toHaveBeenCalledOnce();

        const [filter, update, options] =
            mocks.findOneAndUpdate.mock.calls[0];

        expect(filter.$or).toHaveLength(2);
        expect(filter.$or[0].status).toBe("PENDING");
        expect(filter.$or[1].status).toBe("PROCESSING");

        expect(update.$set.status).toBe("PROCESSING");
        expect(update.$set.lockToken).toEqual(expect.any(String));
        expect(update.$inc.attempts).toBe(1);
        expect(options.returnDocument).toBe("after");
    });

    it("uses the configured stale-lock threshold", async () => {
        const staleLockMs = 30_000;

        await claimNextOutboxEvent({ staleLockMs });

        const [filter] = mocks.findOneAndUpdate.mock.calls[0];
        const staleBefore = filter.$or[1].lockedAt.$lte;

        expect(staleBefore).toBeInstanceOf(Date);
        expect(Date.now() - staleBefore.getTime()).toBeGreaterThanOrEqual(
            staleLockMs - 100
        );
        expect(Date.now() - staleBefore.getTime()).toBeLessThanOrEqual(
            staleLockMs + 100
        );
    });

    it("marks an event published only for the current lock token", async () => {
        const published = { eventId: "event-1", status: "PUBLISHED" };
        mocks.findOneAndUpdate.mockResolvedValue(published);

        await expect(
            markOutboxEventPublished("event-1", "worker-token")
        ).resolves.toBe(published);

        const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];

        expect(filter).toEqual({
            eventId: "event-1",
            status: "PROCESSING",
            lockToken: "worker-token",
        });
        expect(update.$set.status).toBe("PUBLISHED");
        expect(update.$set.publishedAt).toBeInstanceOf(Date);
        expect(update.$unset).toEqual({
            lockedAt: 1,
            lockToken: 1,
            lastError: 1,
        });
    });

    it("does not mark an event published when its lock is stale", async () => {
        mocks.findOneAndUpdate.mockResolvedValue(null);

        await expect(
            markOutboxEventPublished("event-1", "stale-token")
        ).resolves.toBeNull();

        expect(mocks.findOneAndUpdate.mock.calls[0][0].lockToken).toBe(
            "stale-token"
        );
    });

    it("does not schedule a retry when the event is not owned by the worker", async () => {
        mocks.findOne.mockResolvedValue(null);

        await expect(
            markOutboxEventFailed(
                "event-1",
                "stale-token",
                new Error("Publishing failed")
            )
        ).resolves.toBeNull();

        expect(mocks.findOne).toHaveBeenCalledWith({
            eventId: "event-1",
            status: "PROCESSING",
            lockToken: "stale-token",
        });
        expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("schedules exponential backoff for a failed event", async () => {
        mocks.findOne.mockResolvedValue({
            eventId: "event-1",
            attempts: 3,
        });

        const updated = { eventId: "event-1", status: "PENDING" };
        mocks.findOneAndUpdate.mockResolvedValue(updated);

        const before = Date.now();

        await expect(
            markOutboxEventFailed(
                "event-1",
                "worker-token",
                new Error("RabbitMQ unavailable")
            )
        ).resolves.toBe(updated);

        const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
        const delay = update.$set.nextAttemptAt.getTime() - before;

        expect(filter).toEqual({
            eventId: "event-1",
            status: "PROCESSING",
            lockToken: "worker-token",
        });
        // Attempt 3: 1000 * 2 ** (3 - 1) = 4000 ms.
        expect(delay).toBeGreaterThanOrEqual(4000 - 100);
        expect(delay).toBeLessThanOrEqual(4000 + 100);
        expect(update.$set.status).toBe("PENDING");
        expect(update.$set.lastError).toBe("RabbitMQ unavailable");
        expect(update.$unset).toEqual({
            lockedAt: 1,
            lockToken: 1,
        });
    });

    it("caps retry delays at five minutes and truncates long errors", async () => {
        mocks.findOne.mockResolvedValue({
            eventId: "event-1",
            attempts: 20,
        });

        const before = Date.now();
        const longError = "x".repeat(3000);

        await markOutboxEventFailed(
            "event-1",
            "worker-token",
            new Error(longError)
        );

        const [, update] = mocks.findOneAndUpdate.mock.calls[0];
        const delay = update.$set.nextAttemptAt.getTime() - before;

        expect(delay).toBeGreaterThanOrEqual(300_000 - 100);
        expect(delay).toBeLessThanOrEqual(300_000 + 100);
        expect(update.$set.lastError).toHaveLength(2000);
    });

    it("creates an outbox event as pending within the supplied session", async () => {
        const session = { id: "test-session" };
        const input = {
            eventId: "event-1",
            eventType: "ORDER_CONFIRMED",
            aggregateType: "Order",
            aggregateId: "order-1",
            payload: { orderId: "order-1" },
        };
        const created = { ...input, status: "PENDING" };

        mocks.create.mockResolvedValue([created]);

        await expect(createOutboxEvent(input, session)).resolves.toBe(
            created
        );

        expect(mocks.create).toHaveBeenCalledWith(
            [{ ...input, status: "PENDING" }],
            { session }
        );
    });
});
