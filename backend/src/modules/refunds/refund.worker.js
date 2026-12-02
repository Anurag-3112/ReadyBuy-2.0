
import {
    processOnePendingRefund,
} from "./refund-execution.service.js";

import {
    reconcileOneStaleRefund,
} from "./refund-reconciliation.service.js";

import {
    pollOneInitiatedRefund,
} from "./refund-status-polling.service.js";

import logger from "../../shared/logger/logger.js";

const DEFAULT_EXECUTION_POLL_INTERVAL_MS = 5000;
const DEFAULT_RECOVERY_POLL_INTERVAL_MS = 5000;
const DEFAULT_STATUS_POLL_INTERVAL_MS = 5000;

let workerPromise = null;
let stopRequested = false;

const sleepWakeups = new Set();

const sleep = (ms) =>
    new Promise((resolve) => {
        const timer = setTimeout(() => {
            sleepWakeups.delete(wake);
            resolve();
        }, ms);

        const wake = () => {
            clearTimeout(timer);
            sleepWakeups.delete(wake);
            resolve();
        };

        sleepWakeups.add(wake);
    });

const wakeAllSleepers = () => {
    for (const wake of [...sleepWakeups]) {
        wake();
    }
};

const runWorkerLoop = async ({
    name,
    processTask,
    pollIntervalMs,
}) => {
    while (!stopRequested) {
        let shouldWait = false;

        try {
            const result = await processTask();

            // Continue immediately while there is more eligible work.
            shouldWait = !result?.processed;
        } catch (error) {
            logger.error(`${name} failed`, {
                message: error.message,
            });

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

export const startRefundWorker = ({
    executionPollIntervalMs = DEFAULT_EXECUTION_POLL_INTERVAL_MS,
    recoveryPollIntervalMs = DEFAULT_RECOVERY_POLL_INTERVAL_MS,
    statusPollIntervalMs = DEFAULT_STATUS_POLL_INTERVAL_MS,
} = {}) => {
    if (workerPromise) {
        logger.warn("Refund worker is already running");

        return stopRefundWorker;
    }

    if (
        !Number.isFinite(executionPollIntervalMs) ||
        executionPollIntervalMs < 1
    ) {
        throw new Error(
            "executionPollIntervalMs must be a positive number"
        );
    }

    if (
        !Number.isFinite(recoveryPollIntervalMs) ||
        recoveryPollIntervalMs < 1
    ) {
        throw new Error(
            "recoveryPollIntervalMs must be a positive number"
        );
    }

    if (
        !Number.isFinite(statusPollIntervalMs) ||
        statusPollIntervalMs < 1
    ) {
        throw new Error(
            "statusPollIntervalMs must be a positive number"
        );
    }

    stopRequested = false;

    logger.info("Starting refund worker", {
        executionPollIntervalMs,
        recoveryPollIntervalMs,
        statusPollIntervalMs,
    });

    workerPromise = Promise.all([
        runWorkerLoop({
            name: "Refund execution worker",
            processTask: processOnePendingRefund,
            pollIntervalMs: executionPollIntervalMs,
        }),

        runWorkerLoop({
            name: "Refund recovery worker",
            processTask: reconcileOneStaleRefund,
            pollIntervalMs: recoveryPollIntervalMs,
        }),

        runWorkerLoop({
            name: "Refund status polling worker",
            processTask: pollOneInitiatedRefund,
            pollIntervalMs: statusPollIntervalMs,
        }),
    ]).finally(() => {
        workerPromise = null;
    });

    return stopRefundWorker;
};

export const stopRefundWorker = async () => {
    if (!workerPromise) {
        return;
    }

    logger.info("Stopping refund worker");

    stopRequested = true;
    wakeAllSleepers();

    // Wait for in-flight Razorpay calls and database operations.
    await workerPromise;

    logger.info("Refund worker stopped");
};
