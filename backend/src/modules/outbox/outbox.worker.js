
import { publishNextOutboxEvent } from "./outbox.publisher.js";
import logger from "../../shared/logger/logger.js";

const DEFAULT_POLL_INTERVAL_MS = 1000;

let workerPromise = null;
let stopRequested = false;
let wakeSleep = null;

const sleep = (ms) =>
    new Promise((resolve) => {
        const timer = setTimeout(() => {
            wakeSleep = null;
            resolve();
        }, ms);

        wakeSleep = () => {
            clearTimeout(timer);
            wakeSleep = null;
            resolve();
        };
    });

const runWorkerLoop = async (pollIntervalMs) => {
    while (!stopRequested) {
        let shouldWait = false;

        try {
            const published = await publishNextOutboxEvent();

            // No eligible event: wait before checking MongoDB again.
            shouldWait = !published;
        } catch (error) {
            logger.error("Outbox worker failed to publish an event", {
                message: error.message,
            });

            // Avoid repeatedly hitting RabbitMQ during an outage.
            shouldWait = true;
        }

        if (stopRequested) {
            break;
        }

        if (shouldWait) {
            await sleep(pollIntervalMs);
        }
    }
};

export const startOutboxWorker = ({
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
} = {}) => {
    if (workerPromise) {
        logger.warn("Outbox worker is already running");

        return stopOutboxWorker;
    }

    if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1) {
        throw new Error("pollIntervalMs must be a positive number");
    }

    stopRequested = false;

    logger.info("Starting outbox worker", { pollIntervalMs });

    workerPromise = runWorkerLoop(pollIntervalMs).finally(() => {
        workerPromise = null;
    });

    return stopOutboxWorker;
};

export const stopOutboxWorker = async () => {
    if (!workerPromise) {
        return;
    }

    logger.info("Stopping outbox worker");

    stopRequested = true;
    wakeSleep?.();

    // Wait for any in-flight publish attempt to finish.
    await workerPromise;

    logger.info("Outbox worker stopped");
};
