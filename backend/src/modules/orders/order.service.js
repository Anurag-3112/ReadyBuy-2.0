import AppError from "../../shared/errors/AppError.js";
import config from "../../config/env.js";
import { findCartByUserId } from "../carts/cart.repository.js";
import {
    createOrder,
    findOrdersByUser,
    findOrderById,
    findAllOrders,
    getOrderStats,
    getRecentOrders,
    updateOrderStatus,
    deleteOrder,
    confirmPendingOrder,
} from "./order.repository.js";
import {
    createRazorpayOrder,
    createPaymentRecord,
} from "../payments/payment.service.js";
import { fulfillOrder } from "./order.fulfillment.service.js";
import { applyCouponService } from "../coupons/coupon.service.js";
import { consumeCouponService } from "../coupons/coupon.service.js";

import mongoose from "mongoose";

import {
    createOutboxEvent,
} from "../outbox/outbox-event.repository.js";

import {
    reserveOrderInventory,
} from "../reservations/reservation.service.js";

import {
    releaseReservation,
} from "../reservations/reservation.lifecycle.service.js";

import {
    finalizeReservationInSession,
} from "../reservations/reservation.lifecycle.service.js";


const ORDER_STATUSES = [
    "PENDING",
    "CONFIRMED",
    "PROCESSING",
    "SHIPPED",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
];

const PAYMENT_METHODS = [
    "COD",
    "RAZORPAY",
];

const createOrderService = async (userId, checkoutData = {}) => {
    const cart = await findCartByUserId(userId);
    const { shippingAddress, paymentMethod, couponCode } = checkoutData;

    if (!cart || cart.items.length === 0) throw new AppError("Cart is empty", 400);
    if (!PAYMENT_METHODS.includes(paymentMethod)) throw new AppError("Invalid payment method", 400);

    const requiredAddressFields = ["fullName", "phone", "addressLine1", "city", "state", "pincode", "country"];

    for (const field of requiredAddressFields) {
        if (!shippingAddress?.[field]?.trim()) throw new AppError(`${field} is required`, 400);
    }

    let subtotal = 0;

    const orderItems = cart.items.map((item) => {
        if (!item.product) throw new AppError("Product missing from cart", 400);
        if (!item.product.price) throw new AppError("Invalid product", 400);
        if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw new AppError("Invalid quantity", 400);
        if (typeof item.size !== "string" || !item.size.trim()) throw new AppError("Product size is required", 400);

        const price = item.product.price.discounted;

        if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
            throw new AppError("Invalid product price", 400);
        }

        subtotal += price * item.quantity;

        return {
            product: item.product._id,
            name: item.product.name,
            size: item.size.trim(),
            price,
            quantity: item.quantity,
        };
    });

    subtotal = Number(subtotal.toFixed(2));

    let discountAmount = 0;
    let coupon = null;
    let finalTotal = subtotal;

    if (couponCode) {
        const couponResult = await applyCouponService({ code: couponCode, orderTotal: subtotal });
        coupon = couponResult.coupon;
        discountAmount = couponResult.discount;
        finalTotal = couponResult.finalTotal;
    }

    finalTotal = Number(finalTotal.toFixed(2));

    const order = await createOrder({
        user: userId,
        items: orderItems,
        subtotal,
        coupon: coupon?._id || null,
        couponCode: coupon?.code || "",
        discountAmount,
        totalAmount: finalTotal,
        shippingAddress,
        paymentMethod,
        status: "PENDING",
    });

    let reservationCreated = false;
    let orderConfirmed = false;

    try {
        await reserveOrderInventory({
            orderId: order._id,
            items: orderItems.map((item) => ({
                product: item.product,
                size: item.size,
                quantity: item.quantity,
            })),
            ttlMinutes: 10,
        });

        reservationCreated = true;

        if (paymentMethod === "RAZORPAY") {
            const razorpayOrder = await createRazorpayOrder({
                orderId: order._id.toString(),
                amount: finalTotal,
                currency: "INR",
            });

            const payment = await createPaymentRecord({
                order: order._id,
                user: userId,
                amount: finalTotal,
                currency: "INR",
                method: "RAZORPAY",
                gateway: "RAZORPAY",
                status: "CREATED",
                gatewayOrderId: razorpayOrder.id,
            });

            return {
                order,
                payment: {
                    id: payment._id,
                    method: payment.method,
                    status: payment.status,
                    gateway: payment.gateway,
                    gatewayOrderId: payment.gatewayOrderId,
                    amount: payment.amount,
                    currency: payment.currency,
                    keyId: config.razorpay.keyId,
                },
            };
        }

        const payment = await createPaymentRecord({
            order: order._id,
            user: userId,
            amount: finalTotal,
            currency: "INR",
            method: "COD",
            gateway: "NONE",
            status: "PENDING",
        });

        const session = await mongoose.startSession();

        try {
            let confirmedOrder;

            await session.withTransaction(async () => {
                const reservationResult = await finalizeReservationInSession({
                    orderId: order._id,
                    action: "COMMIT",
                    session,
                });

                if (reservationResult.status !== "COMMITTED") {
                    throw new AppError(
                        "Inventory reservation expired before order confirmation",
                        409
                    );
                }

                confirmedOrder = await confirmPendingOrder(
                    order._id,
                    session
                );

                if (!confirmedOrder) {
                    throw new AppError(
                        "Could not confirm the COD order",
                        409
                    );
                }

                await createOutboxEvent(
                    {
                        eventId: `order.confirmed:${order._id.toString()}`,
                        eventType: "ORDER_CONFIRMED",
                        aggregateType: "Order",
                        aggregateId: order._id.toString(),
                        payload: {
                            orderId: order._id.toString(),
                            items: confirmedOrder.items.map((item) => ({
                                product: item.product._id
                                    ? item.product._id.toString()
                                    : item.product.toString(),
                                size: item.size,
                                quantity: item.quantity,
                            })),
                        },
                    },
                    session
                );

                if (coupon?._id) {
                    await consumeCouponService(coupon._id, session);
                }
            });

            orderConfirmed = true;

            const fulfillment = await fulfillOrder(order._id, userId);

            return {
                order: fulfillment.order,
                payment,
                alreadyProcessed: false,
            };
        }
        finally {
            await session.endSession();
        }

    } catch (error) {
        if (!orderConfirmed) {
            if (reservationCreated) {
                try {
                    await releaseReservation(order._id);
                } catch (releaseError) {
                    console.error("Reservation release failed; manual reconciliation may be required:", releaseError);
                }
            }

            try {
                await updateOrderStatus(order._id, "CANCELLED");
            } catch (cancelError) {
                console.error("Order cancellation failed:", cancelError);
            }
        }

        throw error;
    }
};

