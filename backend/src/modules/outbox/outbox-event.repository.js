import { randomUUID } from "node:crypto";
import OutboxEvent from "./outbox-event.model.js";

export const claimNextOutboxEvent = async ({
    staleLockMs = 60_000,
} = {}) => {
    const lockToken = randomUUID();
    const now = new Date();
    const staleBefore = new Date(
        now.getTime() - staleLockMs
    );

    return OutboxEvent.findOneAndUpdate(
        {
            $or: [
                {
                    status: "PENDING",
                    nextAttemptAt: { $lte: now },
                },
                {
                    status: "PROCESSING",
                    lockedAt: { $lte: staleBefore },
                },
            ],
        },
        {
            $set: {
                status: "PROCESSING",
                lockedAt: now,
                lockToken,
            },
            $inc: {
                attempts: 1,
            },
        },
        {
            returnDocument: "after",
            sort: { createdAt: 1 },
        }
    );
};

export const markOutboxEventPublished = async (
    eventId,
    lockToken
) => {
    return OutboxEvent.findOneAndUpdate(
        {
            eventId,
            status: "PROCESSING",
            lockToken,
        },
        {
            $set: {
                status: "PUBLISHED",
                publishedAt: new Date(),
            },
            $unset: {
                lockedAt: 1,
                lockToken: 1,
                lastError: 1,
            },
        },
        {
            returnDocument: "after",
            sort: { createdAt: 1 },
        }
    );
};

export const markOutboxEventFailed = async (
    eventId,
    lockToken,
    error
) => {
    // Only the current owner may calculate and schedule a retry.
    const event = await OutboxEvent.findOne({
        eventId,
        status: "PROCESSING",
        lockToken,
    });

    if (!event) {
        return null;
    }

    const delayMs = Math.min(
        1000 * 2 ** Math.min(event.attempts - 1, 10),
        5 * 60 * 1000
    );

    return OutboxEvent.findOneAndUpdate(
        {
            eventId,
            status: "PROCESSING",
            lockToken,
        },
        {
            $set: {
                status: "PENDING",
                nextAttemptAt: new Date(
                    Date.now() + delayMs
                ),
                lastError: String(
                    error?.message || error
                ).slice(0, 2000),
            },
            $unset: {
                lockedAt: 1,
                lockToken: 1,
            },
        },
        {
            returnDocument: "after",
            sort: { createdAt: 1 },
        }
    );
};

export const createOutboxEvent = async (
    event,
    session
) => {
    const [createdEvent] = await OutboxEvent.create(
        [
            {
                ...event,
                status: "PENDING",
            },
        ],
        { session }
    );

    return createdEvent;
};