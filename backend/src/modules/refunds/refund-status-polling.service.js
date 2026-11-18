import mongoose from "mongoose";

import AppError from "../../shared/errors/AppError.js";
import getRazorpayClient from "../../config/razorpay-client.js";

import {
    claimNextInitiatedRefund,
    scheduleRefundStatusPoll,
    markRefundStatusManualReview,
    markRefundAsCompleted,
} from "./refund-reconciliation.repository.js";

import {
    markPaymentAsRefunded,
} from "../payments/payment.repository.js";

const POLL_INTERVAL_MS = 60_000;

const markForManualReview = async (task, error) => {
    const updated = await markRefundStatusManualReview({
        reconciliationId: task._id,
        lockToken: task.lockToken,
        error,
    });

    if (!updated) {
        throw new AppError(
            "Refund polling lock was lost",
            409
        );
    }

    return {
        processed: true,
        status: updated.status,
        reason: "MANUAL_REVIEW",
    };
};

export const pollOneInitiatedRefund = async ({
    now = new Date(),
} = {}) => {
    const task = await claimNextInitiatedRefund({ now });

    if (!task) {
        return {
            processed: false,
            reason: "NO_DUE_REFUND",
        };
    }

    let refund;

    try {
        const razorpay = getRazorpayClient();

        refund = await razorpay.refunds.fetch(
            task.gatewayRefundId
        );
    } catch (error) {
        // A lookup failure does not mean the refund failed.
        // Keep the task initiated and retry the status lookup later.
        const updated = await scheduleRefundStatusPoll({
            reconciliationId: task._id,
            lockToken: task.lockToken,
            nextAttemptAt: new Date(
                now.getTime() + POLL_INTERVAL_MS
            ),
        });

        if (!updated) {
            throw new AppError(
                "Refund polling lock was lost",
                409
            );
        }

        console.error("Razorpay refund status lookup failed:", {
            reconciliationId: task._id.toString(),
            message: error.message,
        });

        return {
            processed: true,
            status: updated.status,
            reason: "GATEWAY_LOOKUP_FAILED",
        };
    }

    // Verify that the response belongs to the refund we requested.
    if (
        !refund ||
        refund.id !== task.gatewayRefundId ||
        refund.payment_id !== task.gatewayPaymentId ||
        Number(refund.amount) !== task.amountPaise ||
        String(refund.currency).toUpperCase() !== task.currency
    ) {
        return markForManualReview(
            task,
            "Razorpay refund details do not match the reconciliation task"
        );
    }

    if (refund.status === "pending") {
        const updated = await scheduleRefundStatusPoll({
            reconciliationId: task._id,
            lockToken: task.lockToken,
            nextAttemptAt: new Date(
                now.getTime() + POLL_INTERVAL_MS
            ),
        });

        if (!updated) {
            throw new AppError(
                "Refund polling lock was lost",
                409
            );
        }

        return {
            processed: true,
            status: updated.status,
            reason: "REFUND_PENDING",
            nextAttemptAt: updated.nextAttemptAt,
        };
    }

    if (refund.status === "failed") {
        return markForManualReview(
            task,
            "Razorpay reports that the refund failed; manual review is required"
        );
    }

    if (refund.status !== "processed") {
        return markForManualReview(
            task,
            `Unrecognized Razorpay refund status: ${refund.status}`
        );
    }

    // Razorpay reports "processed".
    // Update Payment and reconciliation atomically.
    const session = await mongoose.startSession();

    try {
        let result;

        await session.withTransaction(async () => {
            const refundedAt = new Date();

            // First, conditionally update Payment.
            // This succeeds only when Payment is still PAID.
            const updatedPayment = await markPaymentAsRefunded({
                paymentId: task.payment,
                refundedAt,
                session,
            });

            // Payment was not PAID.
            // Razorpay has processed the refund, but our local
            // payment state conflicts with that gateway result.
            if (!updatedPayment) {
                const manualReviewTask =
                    await markRefundStatusManualReview({
                        reconciliationId: task._id,
                        lockToken: task.lockToken,
                        error:
                            "Payment is not in PAID state; refund completion requires manual review",
                        session,
                    });

                if (!manualReviewTask) {
                    throw new AppError(
                        "Refund polling lock was lost",
                        409
                    );
                }

                result = {
                    processed: true,
                    status: manualReviewTask.status,
                    reason: "MANUAL_REVIEW",
                };

                return;
            }

            // Payment update succeeded.
            // Now mark the reconciliation task as completed.
            const updatedTask = await markRefundAsCompleted({
                reconciliationId: task._id,
                lockToken: task.lockToken,
                refundedAt,
                session,
            });

            if (!updatedTask) {
                throw new AppError(
                    "Refund polling lock was lost",
                    409
                );
            }

            result = {
                processed: true,
                status: updatedTask.status,
                paymentStatus: updatedPayment.status,
                gatewayRefundId: task.gatewayRefundId,
            };
        });

        return result;
    } finally {
        await session.endSession();
    }
};