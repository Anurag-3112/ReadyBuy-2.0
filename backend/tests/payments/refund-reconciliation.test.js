
import mongoose from "mongoose";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    findPaymentByOrderId: vi.fn(),
    markPaymentAsPaid: vi.fn(),
    findOrderById: vi.fn(),
    cancelPendingOrder: vi.fn(),
    confirmPendingOrder: vi.fn(),
    finalizeReservationInSession: vi.fn(),
    createRefundReconciliation: vi.fn(),
    findRefundReconciliationByPayment: vi.fn(),
    createOutboxEvent: vi.fn(),
    consumeCouponService: vi.fn(),
    fulfillOrder: vi.fn(),
}));

vi.mock("../../src/modules/payments/payment.repository.js", () => ({
    findPaymentByOrderId: mocks.findPaymentByOrderId,
    markPaymentAsPaid: mocks.markPaymentAsPaid,
}));

vi.mock("../../src/modules/orders/order.repository.js", () => ({
    findOrderById: mocks.findOrderById,
    cancelPendingOrder: mocks.cancelPendingOrder,
    confirmPendingOrder: mocks.confirmPendingOrder,
}));

vi.mock("../../src/modules/reservations/reservation.lifecycle.service.js", () => ({
    finalizeReservationInSession: mocks.finalizeReservationInSession,
}));

vi.mock("../../src/modules/refunds/refund-reconciliation.repository.js", () => ({
    createRefundReconciliation: mocks.createRefundReconciliation,
    findRefundReconciliationByPayment:
        mocks.findRefundReconciliationByPayment,
}));

vi.mock("../../src/modules/outbox/outbox-event.repository.js", () => ({
    createOutboxEvent: mocks.createOutboxEvent,
}));

vi.mock("../../src/modules/coupons/coupon.service.js", () => ({
    consumeCouponService: mocks.consumeCouponService,
}));

vi.mock("../../src/modules/orders/order.fulfillment.service.js", () => ({
    fulfillOrder: mocks.fulfillOrder,
}));

import {
    finalizeSuccessfulPayment,
} from "../../src/modules/payments/payment.service.js";

const paymentId = "507f1f77bcf86cd799439014";
const orderId = "507f1f77bcf86cd799439011";
const userId = "507f1f77bcf86cd799439010";
const gatewayPaymentId = "pay_test_1";
const refundTaskId = "507f1f77bcf86cd799439099";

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
    gatewayPaymentId: null,
    gatewaySignature: null,
    ...overrides,
});

const orderFixture = (status = "PENDING") => ({
    _id: orderId,
    user: { _id: userId },
    status,
    coupon: null,
    items: [
        {
            product: "507f1f77bcf86cd799439012",
            name: "Test Shirt",
            size: "M",
            price: 1000,
            quantity: 1,
        },
    ],
});

const refundTaskFixture = (overrides = {}) => ({
    _id: {
        toString: () => refundTaskId,
    },
    payment: {
        toString: () => paymentId,
    },
    order: {
        toString: () => orderId,
    },
    gatewayPaymentId,
    amountPaise: 100000,
    currency: "INR",
    status: "PENDING",
    attempts: 0,
    ...overrides,
});