const getUserOrdersService = async (
    userId,
    query
) => {
    return findOrdersByUser(
        userId,
        query
    );
};

const getOrderByIdService = async (
    orderId,
    userId
) => {
    const order = await findOrderById(orderId);

    if (!order) {
        throw new AppError(
            "Order not found",
            404
        );
    }

    if (
        order.user._id.toString() !==
        userId.toString()
    ) {
        throw new AppError(
            "You are not authorized to access this order",
            403
        );
    }

    return order;
};

const getAdminOrderService = async (orderId) => {
    const order = await findOrderById(orderId);

    if (!order) {
        throw new AppError(
            "Order not found",
            404
        );
    }

    return order;
};

const getAllOrdersService = async (query) => {
    return findAllOrders(query);
};

const getOrderStatsService = async () => {
    return getOrderStats();
};

const getRecentOrdersService = async (limit = 10) => {
    return getRecentOrders(limit);
};

const ALLOWED_STATUS_TRANSITIONS = {
    PENDING: ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
    CONFIRMED: ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
    PROCESSING: ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
    SHIPPED: ["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
    OUT_FOR_DELIVERY: ["DELIVERED", "CANCELLED"],
    DELIVERED: [],
    CANCELLED: [],
};

const updateOrderStatusService = async (
    orderId,
    status
) => {
    if (!ORDER_STATUSES.includes(status)) {
        throw new AppError(
            "Invalid order status",
            400
        );
    }

    const order = await findOrderById(orderId);

    if (!order) {
        throw new AppError(
            "Order not found",
            404
        );
    }

    if (order.status === "DELIVERED") {
        throw new AppError(
            "Delivered order cannot be modified",
            400
        );
    }

    if (order.status === "CANCELLED") {
        throw new AppError(
            "Cancelled order cannot be modified",
            400
        );
    }

    if (order.status === status) {
        return order;
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[order.status] || [];
    if (!allowedNext.includes(status)) {
        throw new AppError(
            `Cannot transition order from ${order.status} to ${status}`,
            409
        );
    }

    if (status === "CANCELLED" && order.status === "PENDING") {
        try {
            await releaseReservation(orderId);
        } catch (error) {
            if (error?.code !== "RESERVATION_NOT_FOUND") {
                throw error;
            }
        }
    }

    return updateOrderStatus(
        orderId,
        status
    );
};

const deleteOrderService = async (orderId) => {
    const order = await findOrderById(orderId);

    if (!order) {
        throw new AppError(
            "Order not found",
            404
        );
    }

    return deleteOrder(orderId);
};

export {
    createOrderService,
    getUserOrdersService,
    getOrderByIdService,
    getAllOrdersService,
    getOrderStatsService,
    getRecentOrdersService,
    updateOrderStatusService,
    deleteOrderService,
    getAdminOrderService,
};