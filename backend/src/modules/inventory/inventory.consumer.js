
import { getChannel } from "../../config/rabbitmq.js";

import {
    findInventoryEvent,
    createInventoryEvent,
    markInventoryCompleted,
    markInventoryFailed,
    markInventoryProcessing,
} from "./inventory-event.repository.js";

import { findReservationByOrderId } from "../reservations/reservation.repository.js";

import {
    INVENTORY_QUEUE,
    INVENTORY_MAX_ATTEMPTS,
    setupInventoryQueues,
} from "./inventory-queue.config.js";

import {
    publishInventoryRetry,
    publishInventoryDeadLetter,
} from "./inventory-retry.publisher.js";

const SUPPORTED_EVENT = "ORDER_CONFIRMED";


const getAttempt = (msg) => {
    const rawAttempt =
        msg.properties?.headers?.["x-inventory-attempt"] ?? 0;

    const attempt = Number(rawAttempt);

    if (!Number.isSafeInteger(attempt) || attempt < 0) {
        return 0;
    }

    return attempt;
};


export const startInventoryConsumer = async () => {
    await setupInventoryQueues();

    const channel = getChannel();

    await channel.consume(INVENTORY_QUEUE, async (msg) => {
        if (!msg) return;

        let orderId;

        try {
            const message = JSON.parse(msg.content.toString());

            // This consumer handles only ORDER_CONFIRMED events.
            if (message.eventType !== SUPPORTED_EVENT) {
                channel.ack(msg);
                return;
            }

            orderId = message.orderId || message._id;

            if (!orderId) {
                throw new Error(
                    "ORDER_CONFIRMED event is missing orderId"
                );
            }

            if (
                !Array.isArray(message.items) ||
                message.items.length === 0
            ) {
                throw new Error(
                    `Order ${orderId} has no inventory items`
                );
            }

            let event = await findInventoryEvent(orderId);

            // A completed event must never be processed again.
            if (event?.status === "COMPLETED") {
                channel.ack(msg);
                return;
            }

            const reservation = await findReservationByOrderId(orderId);

            if (!reservation || reservation.status !== "COMMITTED") {
                throw new Error(
                    `Order ${orderId} has no committed inventory reservation`
                );
            }

            if (!event) {
                try {
                    await createInventoryEvent(orderId);
                } catch (error) {
                    // Another delivery may have created this record.
                    if (error?.code !== 11000) {
                        throw error;
                    }
                }

                event = await findInventoryEvent(orderId);
            }

            if (!event) {
                throw new Error(
                    `Could not initialize inventory event for order ${orderId}`
                );
            }

            if (event.status === "COMPLETED") {
                channel.ack(msg);
                return;
            }

            if (event.status === "FAILED") {
                event = await markInventoryProcessing(orderId);

                if (!event) {
                    const current = await findInventoryEvent(orderId);

                    if (current?.status === "COMPLETED") {
                        channel.ack(msg);
                        return;
                    }

                    throw new Error(
                        `Could not reclaim inventory event for order ${orderId}`
                    );
                }
            }

            if (event.status !== "PROCESSING") {
                throw new Error(
                    `Unexpected inventory event status: ${event.status}`
                );
            }

            const completed = await markInventoryCompleted(orderId);

            if (!completed) {
                const current = await findInventoryEvent(orderId);

                if (current?.status === "COMPLETED") {
                    channel.ack(msg);
                    return;
                }

                throw new Error(
                    `Could not complete inventory event for order ${orderId}`
                );
            }

            channel.ack(msg);
        } catch (error) {
            console.error("Inventory event processing failed:", {
                orderId,
                message: error.message,
            });

            if (orderId) {
                try {
                    await markInventoryFailed(orderId, error);
                } catch (recordError) {
                    console.error(
                        "Could not record inventory event failure:",
                        recordError.message
                    );
                }
            }

            const currentAttempt = getAttempt(msg);

            try {
                if (currentAttempt < INVENTORY_MAX_ATTEMPTS) {
                    const nextAttempt = currentAttempt + 1;

                    await publishInventoryRetry(msg, nextAttempt);

                    console.warn("Inventory event scheduled for retry:", {
                        orderId,
                        attempt: nextAttempt,
                        maxAttempts: INVENTORY_MAX_ATTEMPTS,
                    });
                } else {
                    await publishInventoryDeadLetter(
                        msg,
                        error.message,
                        currentAttempt
                    );

                    console.error("Inventory event sent to DLQ:", {
                        orderId,
                        attempts: currentAttempt,
                        reason: error.message,
                    });
                }

                // Acknowledge the original only after the new publication
                // has been confirmed and verified as routable.
                channel.ack(msg);
            } catch (publishError) {
                console.error(
                    "Could not publish inventory retry/dead letter:",
                    {
                        orderId,
                        message: publishError.message,
                    }
                );

                // Preserve the original message if publication failed.
                channel.nack(msg, false, true);
            }
        }
    });
};
