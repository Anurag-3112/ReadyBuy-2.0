
import { EventEmitter } from "node:events";
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

const { getConfirmChannel } = vi.hoisted(() => ({
    getConfirmChannel: vi.fn(),
}));

vi.mock("../../src/config/rabbitmq.js", () => ({
    getConfirmChannel,
}));

import {
    publishInventoryRetry,
    publishInventoryDeadLetter,
} from "../../src/modules/inventory/inventory-retry.publisher.js";

describe("inventory retry publisher", () => {
    let channel;
    let msg;

    beforeEach(() => {
        vi.clearAllMocks();

        channel = new EventEmitter();
        channel.publish = vi.fn();
        channel.waitForConfirms = vi.fn()
            .mockResolvedValue(undefined);

        getConfirmChannel.mockReturnValue(channel);

        msg = {
            content: Buffer.from("{\"orderId\":\"order-1\"}"),
            properties: {
                messageId: "event-1",
                type: "ORDER_CONFIRMED",
                contentType: "application/json",
                headers: {
                    existing: "preserved",
                },
            },
        };
    });

    it("publishes a retry with the attempt header", async () => {
        await publishInventoryRetry(msg, 2);

        expect(channel.publish).toHaveBeenCalledWith(
            "readybuy.inventory.retry.exchange",
            "readybuy.inventory.retry",
            msg.content,
            expect.objectContaining({
                persistent: true,
                mandatory: true,
                messageId: "event-1",
                type: "ORDER_CONFIRMED",
                headers: {
                    existing: "preserved",
                    "x-inventory-attempt": 2,
                },
            })
        );

        expect(channel.waitForConfirms)
            .toHaveBeenCalledOnce();

        expect(channel.listenerCount("return")).toBe(0);
    });

    it("publishes a dead letter with its failure reason", async () => {
        await publishInventoryDeadLetter(
            msg,
            "Database unavailable",
            3
        );

        expect(channel.publish).toHaveBeenCalledWith(
            "readybuy.inventory.dlx",
            "readybuy.inventory.dlq",
            msg.content,
            expect.objectContaining({
                mandatory: true,
                headers: {
                    existing: "preserved",
                    "x-inventory-attempt": 3,
                    "x-inventory-failure-reason":
                        "Database unavailable",
                },
            })
        );

        expect(channel.waitForConfirms)
            .toHaveBeenCalledOnce();
    });


    it("rejects if RabbitMQ returns the publication as unroutable", async () => {
        channel.publish.mockImplementationOnce(
            (_exchange, _routingKey, _content, options) => {
                channel.emit("return", {
                    properties: {
                        correlationId: options.correlationId,
                    },
                });

                return true;
            }
        );

        await expect(
            publishInventoryRetry(msg, 1)
        ).rejects.toThrow("could not route message");

        expect(channel.waitForConfirms).toHaveBeenCalledOnce();
        expect(channel.listenerCount("return")).toBe(0);
    });


    it("propagates a publisher confirmation failure", async () => {
        channel.waitForConfirms.mockRejectedValueOnce(
            new Error("Broker confirmation failed")
        );

        await expect(
            publishInventoryRetry(msg, 1)
        ).rejects.toThrow("Broker confirmation failed");

        expect(channel.listenerCount("return")).toBe(0);
    });
});
