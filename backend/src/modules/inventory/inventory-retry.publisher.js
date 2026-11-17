
import { randomUUID } from "node:crypto";

import { getConfirmChannel } from "../../config/rabbitmq.js";

import {
    INVENTORY_RETRY_EXCHANGE,
    INVENTORY_RETRY_QUEUE,
    INVENTORY_DLX_EXCHANGE,
    INVENTORY_DLQ,
} from "./inventory-queue.config.js";

const publishAndConfirmRouted = async ({
    exchange,
    routingKey,
    msg,
    headers,
}) => {
    const channel = getConfirmChannel();
    const correlationId = randomUUID();

    let returnedMessage = false;

    const onReturn = (returned) => {
        if (
            returned.properties.correlationId === correlationId
        ) {
            returnedMessage = true;
        }
    };

    channel.on("return", onReturn);

    try {
        channel.publish(
            exchange,
            routingKey,
            msg.content,
            {
                persistent: true,
                mandatory: true,
                contentType:
                    msg.properties.contentType ||
                    "application/json",
                messageId: msg.properties.messageId,
                type: msg.properties.type,
                correlationId,
                headers,
            }
        );

        await channel.waitForConfirms();

        if (returnedMessage) {
            throw new Error(
                `RabbitMQ could not route message ${correlationId} ` +
                `to ${exchange} with routing key "${routingKey}"`
            );
        }
    } finally {
        channel.removeListener("return", onReturn);
    }
};

export const publishInventoryRetry = async (msg, attempt) => {
    const headers = {
        ...(msg.properties.headers || {}),
        "x-inventory-attempt": attempt,
    };

    await publishAndConfirmRouted({
        exchange: INVENTORY_RETRY_EXCHANGE,
        routingKey: INVENTORY_RETRY_QUEUE,
        msg,
        headers,
    });
};

export const publishInventoryDeadLetter = async (
    msg,
    reason,
    attempt
) => {
    const headers = {
        ...(msg.properties.headers || {}),
        "x-inventory-attempt": attempt,
        "x-inventory-failure-reason":
            String(reason).slice(0, 500),
    };

    await publishAndConfirmRouted({
        exchange: INVENTORY_DLX_EXCHANGE,
        routingKey: INVENTORY_DLQ,
        msg,
        headers,
    });
};
