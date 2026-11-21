import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getChannel: vi.fn(),
    findInventoryEvent: vi.fn(),
    createInventoryEvent: vi.fn(),
    markInventoryCompleted: vi.fn(),
    markInventoryFailed: vi.fn(),
    markInventoryProcessing: vi.fn(),
    findReservationByOrderId: vi.fn(),
    setupInventoryQueues: vi.fn(),
    publishInventoryRetry: vi.fn(),
    publishInventoryDeadLetter: vi.fn(),
}));

vi.mock("../../src/config/rabbitmq.js", () => ({
    getChannel: mocks.getChannel,
}));

vi.mock("../../src/modules/inventory/inventory-event.repository.js", () => ({
    findInventoryEvent: mocks.findInventoryEvent,
    createInventoryEvent: mocks.createInventoryEvent,
    markInventoryCompleted: mocks.markInventoryCompleted,
    markInventoryFailed: mocks.markInventoryFailed,
    markInventoryProcessing: mocks.markInventoryProcessing,
}));

vi.mock("../../src/modules/reservations/reservation.repository.js", () => ({
    findReservationByOrderId: mocks.findReservationByOrderId,
}));

vi.mock("../../src/modules/inventory/inventory-queue.config.js", () => ({
    INVENTORY_QUEUE: "readybuy.inventory.events",
    INVENTORY_MAX_ATTEMPTS: 3,
    setupInventoryQueues: mocks.setupInventoryQueues,
}));

vi.mock("../../src/modules/inventory/inventory-retry.publisher.js", () => ({
    publishInventoryRetry: mocks.publishInventoryRetry,
    publishInventoryDeadLetter: mocks.publishInventoryDeadLetter,
}));

import { startInventoryConsumer } from "../../src/modules/inventory/inventory.consumer.js";

