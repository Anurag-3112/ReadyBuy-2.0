import mongoose from "mongoose";
import crypto from "crypto";
import AppError from "../../shared/errors/AppError.js";
import config from "../../config/env.js";
import { fulfillOrder } from "../orders/order.fulfillment.service.js";
import { cancelPendingOrder, confirmPendingOrder, findOrderById } from "../orders/order.repository.js";
import { createPayment, findPaymentByOrderId, findPaymentByGatewayOrderId, markPaymentAsPaid, updatePayment } from "./payment.repository.js";
import { markEventProcessed, markEventFailed, claimEvent } from "./payment-event.repository.js";
import { consumeCouponService } from "../coupons/coupon.service.js";
import { finalizeReservationInSession } from "../reservations/reservation.lifecycle.service.js";
import { deleteCachePattern } from "../products/product.cache.js";
import { createOutboxEvent, } from "../outbox/outbox-event.repository.js";
import { createRefundReconciliation, findRefundReconciliationByPayment, } from "../refunds/refund-reconciliation.repository.js";
import getRazorpayClient from "../../config/razorpay-client.js";

export const createRazorpayOrder = async ({ orderId, amount, currency = "INR" }) => {
    const razorpay = getRazorpayClient();
    const amountInPaise = Math.round(amount * 100);

    if (amountInPaise <= 0) {
        throw new AppError("Invalid payment amount", 400);
    }

    return razorpay.orders.create({
        amount: amountInPaise,
        currency,
        receipt: `readybuy_${orderId}`,
    });
};

export const createPaymentRecord = async ({ order, user, amount, currency = "INR", method, gateway, status, gatewayOrderId }) => {
    return createPayment({ order, user, amount, currency, method, gateway, status, gatewayOrderId });
};

export const getPaymentByOrderId = async (orderId) => {
    return findPaymentByOrderId(orderId);
};

const verifyRazorpaySignature = ({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) => {
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        throw new AppError("Incomplete Razorpay payment data", 400);
    }

    if (!config.razorpay.keySecret) {
        throw new AppError("Razorpay is not configured", 500);
    }

    const body = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto.createHmac("sha256", config.razorpay.keySecret).update(body).digest("hex");
    const expectedBuffer = Buffer.from(expectedSignature, "utf8");
    const receivedBuffer = Buffer.from(razorpaySignature, "utf8");

    if (expectedBuffer.length !== receivedBuffer.length) {
        throw new AppError("Invalid Razorpay payment signature", 400);
    }

    const isValid = crypto.timingSafeEqual(expectedBuffer, receivedBuffer);

    if (!isValid) {
        throw new AppError("Invalid Razorpay payment signature", 400);
    }

    return true;
};

export const verifyWebhookSignature = ({ rawBody, signature }) => {
    if (!rawBody || !signature) {
        throw new AppError("Invalid webhook request", 400);
    }

    if (!config.razorpay.webhookSecret) {
        throw new AppError("Razorpay webhook secret is not configured", 500);
    }

    const expectedSignature = crypto.createHmac("sha256", config.razorpay.webhookSecret).update(rawBody).digest("hex");
    const expectedBuffer = Buffer.from(expectedSignature, "utf8");
    const receivedBuffer = Buffer.from(signature, "utf8");

    if (expectedBuffer.length !== receivedBuffer.length) {
        throw new AppError("Invalid Razorpay webhook signature", 400);
    }

    const valid = crypto.timingSafeEqual(expectedBuffer, receivedBuffer);

    if (!valid) {
        throw new AppError("Invalid Razorpay webhook signature", 400);
    }

    return true;
};

