import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";

const mocks = vi.hoisted(() => ({
    getConfirmChannel: vi.fn(),
    claimNextOutboxEvent: vi.fn(),
    markOutboxEventPublished: vi.fn(),
    markOutboxEventFailed: vi.fn(),
}));

vi.mock("../../src/config/rabbitmq.js", () => ({
    getConfirmChannel: mocks.getConfirmChannel,
}));

vi.mock("../../src/modules/outbox/outbox-event.repository.js", () => ({
    claimNextOutboxEvent: mocks.claimNextOutboxEvent,
    markOutboxEventPublished: mocks.markOutboxEventPublished,
    markOutboxEventFailed: mocks.markOutboxEventFailed,
}));

import { publishNextOutboxEvent } from "../../src/modules/outbox/outbox.publisher.js";

describe("publishNextOutboxEvent", () => {
    let channel;

    const event = {
        eventId: "order.confirmed:123",
        eventType: "ORDER_CONFIRMED",
        aggregateType: "Order",
        aggregateId: "123",
        lockToken: "worker-token",
        payload: {
            orderId: "123",
            items: [
                {
                    product: "product-1",
                    size: "M",
                    quantity: 2,
                },
            ],
        },
    };

    beforeEach(() => {
        vi.clearAllMocks();

        channel = Object.assign(new EventEmitter(), {
            assertExchange: vi.fn().mockResolvedValue(undefined),
            publish: vi.fn().mockReturnValue(true),
            waitForConfirms: vi.fn().mockResolvedValue(undefined),
            removeListener: EventEmitter.prototype.removeListener,
        });

        mocks.getConfirmChannel.mockReturnValue(channel);
        mocks.claimNextOutboxEvent.mockResolvedValue(event);

        mocks.markOutboxEventPublished.mockResolvedValue({
            ...event,
            status: "PUBLISHED",
        });

        mocks.markOutboxEventFailed.mockResolvedValue({
            ...event,
            status: "PENDING",
        });
    });

    it("returns false when no event is available", async () => {
        mocks.claimNextOutboxEvent.mockResolvedValue(null);

        await expect(publishNextOutboxEvent()).resolves.toBe(false);

        expect(mocks.getConfirmChannel).not.toHaveBeenCalled();
        expect(channel.publish).not.toHaveBeenCalled();
    });

    it("publishes the event and marks it published after broker confirmation", async () => {
        await expect(publishNextOutboxEvent()).resolves.toBe(true);

        expect(channel.assertExchange).toHaveBeenCalledWith(
            "readybuy.events",
            "fanout",
            { durable: true }
        );

        expect(channel.publish).toHaveBeenCalledTimes(1);

        const [exchange, routingKey, buffer, options] =
            channel.publish.mock.calls[0];

        expect(exchange).toBe("readybuy.events");
        expect(routingKey).toBe("");

        expect(JSON.parse(buffer.toString())).toEqual({
            eventId: "order.confirmed:123",
            eventType: "ORDER_CONFIRMED",
            orderId: "123",
            items: event.payload.items,
        });

        expect(options).toEqual({
            persistent: true,
            mandatory: true,
            contentType: "application/json",
            messageId: "order.confirmed:123",
            type: "ORDER_CONFIRMED",
        });

        expect(channel.waitForConfirms).toHaveBeenCalledOnce();

        expect(mocks.markOutboxEventPublished).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token"
        );

        expect(mocks.markOutboxEventFailed).not.toHaveBeenCalled();
    });

    it("does not mark the event published before broker confirmation", async () => {
        let resolveConfirm;

        channel.waitForConfirms.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveConfirm = resolve;
                })
        );

        const publishing = publishNextOutboxEvent();

        // Allow the publisher to reach the pending confirmation.
        await Promise.resolve();
        await Promise.resolve();

        expect(mocks.markOutboxEventPublished).not.toHaveBeenCalled();

        resolveConfirm();

        await expect(publishing).resolves.toBe(true);

        expect(mocks.markOutboxEventPublished).toHaveBeenCalledOnce();
    });

    it("marks the event failed and rethrows when publishing fails", async () => {
        const error = new Error("RabbitMQ unavailable");

        channel.waitForConfirms.mockRejectedValue(error);

        await expect(publishNextOutboxEvent()).rejects.toThrow(
            "RabbitMQ unavailable"
        );

        expect(mocks.markOutboxEventFailed).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token",
            error
        );

        expect(mocks.markOutboxEventPublished).not.toHaveBeenCalled();
    });

    it("handles a stale lock if the event cannot be marked published", async () => {
        mocks.markOutboxEventPublished.mockResolvedValue(null);

        await expect(publishNextOutboxEvent()).rejects.toThrow(
            "Could not mark event order.confirmed:123 as published"
        );

        expect(mocks.markOutboxEventFailed).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token",
            expect.any(Error)
        );
    });

    it("rethrows an exchange setup failure and schedules a retry", async () => {
        const error = new Error("Exchange setup failed");

        channel.assertExchange.mockRejectedValue(error);

        await expect(publishNextOutboxEvent()).rejects.toThrow(
            "Exchange setup failed"
        );

        expect(channel.publish).not.toHaveBeenCalled();

        expect(mocks.markOutboxEventFailed).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token",
            error
        );
    });


    it("marks the claimed event failed when the confirm channel is unavailable", async () => {
        const error = new Error("Confirm channel is not initialized");

        mocks.getConfirmChannel.mockImplementation(() => {
            throw error;
        });

        await expect(publishNextOutboxEvent()).rejects.toThrow(
            "Confirm channel is not initialized"
        );

        expect(mocks.claimNextOutboxEvent).toHaveBeenCalledOnce();

        expect(mocks.markOutboxEventFailed).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token",
            error
        );

        expect(mocks.markOutboxEventPublished).not.toHaveBeenCalled();
        expect(channel.publish).not.toHaveBeenCalled();
    });

    it("marks the event failed when RabbitMQ returns it as unroutable", async () => {
        channel.waitForConfirms.mockImplementation(async () => {
            const [, , , options] = channel.publish.mock.calls[0];

            channel.emit("return", {
                content: Buffer.from("{}"),
                properties: {
                    messageId: options.messageId,
                },
            });
        });

        await expect(publishNextOutboxEvent()).rejects.toThrow(
            "Outbox event order.confirmed:123 was unroutable"
        );

        expect(channel.publish).toHaveBeenCalledOnce();

        expect(mocks.markOutboxEventFailed).toHaveBeenCalledWith(
            "order.confirmed:123",
            "worker-token",
            expect.any(Error)
        );

        expect(mocks.markOutboxEventPublished).not.toHaveBeenCalled();
        expect(channel.listenerCount("return")).toBe(0);
    });

});