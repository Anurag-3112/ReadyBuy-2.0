
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
    publishNextOutboxEvent: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
}));

vi.mock("../../src/modules/outbox/outbox.publisher.js", () => ({
    publishNextOutboxEvent: mocks.publishNextOutboxEvent,
}));

vi.mock("../../src/shared/logger/logger.js", () => ({
    default: {
        info: mocks.info,
        warn: mocks.warn,
        error: mocks.error,
    },
}));

import {
    startOutboxWorker,
    stopOutboxWorker,
} from "../../src/modules/outbox/outbox.worker.js";

describe("outbox.worker", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.publishNextOutboxEvent.mockReset();
        mocks.publishNextOutboxEvent.mockResolvedValue(false);
    });

    afterEach(async () => {
        await stopOutboxWorker();
        vi.useRealTimers();
    });

    it("starts polling and stops cleanly", async () => {
        const stop = startOutboxWorker({
            pollIntervalMs: 10_000,
        });

        await vi.waitFor(() => {
            expect(mocks.publishNextOutboxEvent).toHaveBeenCalledTimes(1);
        });

        await stop();

        expect(mocks.publishNextOutboxEvent).toHaveBeenCalledTimes(1);
    });

    it("does not start a duplicate loop", async () => {
        const stopA = startOutboxWorker({
            pollIntervalMs: 10_000,
        });

        const stopB = startOutboxWorker({
            pollIntervalMs: 10_000,
        });

        expect(stopB).toBe(stopA);

        await vi.waitFor(() => {
            expect(mocks.publishNextOutboxEvent).toHaveBeenCalledTimes(1);
        });

        await stopA();

        expect(mocks.warn).toHaveBeenCalledWith(
            "Outbox worker is already running"
        );
    });

    it("continues polling after a publishing error", async () => {
        vi.useFakeTimers();

        mocks.publishNextOutboxEvent
            .mockRejectedValueOnce(new Error("RabbitMQ unavailable"))
            .mockResolvedValue(false);

        const stop = startOutboxWorker({
            pollIntervalMs: 1000,
        });

        // Allow the first publishing attempt to reject and be logged.
        await vi.advanceTimersByTimeAsync(0);

        expect(mocks.error).toHaveBeenCalledWith(
            "Outbox worker failed to publish an event",
            { message: "RabbitMQ unavailable" }
        );

        // Advance the retry/poll delay.
        await vi.advanceTimersByTimeAsync(1000);

        expect(mocks.publishNextOutboxEvent).toHaveBeenCalledTimes(2);

        await stop();
    });

    it("rejects an invalid polling interval", () => {
        expect(() =>
            startOutboxWorker({ pollIntervalMs: 0 })
        ).toThrow("pollIntervalMs must be a positive number");
    });
});
