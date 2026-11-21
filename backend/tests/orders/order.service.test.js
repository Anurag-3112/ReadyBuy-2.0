import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    findCartByUserId: vi.fn(),
    createOrder: vi.fn(),
    findOrdersByUser: vi.fn(),
    findOrderById: vi.fn(),
    findAllOrders: vi.fn(),
    getOrderStats: vi.fn(),
    getRecentOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
    deleteOrder: vi.fn(),
    confirmPendingOrder: vi.fn(),
    createRazorpayOrder: vi.fn(),
    createPaymentRecord: vi.fn(),
    fulfillOrder: vi.fn(),
    applyCouponService: vi.fn(),
    consumeCouponService: vi.fn(),
    reserveOrderInventory: vi.fn(),
    releaseReservation: vi.fn(),
    finalizeReservationInSession: vi.fn(),
    createOutboxEvent: vi.fn(),
}));

vi.mock("../../src/modules/carts/cart.repository.js", () => ({
    findCartByUserId: mocks.findCartByUserId,
}));

vi.mock("../../src/modules/orders/order.repository.js", () => ({
    createOrder: mocks.createOrder,
    findOrdersByUser: mocks.findOrdersByUser,
    findOrderById: mocks.findOrderById,
    findAllOrders: mocks.findAllOrders,
    getOrderStats: mocks.getOrderStats,
    getRecentOrders: mocks.getRecentOrders,
    updateOrderStatus: mocks.updateOrderStatus,
    deleteOrder: mocks.deleteOrder,
    confirmPendingOrder: mocks.confirmPendingOrder,
}));

vi.mock("../../src/modules/payments/payment.service.js", () => ({
    createRazorpayOrder: mocks.createRazorpayOrder,
    createPaymentRecord: mocks.createPaymentRecord,
}));

vi.mock("../../src/modules/orders/order.fulfillment.service.js", () => ({
    fulfillOrder: mocks.fulfillOrder,
}));

vi.mock("../../src/modules/coupons/coupon.service.js", () => ({
    applyCouponService: mocks.applyCouponService,
    consumeCouponService: mocks.consumeCouponService,
}));

vi.mock("../../src/modules/reservations/reservation.service.js", () => ({
    reserveOrderInventory: mocks.reserveOrderInventory,
    releaseReservation: mocks.releaseReservation,
}));

vi.mock("../../src/modules/reservations/reservation.lifecycle.service.js", () => ({
    finalizeReservationInSession: mocks.finalizeReservationInSession,
    releaseReservation: mocks.releaseReservation,
}));

vi.mock("../../src/modules/outbox/outbox-event.repository.js", () => ({
    createOutboxEvent: mocks.createOutboxEvent,
}));

import mongoose from "mongoose";

import {
    createOrderService,
    getOrderByIdService,
    updateOrderStatusService,
} from "../../src/modules/orders/order.service.js";

const userId = "507f1f77bcf86cd799439010";
const orderId = "507f1f77bcf86cd799439011";
const productId = "507f1f77bcf86cd799439012";
const couponId = "507f1f77bcf86cd799439013";

const address = {
    fullName: "Test Customer",
    phone: "9876543210",
    addressLine1: "10 Test Street",
    addressLine2: "",
    city: "Bhopal",
    state: "Madhya Pradesh",
    pincode: "462001",
    country: "India",
};

const cartFixture = () => ({
    items: [{
        product: {
            _id: productId,
            name: "Test Shirt",
            price: {
                original: 1200,
                discounted: 1000,
            },
        },
        size: "M",
        quantity: 2,
    }],
});

const confirmedOrderFixture = (data = {}) => ({
    _id: orderId,
    user: userId,
    status: "CONFIRMED",
    items: [{
        product: productId,
        name: "Test Shirt",
        size: "M",
        price: 1000,
        quantity: 2,
    }],
    ...data,
});