describe("Refund reconciliation", () => {
    let session;

    beforeEach(() => {
        vi.resetAllMocks();

        session = {
            withTransaction: vi.fn(async (callback) => callback()),
            endSession: vi.fn().mockResolvedValue(undefined),
        };

        vi.spyOn(mongoose, "startSession").mockResolvedValue(session);

        mocks.findPaymentByOrderId.mockResolvedValue(paymentFixture());

        mocks.markPaymentAsPaid.mockImplementation(async (_id, fields) => ({
            ...paymentFixture(),
            ...fields,
            status: "PAID",
        }));

        mocks.findOrderById.mockResolvedValue(orderFixture("PENDING"));

        mocks.cancelPendingOrder.mockResolvedValue(
            orderFixture("CANCELLED")
        );

        mocks.confirmPendingOrder.mockResolvedValue(
            orderFixture("CONFIRMED")
        );

        mocks.finalizeReservationInSession.mockResolvedValue({
            status: "COMMITTED",
        });

        mocks.findRefundReconciliationByPayment.mockResolvedValue(null);

        mocks.createRefundReconciliation.mockResolvedValue(
            refundTaskFixture()
        );

        mocks.createOutboxEvent.mockResolvedValue({
            eventId: `payment.refund_required:${paymentId}`,
            eventType: "PAYMENT_REFUND_REQUIRED",
            status: "PENDING",
        });

        mocks.consumeCouponService.mockResolvedValue(true);

        mocks.fulfillOrder.mockResolvedValue({
            order: orderFixture("CONFIRMED"),
            fulfillmentQueued: true,
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // 1. Late captured payment
    it("creates a pending refund task when payment succeeds after reservation expiry", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "EXPIRED",
        });

        const result = await finalizeSuccessfulPayment({
            payment: paymentFixture(),
            razorpayPaymentId: gatewayPaymentId,
        });

        expect(mocks.markPaymentAsPaid).toHaveBeenCalledWith(
            paymentId,
            expect.objectContaining({
                gatewayPaymentId,
                session,
            })
        );

        expect(mocks.cancelPendingOrder).toHaveBeenCalledWith(
            orderId,
            session
        );

        expect(mocks.createRefundReconciliation).toHaveBeenCalledWith(
            expect.objectContaining({
                payment: paymentId,
                order: orderId,
                gatewayPaymentId,
                amountPaise: 100000,
                currency: "INR",
                status: "PENDING",
                attempts: 0,
            }),
            session
        );

        expect(mocks.createOutboxEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                eventId: `payment.refund_required:${paymentId}`,
                eventType: "PAYMENT_REFUND_REQUIRED",
                aggregateType: "Payment",
                aggregateId: paymentId,
                payload: expect.objectContaining({
                    reconciliationId: refundTaskId,
                    paymentId,
                    orderId,
                    gatewayPaymentId,
                    amountPaise: 100000,
                    currency: "INR",
                }),
            }),
            session
        );

        expect(result.payment.status).toBe("PAID");
        expect(result.order.status).toBe("CANCELLED");
        expect(result.requiresRefundReconciliation).toBe(true);

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();

        expect(session.withTransaction).toHaveBeenCalledTimes(1);
        expect(session.endSession).toHaveBeenCalledTimes(1);
    });

    // 2. Outbox creation failure
    it("aborts finalization when refund outbox creation fails", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "EXPIRED",
        });

        mocks.createOutboxEvent.mockRejectedValueOnce(
            new Error("Outbox persistence failed")
        );

        await expect(
            finalizeSuccessfulPayment({
                payment: paymentFixture(),
                razorpayPaymentId: gatewayPaymentId,
            })
        ).rejects.toThrow("Outbox persistence failed");

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();
        expect(mocks.cancelPendingOrder).toHaveBeenCalled();
        expect(mocks.createRefundReconciliation).toHaveBeenCalled();

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();

        expect(session.withTransaction).toHaveBeenCalledTimes(1);
        expect(session.endSession).toHaveBeenCalledTimes(1);
    });

    // 3. Refund reconciliation creation failure
    it("aborts finalization when refund reconciliation creation fails", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "EXPIRED",
        });

        mocks.createRefundReconciliation.mockRejectedValueOnce(
            new Error("Refund task persistence failed")
        );

        await expect(
            finalizeSuccessfulPayment({
                payment: paymentFixture(),
                razorpayPaymentId: gatewayPaymentId,
            })
        ).rejects.toThrow("Refund task persistence failed");

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();
        expect(mocks.cancelPendingOrder).toHaveBeenCalled();
        expect(mocks.createRefundReconciliation).toHaveBeenCalled();

        expect(mocks.createOutboxEvent).not.toHaveBeenCalled();
        expect(mocks.fulfillOrder).not.toHaveBeenCalled();

        expect(session.withTransaction).toHaveBeenCalledTimes(1);
        expect(session.endSession).toHaveBeenCalledTimes(1);
    });

    // 4. Duplicate finalization
    it("does not create duplicate refund tasks or outbox events for an existing refund task", async () => {
        mocks.finalizeReservationInSession.mockResolvedValue({
            status: "EXPIRED",
        });

        mocks.findRefundReconciliationByPayment.mockResolvedValue(
            refundTaskFixture()
        );

        const result = await finalizeSuccessfulPayment({
            payment: paymentFixture({
                status: "PAID",
                gatewayPaymentId,
            }),
            razorpayPaymentId: gatewayPaymentId,
        });

        expect(mocks.findRefundReconciliationByPayment).toHaveBeenCalledWith(
            paymentId,
            session
        );

        expect(mocks.createRefundReconciliation).not.toHaveBeenCalled();

        expect(mocks.createOutboxEvent).not.toHaveBeenCalled();

        expect(result.requiresRefundReconciliation).toBe(true);
        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
    });

    // 5. Missing gateway payment ID
    it("rejects refund reconciliation when gateway payment ID is missing", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "EXPIRED",
        });

        mocks.markPaymentAsPaid.mockResolvedValueOnce(
            paymentFixture({
                status: "PAID",
                gatewayPaymentId: null,
            })
        );

        await expect(
            finalizeSuccessfulPayment({
                payment: paymentFixture(),
                razorpayPaymentId: null,
            })
        ).rejects.toThrow(
            "Gateway payment ID is required for refund reconciliation"
        );

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();

        expect(mocks.cancelPendingOrder).toHaveBeenCalled();

        expect(mocks.createRefundReconciliation).not.toHaveBeenCalled();

        expect(mocks.createOutboxEvent).not.toHaveBeenCalled();

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
    });

    // 6. Normal successful reservation
    it("does not create refund reconciliation when reservation commits successfully", async () => {
        mocks.finalizeReservationInSession.mockResolvedValueOnce({
            status: "COMMITTED",
        });

        const result = await finalizeSuccessfulPayment({
            payment: paymentFixture(),
            razorpayPaymentId: gatewayPaymentId,
        });

        expect(mocks.markPaymentAsPaid).toHaveBeenCalled();

        expect(mocks.confirmPendingOrder).toHaveBeenCalledWith(
            orderId,
            session
        );

        expect(mocks.createOutboxEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                eventId: `order.confirmed:${orderId}`,
                eventType: "ORDER_CONFIRMED",
                aggregateType: "Order",
            }),
            session
        );

        expect(mocks.findRefundReconciliationByPayment).not.toHaveBeenCalled();

        expect(mocks.createRefundReconciliation).not.toHaveBeenCalled();

        expect(mocks.fulfillOrder).toHaveBeenCalledWith(
            orderId,
            userId
        );

        expect(result.requiresRefundReconciliation).toBe(false);
    });
});
