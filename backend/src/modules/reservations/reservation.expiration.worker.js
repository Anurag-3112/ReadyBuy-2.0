
import Reservation from "./reservation.model.js";
import { expireReservation } from "./reservation.lifecycle.service.js";
import { cancelPendingOrder } from "../orders/order.repository.js";
import logger from "../../shared/logger/logger.js";

export const processExpiredReservations = async ({
    batchSize = 100,
} = {}) => {
    const now = new Date();

    const expiredReservations = await Reservation.find({
        status: "RESERVED",
        expiresAt: { $lte: now },
    })
        .select({ order: 1 })
        .sort({ expiresAt: 1 })
        .limit(batchSize)
        .lean();

    const results = {
        scanned: expiredReservations.length,
        expired: 0,
        skipped: 0,
        failed: 0,
    };

    for (const reservation of expiredReservations) {
        try {
            const orderId = reservation.order.toString();
            const result = await expireReservation(orderId);

            if (result.status === "EXPIRED" && !result.notExpired) {
                await cancelPendingOrder(orderId);
                results.expired++;
            } else {
                results.skipped++;
            }
        } catch (error) {
            results.failed++;

            logger.error(
                `Reservation expiration failed for order ${reservation.order}: ${error.message}`
            );
        }
    }

    return results;
};

export const startReservationExpirationWorker = ({
    intervalMs = 15000,
    batchSize = 100,
} = {}) => {
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
        throw new Error("intervalMs must be a positive safe integer");
    }

    if (!Number.isSafeInteger(batchSize) || batchSize <= 0) {
        throw new Error("batchSize must be a positive safe integer");
    }

    let stopped = false;
    let timer = null;
    let inFlight = null;

    const scheduleNextRun = () => {
        if (stopped) return;

        timer = setTimeout(run, intervalMs);
    };

    const run = async () => {
        if (stopped || inFlight) return;

        inFlight = (async () => {
            try {
                const results = await processExpiredReservations({
                    batchSize,
                });

                if (results.scanned > 0) {
                    logger.info(
                        `Reservation expiration batch completed: ${JSON.stringify(results)}`
                    );
                }
            } catch (error) {
                logger.error(
                    `Reservation expiration worker failed: ${error.message}`
                );
            } finally {
                inFlight = null;
                scheduleNextRun();
            }
        })();

        await inFlight;
    };

    logger.info("Reservation expiration worker started");

    // Process expired reservations immediately on startup.
    void run();

    return async () => {
        stopped = true;

        if (timer) {
            clearTimeout(timer);
            timer = null;
        }

        // Wait for an ongoing batch before shutting down.
        if (inFlight) {
            await inFlight;
        }

        logger.info("Reservation expiration worker stopped");
    };
};