export const finalizeSuccessfulPayment = async ({ payment, razorpayPaymentId, razorpaySignature }) => {
    if (!payment?._id || !payment?.order) {
        throw new AppError("Invalid payment record", 400);
    }

    const session = await mongoose.startSession();
    let transactionResult;

    try {
        await session.withTransaction(async () => {
            transactionResult = null;

            const currentPayment = await findPaymentByOrderId(payment.order, session);

            if (!currentPayment) {
                throw new AppError("Payment not found", 404);
            }

            const order = await findOrderById(currentPayment.order, session);

            if (!order) {
                throw new AppError("Order not found", 404);
            }

            // Handle retries for payments already captured
            // whose orders were cancelled due to reservation expiry.
            if (
                currentPayment.status === "PAID" &&
                order.status === "CANCELLED"
            ) {
                const existingRefundTask =
                    await findRefundReconciliationByPayment(
                        currentPayment._id,
                        session
                    );

                if (!existingRefundTask) {
                    throw new AppError(
                        "Cancelled paid order has no refund reconciliation task",
                        409
                    );
                }

                const resolvedGatewayPaymentId =
                    razorpayPaymentId ||
                    currentPayment.gatewayPaymentId;

                const refundTask =
                    await createRefundReconciliationTask({
                        payment: currentPayment,
                        order,
                        gatewayPaymentId: resolvedGatewayPaymentId,
                        session,
                    });

                transactionResult = {
                    payment: currentPayment,
                    order,
                    refundTask,
                    reservationExpired: true,
                    requiresRefundReconciliation: true,
                    paymentWasJustPaid: false,
                };

                return;
            }

            if (!["PENDING", "CONFIRMED"].includes(order.status)) {
                throw new AppError(
                    `Order cannot be fulfilled from status ${order.status}`,
                    409
                );
            }

            const reservationResult = await finalizeReservationInSession({
                orderId: currentPayment.order,
                action: "COMMIT",
                session,
            });

            if (reservationResult.status !== "COMMITTED" && reservationResult.status !== "EXPIRED") {
                throw new AppError("Inventory reservation is not ready for payment finalization", 409);
            }

            let updatedPayment = currentPayment;

            if (currentPayment.status !== "PAID") {
                updatedPayment = await markPaymentAsPaid(currentPayment._id, {
                    gatewayPaymentId: razorpayPaymentId || currentPayment.gatewayPaymentId,
                    gatewaySignature: razorpaySignature || currentPayment.gatewaySignature,
                    session,
                });

                if (!updatedPayment) {
                    updatedPayment = await findPaymentByOrderId(currentPayment.order, session);
                }
            }

            if (!updatedPayment || updatedPayment.status !== "PAID") {
                throw new AppError("Payment could not be confirmed", 409);
            }

            if (reservationResult.status === "EXPIRED") {
                let cancelledOrder = order;

                if (order.status === "PENDING") {
                    cancelledOrder = await cancelPendingOrder(
                        currentPayment.order,
                        session
                    );

                    if (!cancelledOrder) {
                        throw new AppError(
                            "Could not cancel order after reservation expiry",
                            409
                        );
                    }
                }

                const resolvedGatewayPaymentId =
                    razorpayPaymentId ||
                    updatedPayment.gatewayPaymentId;

                const refundTask =
                    await createRefundReconciliationTask({
                        payment: updatedPayment,
                        order: cancelledOrder || order,
                        gatewayPaymentId: resolvedGatewayPaymentId,
                        session,
                    });

                transactionResult = {
                    payment: updatedPayment,
                    order: cancelledOrder || order,
                    refundTask,
                    reservationExpired: true,
                    requiresRefundReconciliation: true,
                    paymentWasJustPaid: currentPayment.status !== "PAID",
                };

                return;
            }

            let confirmedOrder = order;

            if (order.status === "PENDING") {
                confirmedOrder = await confirmPendingOrder(currentPayment.order, session);

                if (!confirmedOrder) {
                    throw new AppError("Could not confirm order", 409);
                }
            }

            await createOutboxEvent(
                {
                    eventId: `order.confirmed:${currentPayment.order.toString()}`,
                    eventType: "ORDER_CONFIRMED",
                    aggregateType: "Order",
                    aggregateId: currentPayment.order,
                    payload: {
                        orderId: currentPayment.order.toString(),
                        items: confirmedOrder.items.map((item) => ({
                            product: (item.product?._id ?? item.product).toString(),
                            size: item.size,
                            quantity: item.quantity,
                        })),
                    },
                },
                session
            );

            if (currentPayment.status !== "PAID" && confirmedOrder.coupon) {
                await consumeCouponService(
                    confirmedOrder.coupon?._id ?? confirmedOrder.coupon,
                    session
                );
            }

            transactionResult = {
                payment: updatedPayment,
                order: confirmedOrder,
                reservationExpired: false,
                requiresRefundReconciliation: false,
                paymentWasJustPaid: currentPayment.status !== "PAID",
            };
        });
    } finally {
        await session.endSession();
    }

    if (!transactionResult) {
        throw new AppError("Payment finalization did not complete", 500);
    }

    if (transactionResult.reservationExpired) {
        await deleteCachePattern("products:*").catch(() => {});

        return {
            payment: transactionResult.payment,
            order: transactionResult.order,
            alreadyProcessed: !transactionResult.paymentWasJustPaid,
            requiresRefundReconciliation: true,
            message: "Payment was captured after inventory reservation expiry. The order was not fulfilled and requires refund reconciliation.",
        };
    }

    const fulfillment = await fulfillOrder(transactionResult.payment.order, transactionResult.payment.user);

    return {
        payment: transactionResult.payment,
        order: fulfillment.order,
        alreadyProcessed: !transactionResult.paymentWasJustPaid,
        requiresRefundReconciliation: false,
    };
};

