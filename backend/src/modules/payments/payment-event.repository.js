
import crypto from "node:crypto";
import PaymentEvent from "./payment-event.model.js";

const DEFAULT_LEASE_DURATION_MS = 60_000;

export const claimEvent = async ({
    eventId,
    event,
    now = new Date(),
    leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
}) => {
    const lockToken = crypto.randomUUID();

    const staleBefore = new Date(
        now.getTime() - leaseDurationMs
    );

    const claimExistingEvent = () =>
        PaymentEvent.findOneAndUpdate(
            {
                eventId,
                processed: { $ne: true },
                $or: [
                    { processing: false },
                    { processing: { $exists: false } },
                    {
                        processing: true,
                        lockedAt: { $lte: staleBefore },
                    },
                ],
            },
            {
                $set: {
                    processing: true,
                    lockedAt: now,
                    lockToken,
                    error: null,
                },
                $inc: {
                    attempts: 1,
                },
            },
            {
                returnDocument: "after",
                runValidators: true,
            }
        );

    // First, try to claim an existing failed or stale event.
    let claimedEvent = await claimExistingEvent();

    if (claimedEvent) {
        return {
            status: "CLAIMED",
            event: claimedEvent,
            lockToken,
        };
    }

    // If no event exists, create it with this request's lock.
    try {
        const [createdEvent] = await PaymentEvent.create([{
            eventId,
            event,
            processed: false,
            processing: true,
            lockedAt: now,
            lockToken,
            attempts: 1,
        }]);

        return {
            status: "CLAIMED",
            event: createdEvent,
            lockToken,
        };
    } catch (error) {
        // Another request may have created the same event first.
        if (error.code !== 11000) {
            throw error;
        }
    }

    // The event now exists. Try to claim it again.
    claimedEvent = await claimExistingEvent();

    if (claimedEvent) {
        return {
            status: "CLAIMED",
            event: claimedEvent,
            lockToken,
        };
    }

    // Determine why this request could not claim it.
    const existingEvent = await PaymentEvent.findOne({ eventId });

    if (!existingEvent) {
        throw new Error(
            "Webhook event disappeared during claim"
        );
    }

    if (existingEvent.processed) {
        return {
            status: "ALREADY_PROCESSED",
            event: existingEvent,
        };
    }

    return {
        status: "IN_PROGRESS",
        event: existingEvent,
    };
};

export const markEventProcessed = ({
    eventId,
    lockToken,
}) => {
    return PaymentEvent.findOneAndUpdate(
        {
            eventId,
            processing: true,
            processed: false,
            lockToken,
        },
        {
            $set: {
                processed: true,
                processing: false,
                processedAt: new Date(),
                lockedAt: null,
                lockToken: null,
                error: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const markEventFailed = ({
    eventId,
    lockToken,
    error,
}) => {
    return PaymentEvent.findOneAndUpdate(
        {
            eventId,
            processing: true,
            processed: false,
            lockToken,
        },
        {
            $set: {
                processed: false,
                processing: false,
                lockedAt: null,
                lockToken: null,
                error:
                    error?.message ||
                    "Webhook processing failed",
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};
