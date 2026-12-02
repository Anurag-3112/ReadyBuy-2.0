
import crypto from "node:crypto";
import mongoose from "mongoose";
import {
    beforeEach,
    afterEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
    razorpayOrderCreate: vi.fn(),
    createPayment: vi.fn(),
    findPaymentByOrderId: vi.fn(),
    findPaymentByGatewayOrderId: vi.fn(),
    markPaymentAsPaid: vi.fn(),
    updatePayment: vi.fn(),

    claimEvent: vi.fn(),
    markEventProcessed: vi.fn(),
    markEventFailed: vi.fn(),

    findOrderById: vi.fn(),
    confirmPendingOrder: vi.fn(),
    cancelPendingOrder: vi.fn(),
    fulfillOrder: vi.fn(),
    consumeCouponService: vi.fn(),
    finalizeReservationInSession: vi.fn(),
    createOutboxEvent: vi.fn(),
    findRefundReconciliationByPayment: vi.fn(),
    createRefundReconciliation: vi.fn(),
}));

vi.mock("razorpay", () => ({
    default: class RazorpayMock {
        constructor() {
            this.orders = {
                create: mocks.razorpayOrderCreate,
            };
        }
    },
}));

vi.mock("../../src/config/env.js", () => ({
    default: {
        razorpay: {
            keyId: "rzp_test_key",
            keySecret: "unit_test_key_secret",
            webhookSecret: "unit_test_webhook_secret",
        },
    },
}));

vi.mock("../../src/modules/payments/payment.repository.js", () => ({
    createPayment: mocks.createPayment,
    findPaymentByOrderId: mocks.findPaymentByOrderId,
    findPaymentByGatewayOrderId: mocks.findPaymentByGatewayOrderId,
    markPaymentAsPaid: mocks.markPaymentAsPaid,
    updatePayment: mocks.updatePayment,
}));

vi.mock("../../src/modules/payments/payment-event.repository.js", () => ({
    claimEvent: mocks.claimEvent,
    markEventProcessed: mocks.markEventProcessed,
    markEventFailed: mocks.markEventFailed,
}));

vi.mock("../../src/modules/orders/order.repository.js", () => ({
    findOrderById: mocks.findOrderById,
    confirmPendingOrder: mocks.confirmPendingOrder,
    cancelPendingOrder: mocks.cancelPendingOrder,
}));

vi.mock("../../src/modules/orders/order.fulfillment.service.js", () => ({
    fulfillOrder: mocks.fulfillOrder,
}));

vi.mock("../../src/modules/coupons/coupon.service.js", () => ({
    consumeCouponService: mocks.consumeCouponService,
}));

vi.mock("../../src/modules/reservations/reservation.lifecycle.service.js", () => ({
    finalizeReservationInSession: mocks.finalizeReservationInSession,
}));

vi.mock("../../src/modules/outbox/outbox-event.repository.js", () => ({
    createOutboxEvent: mocks.createOutboxEvent,
}));

vi.mock("../../src/modules/refunds/refund-reconciliation.repository.js", () => ({
    findRefundReconciliationByPayment:
        mocks.findRefundReconciliationByPayment,
    createRefundReconciliation:
        mocks.createRefundReconciliation,
}));

import {
    createRazorpayOrder,
    verifyRazorpayPayment,
    verifyWebhookSignature,
    processWebhook,
} from "../../src/modules/payments/payment.service.js";

const orderId = "507f1f77bcf86cd799439011";
const userId = "507f1f77bcf86cd799439010";
const productId = "507f1f77bcf86cd799439012";
const paymentId = "507f1f77bcf86cd799439014";

const paymentFixture = (overrides = {}) => ({
    _id: paymentId,
    order: orderId,
    user: userId,
    amount: 1000,
    currency: "INR",
    method: "RAZORPAY",
    gateway: "RAZORPAY",
    status: "CREATED",
    gatewayOrderId: "rzp_order_test_1",
    ...overrides,
});

const orderFixture = (status = "PENDING") => ({
    _id: orderId,
    user: { _id: userId },
    status,
    coupon: null,
    items: [{
        product: productId,
        name: "Test Shirt",
        size: "M",
        price: 1000,
        quantity: 1,
    }],
});