export const verifyRazorpayPayment = async ({ orderId, userId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) => {
    const payment = await findPaymentByOrderId(orderId);

    if (!payment) {
        throw new AppError("Payment not found", 404);
    }

    if (payment.user.toString() !== userId.toString()) {
        throw new AppError("Unauthorized payment verification", 403);
    }

    if (payment.method !== "RAZORPAY" || payment.gateway !== "RAZORPAY") {
        throw new AppError("Invalid payment gateway", 400);
    }

    if (payment.status !== "PAID") {
        if (payment.gatewayOrderId !== razorpayOrderId) {
            throw new AppError("Razorpay order mismatch", 400);
        }

        verifyRazorpaySignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature });
    }

    const result = await finalizeSuccessfulPayment({ payment, razorpayPaymentId, razorpaySignature });

    return {
        payment: result.payment,
        order: result.order,
        alreadyPaid: payment.status === "PAID",
        alreadyProcessed: result.alreadyProcessed,
        requiresRefundReconciliation: result.requiresRefundReconciliation,
        ...(result.message && { message: result.message }),
    };
};


export const processWebhook = async ({
    eventId,
    event,
    payload,
}) => {
    const claim = await claimEvent({
        eventId,
        event,
    });

    if (claim.status === "ALREADY_PROCESSED") {
        return {
            duplicate: true,
            processed: true,
        };
    }

    if (claim.status === "IN_PROGRESS") {
        return {
            duplicate: true,
            processed: false,
            inProgress: true,
        };
    }

    const lockToken = claim.lockToken;

    try {
        if (event === "payment.captured") {
            const paymentEntity = payload?.payload?.payment?.entity;

            if (!paymentEntity) {
                throw new AppError(
                    "Invalid payment.captured payload",
                    400
                );
            }

            const gatewayOrderId = paymentEntity.order_id;
            const payment = await findPaymentByGatewayOrderId(
                gatewayOrderId
            );

            if (!payment) {
                throw new AppError(
                    "Payment record not found",
                    404
                );
            }

            const webhookAmount = Number(paymentEntity.amount);
            const expectedAmount = Math.round(payment.amount * 100);

            if (webhookAmount !== expectedAmount) {
                throw new AppError(
                    "Webhook payment amount mismatch",
                    400
                );
            }

            if (paymentEntity.currency !== payment.currency) {
                throw new AppError(
                    "Webhook payment currency mismatch",
                    400
                );
            }

            await finalizeSuccessfulPayment({
                payment,
                razorpayPaymentId: paymentEntity.id,
            });
        }

        if (event === "payment.failed") {
            const paymentEntity = payload?.payload?.payment?.entity;

            if (!paymentEntity) {
                throw new AppError(
                    "Invalid payment.failed payload",
                    400
                );
            }

            const payment = await findPaymentByGatewayOrderId(
                paymentEntity.order_id
            );

            if (payment && payment.status !== "PAID") {
                await updatePayment(payment._id, {
                    status: "FAILED",
                    gatewayPaymentId: paymentEntity.id,
                    failureReason:
                        paymentEntity?.error_description ||
                        paymentEntity?.error_reason ||
                        "Payment failed",
                });
            }
        }

        if (event === "order.paid") {
            const orderEntity = payload?.payload?.order?.entity;

            if (!orderEntity) {
                throw new AppError(
                    "Invalid Razorpay order.paid payload",
                    400
                );
            }

            const payment = await findPaymentByGatewayOrderId(
                orderEntity.id
            );

            if (!payment) {
                throw new AppError(
                    "Payment record not found",
                    404
                );
            }

            if (orderEntity.amount_paid !== undefined) {
                const webhookAmount = Number(
                    orderEntity.amount_paid
                );

                const expectedAmount = Math.round(
                    payment.amount * 100
                );

                if (webhookAmount !== expectedAmount) {
                    throw new AppError(
                        "Webhook order amount mismatch",
                        400
                    );
                }
            }

            await finalizeSuccessfulPayment({
                payment,
                razorpayPaymentId:
                    payload?.payload?.payment?.entity?.id ||
                    payment.gatewayPaymentId,
            });
        }

        const completedEvent = await markEventProcessed({
            eventId,
            lockToken,
        });

        if (!completedEvent) {
            throw new AppError(
                "Webhook processing lease was lost before completion",
                409
            );
        }

        return {
            duplicate: false,
            processed: true,
        };
    } catch (error) {
        // Only the current lock owner can mark this attempt failed.
        await markEventFailed({
            eventId,
            lockToken,
            error,
        });

        throw error;
    }
};


