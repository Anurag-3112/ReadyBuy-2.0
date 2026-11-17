
import { getChannel } from "../../config/rabbitmq.js";

export const INVENTORY_EXCHANGE = "readybuy.events";
export const INVENTORY_QUEUE = "readybuy.inventory.events";

export const INVENTORY_RETRY_EXCHANGE =
    "readybuy.inventory.retry.exchange";
export const INVENTORY_RETRY_QUEUE = "readybuy.inventory.retry";

export const INVENTORY_DLX_EXCHANGE =
    "readybuy.inventory.dlx";
export const INVENTORY_DLQ = "readybuy.inventory.dlq";

export const INVENTORY_RETRY_DELAY_MS = 5_000;
export const INVENTORY_MAX_ATTEMPTS = 3;

export const setupInventoryQueues = async () => {
    const channel = getChannel();

    await channel.assertExchange(
        INVENTORY_EXCHANGE,
        "fanout",
        { durable: true }
    );

    await channel.assertExchange(
        INVENTORY_RETRY_EXCHANGE,
        "direct",
        { durable: true }
    );

    await channel.assertExchange(
        INVENTORY_DLX_EXCHANGE,
        "direct",
        { durable: true }
    );

    await channel.assertQueue(INVENTORY_QUEUE, {
        durable: true,
        arguments: {
            "x-queue-type": "classic",
        },
    });

    await channel.assertQueue(INVENTORY_RETRY_QUEUE, {
        durable: true,
        arguments: {
            "x-queue-type": "classic",
            "x-message-ttl": INVENTORY_RETRY_DELAY_MS,
            "x-dead-letter-exchange": INVENTORY_EXCHANGE,
            "x-dead-letter-routing-key": "",
        },
    });

    await channel.assertQueue(INVENTORY_DLQ, {
        durable: true,
        arguments: {
            "x-queue-type": "classic",
        },
    });

    await channel.bindQueue(
        INVENTORY_QUEUE,
        INVENTORY_EXCHANGE,
        ""
    );

    await channel.bindQueue(
        INVENTORY_RETRY_QUEUE,
        INVENTORY_RETRY_EXCHANGE,
        INVENTORY_RETRY_QUEUE
    );

    await channel.bindQueue(
        INVENTORY_DLQ,
        INVENTORY_DLX_EXCHANGE,
        INVENTORY_DLQ
    );

    await channel.prefetch(10);
};
