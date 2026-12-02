import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    processOnePendingRefund: vi.fn(),
    reconcileOneStaleRefund: vi.fn(),
    pollOneInitiatedRefund: vi.fn(),
    loggerInfo: vi.fn(),
    loggerWarn: vi.fn(),
    loggerError: vi.fn(),
}));

vi.mock("../../src/modules/refunds/refund-execution.service.js", () => ({
    processOnePendingRefund: mocks.processOnePendingRefund,
}));
vi.mock("../../src/modules/refunds/refund-reconciliation.service.js", () => ({
    reconcileOneStaleRefund: mocks.reconcileOneStaleRefund,
}));
vi.mock("../../src/modules/refunds/refund-status-polling.service.js", () => ({
    pollOneInitiatedRefund: mocks.pollOneInitiatedRefund,
}));
vi.mock("../../src/shared/logger/logger.js", () => ({
    default: {
        info: mocks.loggerInfo,
        warn: mocks.loggerWarn,
        error: mocks.loggerError,
    },
}));

const flushMicrotasks = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
};

const deferred = () => {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
};

describe("Refund worker", () => {
    let startRefundWorker;

    beforeEach(async () => {
        vi.resetAllMocks();
        vi.resetModules();
        vi.useRealTimers();

        mocks.processOnePendingRefund.mockResolvedValue({ processed: false });
        mocks.reconcileOneStaleRefund.mockResolvedValue({ processed: false });
        mocks.pollOneInitiatedRefund.mockResolvedValue({ processed: false });

        ({ startRefundWorker } = await import(
            "../../src/modules/refunds/refund.worker.js"
        ));
    });

    it("starts execution, recovery, and status-polling loops", async () => {
        const stop = startRefundWorker({
            executionPollIntervalMs: 10_000,
            recoveryPollIntervalMs: 10_000,
            statusPollIntervalMs: 10_000,
        });

        expect(mocks.processOnePendingRefund).toHaveBeenCalledOnce();
        expect(mocks.reconcileOneStaleRefund).toHaveBeenCalledOnce();
        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledOnce();
        await stop();
    });

    it("does not start duplicate loops when startRefundWorker is called twice", async () => {
        const firstStop = startRefundWorker();
        const secondStop = startRefundWorker();

        expect(secondStop).toBe(firstStop);
        expect(mocks.processOnePendingRefund).toHaveBeenCalledOnce();
        expect(mocks.reconcileOneStaleRefund).toHaveBeenCalledOnce();
        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledOnce();
        expect(mocks.loggerWarn).toHaveBeenCalledWith(
            "Refund worker is already running"
        );

        await firstStop();
    });

    it("stops all loops when the returned stop function is called", async () => {
        const stop = startRefundWorker({
            executionPollIntervalMs: 10_000,
            recoveryPollIntervalMs: 10_000,
            statusPollIntervalMs: 10_000,
        });

        await stop();
        await flushMicrotasks();

        expect(mocks.processOnePendingRefund).toHaveBeenCalledOnce();
        expect(mocks.reconcileOneStaleRefund).toHaveBeenCalledOnce();
        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledOnce();
        expect(mocks.loggerInfo).toHaveBeenCalledWith("Refund worker stopped");
    });

    it("wakes sleeping loops during shutdown", async () => {
        const stop = startRefundWorker({
            executionPollIntervalMs: 60_000,
            recoveryPollIntervalMs: 60_000,
            statusPollIntervalMs: 60_000,
        });

        await flushMicrotasks();
        await stop();

        expect(mocks.processOnePendingRefund).toHaveBeenCalledOnce();
        expect(mocks.reconcileOneStaleRefund).toHaveBeenCalledOnce();
        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledOnce();
        expect(mocks.loggerInfo).toHaveBeenCalledWith("Refund worker stopped");
    });

    it("waits for in-flight processing before resolving shutdown", async () => {
        const execution = deferred();
        const recovery = deferred();
        const polling = deferred();

        mocks.processOnePendingRefund.mockReturnValue(execution.promise);
        mocks.reconcileOneStaleRefund.mockReturnValue(recovery.promise);
        mocks.pollOneInitiatedRefund.mockReturnValue(polling.promise);

        const stop = startRefundWorker();
        let shutdownResolved = false;
        const shutdown = stop().then(() => { shutdownResolved = true; });

        await flushMicrotasks();
        expect(shutdownResolved).toBe(false);

        execution.resolve({ processed: true });
        await flushMicrotasks();
        expect(shutdownResolved).toBe(false);

        recovery.resolve({ processed: true });
        await flushMicrotasks();
        expect(shutdownResolved).toBe(false);

        polling.resolve({ processed: true });
        await shutdown;
        expect(shutdownResolved).toBe(true);
    });

    it("logs a processing error and continues after the polling interval", async () => {
        vi.useFakeTimers();

        mocks.pollOneInitiatedRefund
            .mockRejectedValueOnce(new Error("temporary polling failure"))
            .mockResolvedValue({ processed: false });

        const stop = startRefundWorker({
            executionPollIntervalMs: 100,
            recoveryPollIntervalMs: 100,
            statusPollIntervalMs: 100,
        });

        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledOnce();
        await flushMicrotasks();

        expect(mocks.loggerError).toHaveBeenCalledWith(
            "Refund status polling worker failed",
            { message: "temporary polling failure" }
        );

        await vi.advanceTimersByTimeAsync(100);
        expect(mocks.pollOneInitiatedRefund).toHaveBeenCalledTimes(2);

        await stop();
    });

    it.each([
        ["executionPollIntervalMs", { executionPollIntervalMs: 0 }],
        ["executionPollIntervalMs", { executionPollIntervalMs: -1 }],
        ["executionPollIntervalMs", { executionPollIntervalMs: Number.NaN }],
        ["executionPollIntervalMs", { executionPollIntervalMs: Number.POSITIVE_INFINITY }],
        ["recoveryPollIntervalMs", { recoveryPollIntervalMs: 0 }],
        ["recoveryPollIntervalMs", { recoveryPollIntervalMs: -1 }],
        ["recoveryPollIntervalMs", { recoveryPollIntervalMs: Number.NaN }],
        ["recoveryPollIntervalMs", { recoveryPollIntervalMs: Number.POSITIVE_INFINITY }],
        ["statusPollIntervalMs", { statusPollIntervalMs: 0 }],
        ["statusPollIntervalMs", { statusPollIntervalMs: -1 }],
        ["statusPollIntervalMs", { statusPollIntervalMs: Number.NaN }],
        ["statusPollIntervalMs", { statusPollIntervalMs: Number.POSITIVE_INFINITY }],
    ])("rejects an invalid %s", async (optionName, options) => {
        expect(() => startRefundWorker(options)).toThrow(
            `${optionName} must be a positive number`
        );
        expect(mocks.processOnePendingRefund).not.toHaveBeenCalled();
        expect(mocks.reconcileOneStaleRefund).not.toHaveBeenCalled();
        expect(mocks.pollOneInitiatedRefund).not.toHaveBeenCalled();
    });
});