describe("inventory consumer", () => {
    let channel;
    let handler;

    const message = (payload) => ({
        content: Buffer.from(JSON.stringify(payload)),
    });

    const confirmedOrder = {
        eventId: "order.confirmed:order-1",
        eventType: "ORDER_CONFIRMED",
        orderId: "order-1",
        items: [
            {
                product: "product-1",
                size: "M",
                quantity: 2,
            },
        ],
    };

    beforeEach(() => {
        vi.clearAllMocks();

        channel = {
            assertExchange: vi.fn().mockResolvedValue(undefined),
            assertQueue: vi.fn().mockResolvedValue(undefined),
            bindQueue: vi.fn().mockResolvedValue(undefined),
            prefetch: vi.fn().mockResolvedValue(undefined),
            consume: vi.fn(async (_queue, callback) => {
                handler = callback;
            }),
            ack: vi.fn(),
            nack: vi.fn(),
        };

        mocks.getChannel.mockReturnValue(channel);

        mocks.setupInventoryQueues.mockResolvedValue(undefined);
        mocks.publishInventoryRetry.mockResolvedValue(undefined);
        mocks.publishInventoryDeadLetter.mockResolvedValue(undefined);

        mocks.findInventoryEvent.mockResolvedValue(null);
        mocks.createInventoryEvent.mockResolvedValue({
            orderId: "order-1",
            status: "PROCESSING",
        });
        mocks.markInventoryCompleted.mockResolvedValue({
            orderId: "order-1",
            status: "COMPLETED",
        });
        mocks.markInventoryFailed.mockResolvedValue(null);
        mocks.markInventoryProcessing.mockResolvedValue({
            orderId: "order-1",
            status: "PROCESSING",
        });
        mocks.findReservationByOrderId.mockResolvedValue({
            status: "COMMITTED",
        });
    });

    const startConsumer = async () => {
        await startInventoryConsumer();
        expect(handler).toBeTypeOf("function");
    };

    it("binds the inventory queue to the events exchange", async () => {
        await startConsumer();

        expect(mocks.setupInventoryQueues).toHaveBeenCalledOnce();

        expect(channel.consume).toHaveBeenCalledWith(
            "readybuy.inventory.events",
            expect.any(Function)
        );
    });

    it("acknowledges unrelated event types without processing inventory", async () => {
        await startConsumer();

        const msg = message({
            eventType: "EMAIL_REQUESTED",
            orderId: "order-1",
            items: confirmedOrder.items,
        });

        await handler(msg);

        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(mocks.findInventoryEvent).not.toHaveBeenCalled();
        expect(mocks.findReservationByOrderId).not.toHaveBeenCalled();
    });

    it("ignores RabbitMQ cancellation notifications", async () => {
        await startConsumer();

        await handler(null);

        expect(channel.ack).not.toHaveBeenCalled();
        expect(channel.nack).not.toHaveBeenCalled();
    });

    it("rejects malformed JSON for retry", async () => {
        await startConsumer();

        const msg = {
            content: Buffer.from("{invalid-json"),
        };

        await handler(msg);

        expect(mocks.publishInventoryRetry).toHaveBeenCalledWith(msg, 1);
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
        expect(mocks.markInventoryCompleted).not.toHaveBeenCalled();
    });

    it("does not complete an event when the order ID is missing", async () => {
        await startConsumer();

        const msg = message({
            eventType: "ORDER_CONFIRMED",
            items: confirmedOrder.items,
        });

        await handler(msg);

        expect(mocks.publishInventoryRetry).toHaveBeenCalledWith(msg, 1);
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
        expect(mocks.markInventoryCompleted).not.toHaveBeenCalled();
    });

    it("does not complete an event with no items", async () => {
        await startConsumer();

        const msg = message({
            ...confirmedOrder,
            items: [],
        });

        await handler(msg);

        expect(mocks.publishInventoryRetry).toHaveBeenCalledWith(msg, 1);
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
        expect(mocks.markInventoryCompleted).not.toHaveBeenCalled();
    });

    it("acknowledges an already-completed event without repeating work", async () => {
        await startConsumer();

        mocks.findInventoryEvent.mockResolvedValue({
            orderId: "order-1",
            status: "COMPLETED",
        });

        const msg = message(confirmedOrder);

        await handler(msg);

        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(mocks.findReservationByOrderId).not.toHaveBeenCalled();
        expect(mocks.markInventoryCompleted).not.toHaveBeenCalled();
    });

    it("does not complete an event when the reservation is not committed", async () => {
        await startConsumer();

        mocks.findReservationByOrderId.mockResolvedValue({
            status: "RESERVED",
        });

        const msg = message(confirmedOrder);

        await handler(msg);

        expect(mocks.markInventoryCompleted).not.toHaveBeenCalled();
        expect(mocks.publishInventoryRetry).toHaveBeenCalledWith(msg, 1);
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
    });

    it("creates and completes an event for a committed reservation", async () => {
        mocks.findInventoryEvent
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                orderId: "order-1",
                status: "PROCESSING",
            });
        await startConsumer();

        const msg = message(confirmedOrder);

        await handler(msg);

        expect(mocks.createInventoryEvent).toHaveBeenCalledWith("order-1");
        expect(mocks.findReservationByOrderId).toHaveBeenCalledWith("order-1");
        expect(mocks.markInventoryCompleted).toHaveBeenCalledWith("order-1");
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
    });

    it("recovers a failed event after verifying its reservation is committed", async () => {
        await startConsumer();

        mocks.findInventoryEvent.mockResolvedValue({
            orderId: "order-1",
            status: "FAILED",
        });

        const msg = message(confirmedOrder);

        await handler(msg);

        expect(mocks.markInventoryProcessing).toHaveBeenCalledWith("order-1");
        expect(mocks.markInventoryCompleted).toHaveBeenCalledWith("order-1");
        expect(channel.ack).toHaveBeenCalledWith(msg);
    });


    it("does not acknowledge an event when retry publication fails", async () => {
        await startConsumer();

        mocks.markInventoryCompleted.mockResolvedValue(null);

        mocks.findInventoryEvent
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                orderId: "order-1",
                status: "PROCESSING",
            });

        mocks.publishInventoryRetry.mockRejectedValueOnce(
            new Error("RabbitMQ publisher unavailable")
        );

        const msg = message(confirmedOrder);

        await handler(msg);

        expect(mocks.markInventoryCompleted).toHaveBeenCalledWith("order-1");

        expect(mocks.publishInventoryRetry).toHaveBeenCalledWith(msg, 1);

        // Never acknowledge the original if retry publication fails.
        expect(channel.ack).not.toHaveBeenCalled();

        // Requeue the original so it is not lost.
        expect(channel.nack).toHaveBeenCalledWith(msg, false, true);
    });


    it("sends an event to the DLQ after maximum retry attempts", async () => {
        await startConsumer();

        mocks.findReservationByOrderId.mockResolvedValue({
            status: "RESERVED",
        });

        const msg = message(confirmedOrder);
        msg.properties = {
            headers: { "x-inventory-attempt": 3 },
        };

        await handler(msg);

        expect(mocks.publishInventoryDeadLetter).toHaveBeenCalledWith(
            msg,
            "Order order-1 has no committed inventory reservation",
            3
        );
        expect(mocks.publishInventoryRetry).not.toHaveBeenCalled();
        expect(channel.ack).toHaveBeenCalledWith(msg);
        expect(channel.nack).not.toHaveBeenCalled();
    });

    it("requeues the original event when DLQ publication fails", async () => {
        await startConsumer();

        mocks.findReservationByOrderId.mockResolvedValue({
            status: "RESERVED",
        });

        mocks.publishInventoryDeadLetter.mockRejectedValueOnce(
            new Error("DLQ publisher unavailable")
        );

        const msg = message(confirmedOrder);
        msg.properties = {
            headers: { "x-inventory-attempt": 3 },
        };

        await handler(msg);

        expect(mocks.publishInventoryDeadLetter).toHaveBeenCalledWith(
            msg,
            "Order order-1 has no committed inventory reservation",
            3
        );
        expect(channel.ack).not.toHaveBeenCalled();
        expect(channel.nack).toHaveBeenCalledWith(msg, false, true);
    });

});