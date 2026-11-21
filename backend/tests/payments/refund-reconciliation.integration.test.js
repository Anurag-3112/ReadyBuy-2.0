
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import Payment from "../../src/modules/payments/payment.model.js";
import Order from "../../src/modules/orders/order.model.js";
import RefundReconciliation from "../../src/modules/refunds/refund-reconciliation.model.js";
import OutboxEvent from "../../src/modules/outbox/outbox-event.model.js";
import User from "../../src/modules/users/user.model.js";
import Product from "../../src/modules/products/product.model.js";
import Cart from "../../src/modules/carts/cart.model.js";

const mocks = vi.hoisted(() => ({
    reservationStatus: "EXPIRED",
    failOutboxCreation: false,
    failRefundCreation: false,
}));

vi.mock(
    "../../src/modules/reservations/reservation.lifecycle.service.js",
    () => ({
        finalizeReservationInSession: vi.fn(async () => ({
            status: mocks.reservationStatus,
        })),
    })
);

// Keep the actual repositories, but allow controlled persistence failures.
vi.mock(
    "../../src/modules/outbox/outbox-event.repository.js",
    async (importOriginal) => {
        const actual = await importOriginal();

        return {
            ...actual,
            createOutboxEvent: async (...args) => {
                if (mocks.failOutboxCreation) {
                    throw new Error("Simulated outbox persistence failure");
                }

                return actual.createOutboxEvent(...args);
            },
        };
    }
);

vi.mock(
    "../../src/modules/refunds/refund-reconciliation.repository.js",
    async (importOriginal) => {
        const actual = await importOriginal();

        return {
            ...actual,
            createRefundReconciliation: async (...args) => {
                if (mocks.failRefundCreation) {
                    throw new Error("Simulated refund persistence failure");
                }

                return actual.createRefundReconciliation(...args);
            },
        };
    }
);

import {
    finalizeSuccessfulPayment,
} from "../../src/modules/payments/payment.service.js";

let replicaSet;

const createFixtures = async () => {
    const user = await User.create({
        name: "Test User",
        email: "refund-test@example.com",
        password: "test-password-hash",
    });

    const product = await Product.create({
        name: "Test Shirt",
        slug: "test-shirt",
        description: "Integration test product",
        category: "men",
        price: {
            original: 1000,
            discounted: 1000,
        },
        sizes: [
            {
                name: "M",
                stock: 10,
                reservedStock: 0,
            },
        ],
    });

    const order = await Order.create({
        user: user._id,
        items: [
            {
                product: product._id,
                name: "Test Shirt",
                price: 1000,
                quantity: 1,
                size: "M",
            },
        ],
        subtotal: 1000,
        totalAmount: 1000,
        shippingAddress: {
            fullName: "Test User",
            phone: "9999999999",
            addressLine1: "Test Street",
            addressLine2: "",
            city: "Bhopal",
            state: "Madhya Pradesh",
            pincode: "462001",
            country: "India",
        },
        paymentMethod: "RAZORPAY",
        status: "PENDING",
    });

    const payment = await Payment.create({
        order: order._id,
        user: user._id,
        amount: 1000,
        currency: "INR",
        method: "RAZORPAY",
        gateway: "RAZORPAY",
        status: "CREATED",
        gatewayOrderId: "rzp_order_test_1",
        gatewayPaymentId: null,
    });

    const cart = await Cart.create({
        user: user._id,
        items: [
            {
                product: product._id,
                size: "M",
                quantity: 1,
            },
        ],
    });

    return { user, product, order, payment, cart };
};

const finalizeExpiredPayment = (payment) =>
    finalizeSuccessfulPayment({
        payment,
        razorpayPaymentId: "pay_test_1",
    });

const expectTransactionRolledBack = async ({
    paymentId,
    orderId,
}) => {
    const persistedPayment = await Payment.findById(paymentId);
    const persistedOrder = await Order.findById(orderId);

    const refundCount =
        await RefundReconciliation.countDocuments({
            payment: paymentId,
        });

    const refundOutboxCount =
        await OutboxEvent.countDocuments({
            eventId: `payment.refund_required:${paymentId}`,
        });

    expect(persistedPayment.status).toBe("CREATED");
    expect(persistedPayment.gatewayPaymentId).toBeNull();

    expect(persistedOrder.status).toBe("PENDING");

    expect(refundCount).toBe(0);
    expect(refundOutboxCount).toBe(0);
};