describe("Order service", () => {
    let session;

    beforeEach(() => {
        vi.resetAllMocks();

        // Simulate a MongoDB session without connecting to a database.
        session = {
            withTransaction: vi.fn(async (callback) => callback()),
            endSession: vi.fn().mockResolvedValue(undefined),
        };

        vi.spyOn(mongoose, "startSession").mockResolvedValue(session);

        mocks.findCartByUserId.mockResolvedValue(cartFixture());

        mocks.createOrder.mockImplementation(async (data) => ({
            _id: orderId,
            ...data,
        }));

        mocks.createPaymentRecord.mockImplementation(async (data) => ({
            _id: "507f1f77bcf86cd799439014",
            ...data,
        }));

        mocks.createRazorpayOrder.mockResolvedValue({
            id: "rzp_order_test_1",
            amount: 200000,
            currency: "INR",
        });

        mocks.reserveOrderInventory.mockResolvedValue({
            status: "RESERVED",
        });

        mocks.releaseReservation.mockResolvedValue(true);

        mocks.finalizeReservationInSession.mockResolvedValue({
            status: "COMMITTED",
        });

        mocks.confirmPendingOrder.mockResolvedValue(
            confirmedOrderFixture()
        );

        mocks.createOutboxEvent.mockResolvedValue({
            eventId: `order.confirmed:${orderId}`,
            eventType: "ORDER_CONFIRMED",
            status: "PENDING",
        });

        mocks.fulfillOrder.mockResolvedValue({
            order: confirmedOrderFixture(),
            fulfillmentQueued: true,
        });

        mocks.updateOrderStatus.mockResolvedValue({
            _id: orderId,
            status: "CANCELLED",
        });

        mocks.applyCouponService.mockResolvedValue({
            coupon: {
                _id: couponId,
                code: "SAVE10",
            },
            discount: 100,
            finalTotal: 1900,
        });
    });

    it("rejects an empty cart", async () => {
        mocks.findCartByUserId.mockResolvedValueOnce({
            items: [],
        });

        await expect(
            createOrderService(userId, {
                shippingAddress: address,
                paymentMethod: "COD",
            })
        ).rejects.toThrow("Cart is empty");

        expect(mocks.createOrder).not.toHaveBeenCalled();
    });

    it("rejects an unsupported payment method", async () => {
        await expect(
            createOrderService(userId, {
                shippingAddress: address,
                paymentMethod: "CRYPTO",
            })
        ).rejects.toThrow("Invalid payment method");

        expect(mocks.createOrder).not.toHaveBeenCalled();
    });

    it("validates required shipping address fields", async () => {
        await expect(
            createOrderService(userId, {
                shippingAddress: {
                    ...address,
                    pincode: " ",
                },
                paymentMethod: "COD",
            })
        ).rejects.toThrow("pincode is required");
    });

    it("cancels the order when inventory reservation fails", async () => {
        mocks.reserveOrderInventory.mockRejectedValueOnce(
            new Error("Test Shirt is out of stock")
        );

        await expect(
            createOrderService(userId, {
                shippingAddress: address,
                paymentMethod: "COD",
            })
        ).rejects.toThrow("Test Shirt is out of stock");

        expect(mocks.createOrder).toHaveBeenCalled();
        expect(mocks.updateOrderStatus).toHaveBeenCalledWith(
            orderId,
            "CANCELLED"
        );
        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
    });

    it("creates a COD order and queues fulfillment transactionally", async () => {
        const result = await createOrderService(userId, {
            shippingAddress: address,
            paymentMethod: "COD",
        });

        expect(mocks.createOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                user: userId,
                subtotal: 2000,
                totalAmount: 2000,
                paymentMethod: "COD",
                status: "PENDING",
                items: [
                    expect.objectContaining({
                        size: "M",
                        quantity: 2,
                    }),
                ],
            })
        );

        expect(mocks.createPaymentRecord).toHaveBeenCalledWith(
            expect.objectContaining({
                order: orderId,
                amount: 2000,
                method: "COD",
                gateway: "NONE",
                status: "PENDING",
            })
        );

        expect(mocks.finalizeReservationInSession).toHaveBeenCalledWith({
            orderId,
            action: "COMMIT",
            session,
        });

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
                        quantity: 2,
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

        expect(mocks.createRazorpayOrder).not.toHaveBeenCalled();
        expect(result.order.status).toBe("CONFIRMED");
    });

    it("creates a Razorpay order and local payment record", async () => {
        const result = await createOrderService(userId, {
            shippingAddress: address,
            paymentMethod: "RAZORPAY",
        });

        expect(mocks.createRazorpayOrder).toHaveBeenCalledWith({
            orderId,
            amount: 2000,
            currency: "INR",
        });

        expect(mocks.createPaymentRecord).toHaveBeenCalledWith(
            expect.objectContaining({
                order: orderId,
                amount: 2000,
                method: "RAZORPAY",
                gateway: "RAZORPAY",
                status: "CREATED",
                gatewayOrderId: "rzp_order_test_1",
            })
        );

        expect(result.payment.gatewayOrderId).toBe(
            "rzp_order_test_1"
        );

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
        expect(mocks.createOutboxEvent).not.toHaveBeenCalled();
    });

    it("cancels the order if Razorpay order creation fails", async () => {
        mocks.createRazorpayOrder.mockRejectedValueOnce(
            new Error("Razorpay unavailable")
        );

        await expect(
            createOrderService(userId, {
                shippingAddress: address,
                paymentMethod: "RAZORPAY",
            })
        ).rejects.toThrow("Razorpay unavailable");

        expect(mocks.updateOrderStatus).toHaveBeenCalledWith(
            orderId,
            "CANCELLED"
        );

        expect(mocks.fulfillOrder).not.toHaveBeenCalled();
    });

    it("applies a coupon before creating the order", async () => {
        const result = await createOrderService(userId, {
            shippingAddress: address,
            paymentMethod: "RAZORPAY",
            couponCode: "SAVE10",
        });

        expect(mocks.applyCouponService).toHaveBeenCalledWith({
            code: "SAVE10",
            orderTotal: 2000,
        });

        expect(mocks.createOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                subtotal: 2000,
                coupon: couponId,
                couponCode: "SAVE10",
                discountAmount: 100,
                totalAmount: 1900,
            })
        );

        expect(result.payment.amount).toBe(1900);
    });

    it("prevents a user from reading another user's order", async () => {
        mocks.findOrderById.mockResolvedValueOnce({
            _id: orderId,
            user: {
                _id: "507f1f77bcf86cd799439099",
            },
        });

        await expect(
            getOrderByIdService(orderId, userId)
        ).rejects.toThrow(
            "You are not authorized to access this order"
        );
    });

    it("rejects an invalid order status", async () => {
        await expect(
            updateOrderStatusService(orderId, "INVALID")
        ).rejects.toThrow("Invalid order status");

        expect(mocks.updateOrderStatus).not.toHaveBeenCalled();
    });

    it("does not modify delivered orders", async () => {
        mocks.findOrderById.mockResolvedValueOnce({
            _id: orderId,
            status: "DELIVERED",
        });

        await expect(
            updateOrderStatusService(orderId, "CANCELLED")
        ).rejects.toThrow(
            "Delivered order cannot be modified"
        );

        expect(mocks.updateOrderStatus).not.toHaveBeenCalled();
    });
});