const createRefundReconciliationTask = async ({
    payment,
    order,
    gatewayPaymentId,
    session,
}) => {
    if (!gatewayPaymentId) {
        throw new AppError(
            "Gateway payment ID is required for refund reconciliation",
            409
        );
    }

    const existingTask =
        await findRefundReconciliationByPayment(
            payment._id,
            session
        );

    if (existingTask) {
        const samePayment =
            existingTask.payment.toString() === payment._id.toString();

        const sameOrder =
            existingTask.order.toString() === order._id.toString();

        const sameGatewayPayment =
            existingTask.gatewayPaymentId === gatewayPaymentId;

        const sameAmount =
            existingTask.amountPaise ===
            Math.round(Number(payment.amount) * 100);

        const sameCurrency =
            existingTask.currency === payment.currency;

        if (
            !samePayment ||
            !sameOrder ||
            !sameGatewayPayment ||
            !sameAmount ||
            !sameCurrency
        ) {
            throw new AppError(
                "Existing refund reconciliation task conflicts with payment details",
                409
            );
        }

        return existingTask;
    }

    const amountPaise = Math.round(
        Number(payment.amount) * 100
    );

    if (
        !Number.isSafeInteger(amountPaise) ||
        amountPaise <= 0
    ) {
        throw new AppError(
            "Invalid refund reconciliation amount",
            400
        );
    }

    const task = await createRefundReconciliation(
        {
            payment: payment._id,
            order: order._id,
            gatewayPaymentId,
            amountPaise,
            currency: payment.currency,
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: new Date(),
        },
        session
    );

    await createOutboxEvent(
        {
            eventId: `payment.refund_required:${payment._id}`,
            eventType: "PAYMENT_REFUND_REQUIRED",
            aggregateType: "Payment",
            aggregateId: payment._id.toString(),
            payload: {
                reconciliationId: task._id.toString(),
                paymentId: payment._id.toString(),
                orderId: order._id.toString(),
                gatewayPaymentId,
                amountPaise,
                currency: payment.currency,
            },
        },
        session
    );

    return task;
};