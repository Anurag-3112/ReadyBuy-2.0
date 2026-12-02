
import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// Set the secret before the application and payment service are imported.
vi.hoisted(() => {
    process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret";
});

// Keep the real signature verification implementation.
// Mock only the business-processing boundary.
vi.mock("../../src/modules/payments/payment.service.js", async (importOriginal) => {
    const actual = await importOriginal();

    return {
        ...actual,
        processWebhook: vi.fn(),
    };
});

import app from "../../src/app.js";
import { processWebhook } from "../../src/modules/payments/payment.service.js";

const WEBHOOK_URL = "/api/v1/payments/webhook/razorpay";
const WEBHOOK_SECRET = "test-webhook-secret";

const createSignature = (rawBody) =>
    crypto
        .createHmac("sha256", WEBHOOK_SECRET)
        .update(rawBody)
        .digest("hex");

const createPayload = () =>
    Buffer.from(
        JSON.stringify({
            event: "payment.captured",
            payload: {
                payment: {
                    entity: {
                        id: "pay_test_123",
                        order_id: "order_test_123",
                        amount: 10000,
                        currency: "INR",
                    },
                },
            },
        })
    );

const sendWebhook = (options = {}) => {
    const {
        rawBody = createPayload(),
        signature,
    } = options;

    const eventId = Object.hasOwn(options, "eventId")
        ? options.eventId
        : "evt_test_123";

    const req = request(app)
        .post(WEBHOOK_URL)
        .set("Content-Type", "application/json");

    if (signature !== undefined) {
        req.set("x-razorpay-signature", signature);
    }

    if (eventId !== undefined) {
        req.set("x-razorpay-event-id", eventId);
    }

    return req.send(rawBody.toString("utf8"));
};
describe("Razorpay webhook HTTP integration", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        processWebhook.mockResolvedValue({
            duplicate: false,
            processed: true,
        });
    });

    it("processes a valid signed webhook", async () => {
        const rawBody = createPayload();

        const response = await sendWebhook({
            rawBody,
            signature: createSignature(rawBody),
        });

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(processWebhook).toHaveBeenCalledTimes(1);

        expect(processWebhook).toHaveBeenCalledWith({
            eventId: "evt_test_123",
            event: "payment.captured",
            payload: JSON.parse(rawBody.toString("utf8")),
        });
    });

    it("rejects an invalid signature without processing the event", async () => {
        const rawBody = createPayload();

        const response = await sendWebhook({
            rawBody,
            signature: "0".repeat(64),
        });

        expect(response.status).toBe(400);
        expect(processWebhook).not.toHaveBeenCalled();
    });

    it("rejects a missing signature", async () => {
        const response = await sendWebhook();

        expect(response.status).toBe(400);
        expect(processWebhook).not.toHaveBeenCalled();
    });

    it("rejects a missing event ID", async () => {
        const rawBody = createPayload();

        const response = await sendWebhook({
            rawBody,
            signature: createSignature(rawBody),
            eventId: undefined,
        });

        expect(response.status).toBe(400);
        expect(processWebhook).not.toHaveBeenCalled();
    });

    it("rejects malformed JSON even when its signature is valid", async () => {
        const rawBody = Buffer.from("{\"event\":");

        const response = await sendWebhook({
            rawBody,
            signature: createSignature(rawBody),
        });

        expect(response.status).toBe(400);
        expect(response.body.message).toBe("Invalid webhook JSON payload");
        expect(processWebhook).not.toHaveBeenCalled();
    });

    it("acknowledges an already processed duplicate event", async () => {
        const rawBody = createPayload();

        processWebhook.mockResolvedValue({
            duplicate: true,
            processed: true,
        });

        const response = await sendWebhook({
            rawBody,
            signature: createSignature(rawBody),
        });

        expect(response.status).toBe(200);
        expect(response.body.message).toBe("Webhook already processed");
        expect(processWebhook).toHaveBeenCalledTimes(1);
    });

    it("returns a non-2xx response when event processing fails", async () => {
        const rawBody = createPayload();

        processWebhook.mockRejectedValue(
            Object.assign(new Error("Database temporarily unavailable"), {
                statusCode: 503,
            })
        );

        const response = await sendWebhook({
            rawBody,
            signature: createSignature(rawBody),
        });

        expect(response.status).toBe(503);
        expect(response.body.success).toBe(false);
        expect(processWebhook).toHaveBeenCalledTimes(1);
    });
});
