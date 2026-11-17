
import { getConfirmChannel } from "../../config/rabbitmq.js";
import {
    claimNextOutboxEvent,
    markOutboxEventPublished,
    markOutboxEventFailed,
} from "./outbox-event.repository.js";

const EXCHANGE = "readybuy.events";

export const publishNextOutboxEvent = async () => {
    // If claiming fails, no event was successfully claimed.
    // Let the worker handle the error and retry polling.
    const event = await claimNextOutboxEvent();

    if (!event) return false;

    let channel;
    let onReturn;

    try {
        // Acquire the channel inside try so a channel initialization
        // failure also returns the claimed event to retry handling.
        channel = getConfirmChannel();

        await channel.assertExchange(EXCHANGE, "fanout", {
            durable: true,
        });

        let returnedMessage = null;

        onReturn = (message) => {
            if (message.properties.messageId === event.eventId) {
                returnedMessage = message;
            }
        };

        channel.on("return", onReturn);

        const message = Buffer.from(
            JSON.stringify({
                ...event.payload,
                eventId: event.eventId,
                eventType: event.eventType,
            })
        );

        channel.publish(EXCHANGE, "", message, {
            persistent: true,
            mandatory: true,
            contentType: "application/json",
            messageId: event.eventId,
            type: event.eventType,
        });

        // Wait for RabbitMQ's publisher confirmation before
        // marking the event as published in MongoDB.
        await channel.waitForConfirms();

        if (returnedMessage) {
            throw new Error(
                `Outbox event ${event.eventId} was unroutable`
            );
        }

        const updated = await markOutboxEventPublished(
            event.eventId,
            event.lockToken
        );

        if (!updated) {
            throw new Error(
                `Could not mark event ${event.eventId} as published; ` +
                "the event may have been claimed by another worker"
            );
        }

        return true;
    } catch (error) {
        // Only the worker holding this lock token can change
        // the claimed event's failure state.
        try {
            await markOutboxEventFailed(
                event.eventId,
                event.lockToken,
                error
            );
        } catch (recordError) {
            // Preserve both errors: the original publish failure
            // and the failure to record retry state.
            throw new AggregateError(
                [error, recordError],
                `Outbox event ${event.eventId} failed, and its retry state could not be recorded`
            );
        }

        throw error;
    } finally {
        if (channel && onReturn) {
            channel.removeListener("return", onReturn);
        }
    }
};