describe("Refund reconciliation transaction integration tests", () => {
    beforeAll(async () => {
        replicaSet = await MongoMemoryReplSet.create({
            replSet: {
                count: 1,
            },
        });

        await mongoose.connect(replicaSet.getUri());

        await Promise.all([
            Payment.init(),
            Order.init(),
            RefundReconciliation.init(),
            OutboxEvent.init(),
            User.init(),
            Product.init(),
            Cart.init(),
        ]);
    }, 60000);

    beforeEach(async () => {
        mocks.reservationStatus = "EXPIRED";
        mocks.failOutboxCreation = false;
        mocks.failRefundCreation = false;

        await Promise.all([
            Payment.deleteMany({}),
            Order.deleteMany({}),
            RefundReconciliation.deleteMany({}),
            OutboxEvent.deleteMany({}),
            Cart.deleteMany({}),
            User.deleteMany({}),
            Product.deleteMany({}),
        ]);
    });

    afterAll(async () => {
        await mongoose.disconnect();

        if (replicaSet) {
            await replicaSet.stop();
        }
    });

    // 1. Outbox creation failure
    it("rolls back payment, order and refund task when outbox creation fails", async () => {
        const { payment, order } = await createFixtures();

        mocks.failOutboxCreation = true;

        await expect(
            finalizeExpiredPayment(payment)
        ).rejects.toThrow(
            "Simulated outbox persistence failure"
        );

        await expectTransactionRolledBack({
            paymentId: payment._id,
            orderId: order._id,
        });
    });

    // 2. Refund reconciliation creation failure
    it("rolls back payment and order when refund reconciliation creation fails", async () => {
        const { payment, order } = await createFixtures();

        mocks.failRefundCreation = true;

        await expect(
            finalizeExpiredPayment(payment)
        ).rejects.toThrow(
            "Simulated refund persistence failure"
        );

        await expectTransactionRolledBack({
            paymentId: payment._id,
            orderId: order._id,
        });
    });

    // 3. Missing gateway payment ID
    it("rolls back payment and order when gateway payment ID is missing", async () => {
        const { payment, order } = await createFixtures();

        await expect(
            finalizeSuccessfulPayment({
                payment,
                razorpayPaymentId: null,
            })
        ).rejects.toThrow(
            "Gateway payment ID is required for refund reconciliation"
        );

        await expectTransactionRolledBack({
            paymentId: payment._id,
            orderId: order._id,
        });
    });

    it("commits payment, order, refund task and outbox event together", async () => {
        const { payment, order } = await createFixtures();

        const result = await finalizeExpiredPayment(payment);

        const persistedPayment = await Payment.findById(payment._id);
        const persistedOrder = await Order.findById(order._id);

        const refundTask = await RefundReconciliation.findOne({
            payment: payment._id,
        });

        const outboxEvent = await OutboxEvent.findOne({
            eventId: `payment.refund_required:${payment._id}`,
        });

        // Payment must be marked as paid.
        expect(persistedPayment.status).toBe("PAID");
        expect(persistedPayment.gatewayPaymentId).toBe("pay_test_1");

        // Expired reservation means the order must be cancelled.
        expect(persistedOrder.status).toBe("CANCELLED");

        // Refund reconciliation task must be persisted.
        expect(refundTask).not.toBeNull();
        expect(refundTask.status).toBe("PENDING");
        expect(refundTask.gatewayPaymentId).toBe("pay_test_1");

        // Corresponding outbox event must also be persisted.
        expect(outboxEvent).not.toBeNull();
        expect(outboxEvent.eventType).toBe("PAYMENT_REFUND_REQUIRED");
        expect(outboxEvent.status).toBe("PENDING");

        expect(result.requiresRefundReconciliation).toBe(true);
    });
    it("confirms order and fulfills it when reservation is committed", async () => {
        const { user, order, payment, cart } = await createFixtures();

        mocks.reservationStatus = "COMMITTED";

        const result = await finalizeSuccessfulPayment({
            payment,
            razorpayPaymentId: "pay_test_1",
        });

        const persistedPayment = await Payment.findById(payment._id);
        const persistedOrder = await Order.findById(order._id);
        const persistedCart = await Cart.findById(cart._id);

        const refundTask = await RefundReconciliation.findOne({
            payment: payment._id,
        });

        const refundEvent = await OutboxEvent.findOne({
            eventId: `payment.refund_required:${payment._id}`,
        });

        const confirmationEvent = await OutboxEvent.findOne({
            eventId: `order.confirmed:${order._id}`,
        });

        // Payment is committed as PAID.
        expect(persistedPayment.status).toBe("PAID");
        expect(persistedPayment.gatewayPaymentId).toBe("pay_test_1");

        // Order is confirmed.
        expect(persistedOrder.status).toBe("CONFIRMED");

        // Refund reconciliation must not be created.
        expect(refundTask).toBeNull();
        expect(refundEvent).toBeNull();

        // Order confirmation event must be persisted.
        expect(confirmationEvent).not.toBeNull();
        expect(confirmationEvent.eventType).toBe("ORDER_CONFIRMED");
        expect(confirmationEvent.status).toBe("PENDING");

        // Fulfillment must clear the cart.
        expect(persistedCart.items).toHaveLength(0);

        // Service must return the fulfilled order.
        expect(result.requiresRefundReconciliation).toBe(false);
        expect(result.order.status).toBe("CONFIRMED");
    });
    it("does not create duplicate refund tasks or outbox events", async () => {
        const { payment } = await createFixtures();

        await finalizeExpiredPayment(payment);
        await finalizeExpiredPayment(payment);

        expect(
            await RefundReconciliation.countDocuments({
                payment: payment._id,
            })
        ).toBe(1);

        expect(
            await OutboxEvent.countDocuments({
                eventId: `payment.refund_required:${payment._id}`,
            })
        ).toBe(1);
    });
    it("does not create a refund task for an invalid payment amount", async () => {
        const { payment, order } = await createFixtures();

        await Payment.updateOne(
            { _id: payment._id },
            { $set: { amount: 0 } }
        );

        const updatedPayment = await Payment.findById(payment._id);

        await expect(
            finalizeExpiredPayment(updatedPayment)
        ).rejects.toThrow(
            "Invalid refund reconciliation amount"
        );

        expect(
            await RefundReconciliation.countDocuments({
                payment: payment._id,
            })
        ).toBe(0);

        expect(
            await OutboxEvent.countDocuments({
                eventId: `payment.refund_required:${payment._id}`,
            })
        ).toBe(0);

        expect(
            (await Payment.findById(payment._id)).status
        ).toBe("CREATED");

        expect(
            (await Order.findById(order._id)).status
        ).toBe("PENDING");
    });
});