const signPayment = (razorpayOrderId, razorpayPaymentId) =>
    crypto
        .createHmac("sha256", "unit_test_key_secret")
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest("hex");

const capturedPaymentPayload = ({
    id = "pay_test_1",
    order_id = "rzp_order_test_1",
    amount = 100000,
    currency = "INR",
} = {}) => ({
    payload: {
        payment: {
            entity: {
                id,
                order_id,
                amount,
                currency,
            },
        },
    },
});

describe("Payment service", () => {
    let session;

    beforeEach(() => {
        vi.resetAllMocks();

        session = {
            withTransaction: vi.fn(async (callback) => callback()),
            endSession: vi.fn().mockResolvedValue(undefined),
        };

        vi.spyOn(mongoose, "startSession").mockResolvedValue(session);

        mocks.razorpayOrderCreate.mockResolvedValue({
            id: "rzp_order_test_1",
            amount: 100000,
            currency: "INR",
        });

        mocks.findPaymentByOrderId.mockResolvedValue(paymentFixture());
        mocks.findPaymentByGatewayOrderId.mockResolvedValue(paymentFixture());

        mocks.findRefundReconciliationByPayment.mockResolvedValue(null);

        mocks.createRefundReconciliation.mockResolvedValue({
            _id: {
                toString: () => "refund_task_test_1",
            },
        });

        mocks.markPaymentAsPaid.mockImplementation(async (_id, fields) => ({
            ...paymentFixture(),
            ...fields,
            status: "PAID",
        }));

        mocks.findOrderById.mockResolvedValue(orderFixture("PENDING"));

        mocks.confirmPendingOrder.mockResolvedValue(
            orderFixture("CONFIRMED")
        );

        mocks.cancelPendingOrder.mockResolvedValue({
            ...orderFixture("CANCELLED"),
            status: "CANCELLED",
        });

        mocks.finalizeReservationInSession.mockResolvedValue({
            status: "COMMITTED",
        });

        mocks.createOutboxEvent.mockResolvedValue({
            eventId: `order.confirmed:${orderId}`,
            eventType: "ORDER_CONFIRMED",
            status: "PENDING",
        });

        mocks.fulfillOrder.mockResolvedValue({
            order: orderFixture("CONFIRMED"),
            fulfillmentQueued: true,
        });

        mocks.consumeCouponService.mockResolvedValue(true);

        // Default: this request successfully claims the webhook event.
        mocks.claimEvent.mockResolvedValue({
            status: "CLAIMED",
            lockToken: "test-lock-token",
            event: {
                eventId: "event-test-1",
            },
        });

        mocks.markEventProcessed.mockResolvedValue({
            eventId: "event-test-1",
            processed: true,
        });

        mocks.markEventFailed.mockResolvedValue({
            eventId: "event-test-1",
            processed: false,
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("converts rupees to paise when creating a Razorpay order", async () => {
        await createRazorpayOrder({
            orderId,
            amount: 499.99,
            currency: "INR",
        });

        expect(mocks.razorpayOrderCreate).toHaveBeenCalledWith({
            amount: 49999,
            currency: "INR",
            receipt: `readybuy_${orderId}`,
        });
    });

    it("rejects a zero amount", async () => {
        await expect(
            createRazorpayOrder({ orderId, amount: 0 })
        ).rejects.toThrow("Invalid payment amount");

        expect(mocks.razorpayOrderCreate).not.toHaveBeenCalled();
    });

    it("verifies a valid signature and creates an outbox event", async () => {
        const razorpayPaymentId = "pay_test_1";
        const razorpaySignature = signPayment(
            "rzp_order_test_1",
            razorpayPaymentId
        );

        const result = await verifyRazorpayPayment({
            orderId,
            userId,
            razorpayOrderId: "rzp_order_test_1",
            razorpayPaymentId,
            razorpaySignature,
        });

        expect(mocks.finalizeReservationInSession).toHaveBeenCalledWith({
            orderId,
            action: "COMMIT",
            session,
        });

        expect(mocks.markPaymentAsPaid).toHaveBeenCalledWith(
            paymentId,
            {
                gatewayPaymentId: razorpayPaymentId,
                gatewaySignature: razorpaySignature,
                session,
            }
        );

        expect(mocks.confirmPendingOrder).toHaveBeenCalledWith(
            orderId,
            session
        );

        expect(mocks.createOutboxEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                eventId: `order.confirmed:${orderId}`,
                eventType: "ORDER_CONFIRMED",
                aggregateType: "Order",
                aggregateId: orderId,
                payload: {
                    orderId,
                    items: [{
                        product: productId,
                        size: "M",
                        quantity: 1,
                    }],
                },
            }),
            session
        );

        expect(session.withTransaction).toHaveBeenCalledTimes(1);
        expect(session.endSession).toHaveBeenCalled();

        expect(mocks.fulfillOrder).toHaveBeenCalledWith(
            orderId,
            userId
        );

        expect(result.payment.status).toBe("PAID");
        expect(result.order.status).toBe("CONFIRMED");
        expect(result.alreadyPaid).toBe(false);
    });

    it("rejects an invalid signature without marking payment paid", async () => {
        await expect(
            verifyRazorpayPayment({
                orderId,
                userId,
                razorpayOrderId: "rzp_order_test_1",
                razorpayPaymentId: "pay_test_1",
                razorpaySignature: "not-a-valid-signature",
            })
        ).rejects.toThrow("Invalid Razorpay payment signature");

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();
        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
    });

    it("rejects verification from a different user", async () => {
        await expect(
            verifyRazorpayPayment({
                orderId,
                userId: "507f1f77bcf86cd799439099",
                razorpayOrderId: "rzp_order_test_1",
                razorpayPaymentId: "pay_test_1",
                razorpaySignature: signPayment(
                    "rzp_order_test_1",
                    "pay_test_1"
                ),
            })
        ).rejects.toThrow("Unauthorized payment verification");

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();
    });

    it("rejects a mismatched Razorpay order ID", async () => {
        await expect(
            verifyRazorpayPayment({
                orderId,
                userId,
                razorpayOrderId: "rzp_wrong_order",
                razorpayPaymentId: "pay_test_1",
                razorpaySignature: signPayment(
                    "rzp_wrong_order",
                    "pay_test_1"
                ),
            })
        ).rejects.toThrow("Razorpay order mismatch");

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();
    });

    it("rejects when the local payment does not exist", async () => {
        mocks.findPaymentByOrderId.mockResolvedValueOnce(null);

        await expect(
            verifyRazorpayPayment({
                orderId: "507f1f77bcf86cd799439099",
                userId,
                razorpayOrderId: "rzp_order_test_1",
                razorpayPaymentId: "pay_test_1",
                razorpaySignature: signPayment(
                    "rzp_order_test_1",
                    "pay_test_1"
                ),
            })
        ).rejects.toThrow("Payment not found");
    });

    it("accepts a valid webhook signature", () => {
        const rawBody = Buffer.from("{\"event\":\"payment.captured\"}");

        const signature = crypto
            .createHmac("sha256", "unit_test_webhook_secret")
            .update(rawBody)
            .digest("hex");

        expect(
            verifyWebhookSignature({ rawBody, signature })
        ).toBe(true);
    });

    it("rejects an invalid webhook signature", () => {
        expect(() =>
            verifyWebhookSignature({
                rawBody: Buffer.from("{\"event\":\"payment.captured\"}"),
                signature: "invalid-signature",
            })
        ).toThrow("Invalid Razorpay webhook signature");
    });

    it("does not process a webhook event that has already been processed", async () => {
        mocks.claimEvent.mockResolvedValueOnce({
            status: "ALREADY_PROCESSED",
            event: {
                eventId: "event-1",
                processed: true,
            },
        });

        const result = await processWebhook({
            eventId: "event-1",
            event: "payment.captured",
            payload: {},
        });

        expect(result).toEqual({
            duplicate: true,
            processed: true,
        });

        expect(mocks.claimEvent).toHaveBeenCalledWith({
            eventId: "event-1",
            event: "payment.captured",
        });

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();
        expect(mocks.markEventProcessed).not.toHaveBeenCalled();
    });

    it("does not process a webhook event while another request owns its lease", async () => {
        mocks.claimEvent.mockResolvedValueOnce({
            status: "IN_PROGRESS",
            event: {
                eventId: "event-in-progress",
                processed: false,
                processing: true,
            },
        });

        const result = await processWebhook({
            eventId: "event-in-progress",
            event: "payment.captured",
            payload: {},
        });

        expect(result).toEqual({
            duplicate: true,
            processed: false,
            inProgress: true,
        });

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();
        expect(mocks.markEventProcessed).not.toHaveBeenCalled();
    });

    it("processes a previously failed event after it is reclaimed", async () => {
        mocks.claimEvent.mockResolvedValueOnce({
            status: "CLAIMED",
            lockToken: "retry-lock-token",
            event: {
                eventId: "event-retry",
                processed: false,
                attempts: 2,
            },
        });

        const result = await processWebhook({
            eventId: "event-retry",
            event: "payment.captured",
            payload: capturedPaymentPayload(),
        });

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();

        expect(mocks.markEventProcessed).toHaveBeenCalledWith({
            eventId: "event-retry",
            lockToken: "retry-lock-token",
        });

        expect(result).toEqual({
            duplicate: false,
            processed: true,
        });
    });

    it("rejects a captured-payment webhook with an amount mismatch", async () => {
        await expect(
            processWebhook({
                eventId: "event-bad-amount",
                event: "payment.captured",
                payload: capturedPaymentPayload({
                    amount: 50000,
                }),
            })
        ).rejects.toThrow("Webhook payment amount mismatch");

        expect(mocks.markPaymentAsPaid).not.toHaveBeenCalled();

        expect(mocks.markEventFailed).toHaveBeenCalledWith({
            eventId: "event-bad-amount",
            lockToken: "test-lock-token",
            error: expect.any(Error),
        });

        expect(mocks.markEventProcessed).not.toHaveBeenCalled();
    });

    it("processes a valid captured-payment webhook", async () => {
        const result = await processWebhook({
            eventId: "event-good-payment",
            event: "payment.captured",
            payload: capturedPaymentPayload(),
        });

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();
        expect(mocks.createOutboxEvent).toHaveBeenCalled();

        expect(mocks.fulfillOrder).toHaveBeenCalledWith(
            orderId,
            userId
        );

        expect(mocks.markEventProcessed).toHaveBeenCalledWith({
            eventId: "event-good-payment",
            lockToken: "test-lock-token",
        });

        expect(result).toEqual({
            duplicate: false,
            processed: true,
        });
    });

    it("marks a webhook attempt failed when payment finalization throws", async () => {
        const error = new Error("Database unavailable");

        mocks.finalizeReservationInSession.mockRejectedValueOnce(error);

        await expect(
            processWebhook({
                eventId: "event-finalization-failed",
                event: "payment.captured",
                payload: capturedPaymentPayload(),
            })
        ).rejects.toThrow("Database unavailable");

        expect(mocks.markEventFailed).toHaveBeenCalledWith({
            eventId: "event-finalization-failed",
            lockToken: "test-lock-token",
            error,
        });

        expect(mocks.markEventProcessed).not.toHaveBeenCalled();
    });

    it("rejects completion when the webhook processing lease has been lost", async () => {
        mocks.markEventProcessed.mockResolvedValueOnce(null);

        await expect(
            processWebhook({
                eventId: "event-lost-lock",
                event: "payment.captured",
                payload: capturedPaymentPayload(),
            })
        ).rejects.toThrow(
            "Webhook processing lease was lost before completion"
        );

        expect(mocks.markEventFailed).toHaveBeenCalledWith({
            eventId: "event-lost-lock",
            lockToken: "test-lock-token",
            error: expect.any(Error),
        });
    });

    it("creates a refund reconciliation task when the reservation has expired", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "EXPIRED",
        });

        mocks.cancelPendingOrder.mockResolvedValueOnce({
            ...orderFixture("CANCELLED"),
            status: "CANCELLED",
        });

        const result = await verifyRazorpayPayment({
            orderId,
            userId,
            razorpayOrderId: "rzp_order_test_1",
            razorpayPaymentId: "pay_test_1",
            razorpaySignature: signPayment(
                "rzp_order_test_1",
                "pay_test_1"
            ),
        });

        expect(mocks.createRefundReconciliation).toHaveBeenCalledTimes(1);

        expect(mocks.createOutboxEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                eventId: `payment.refund_required:${paymentFixture()._id}`,
                eventType: "PAYMENT_REFUND_REQUIRED",
                aggregateType: "Payment",
            }),
            session
        );

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();

        expect(result.requiresRefundReconciliation).toBe(true);
    });
});
