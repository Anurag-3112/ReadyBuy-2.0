import AppError from "../../shared/errors/AppError.js";
import getRazorpayClient from "../../config/razorpay-client.js";
import {
    claimNextRefundReconciliation,
    markRefundInitiated,
    scheduleRefundRetry,
} from "./refund-reconciliation.repository.js";

const BASE_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 30 * 60_000;

const computeRetryDelayMs = (attempts) => {
    const exponent = Math.min(Math.max((attempts || 1) - 1, 0), 6);
    return Math.min(BASE_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
};

export const processOnePendingRefund = async ({
    now = new Date(),
} = {}) => {
    const task = await claimNextRefundReconciliation({ now });

    if (!task) {
        return {
            processed: false,
            reason: "NO_PENDING_REFUND",
        };
    }

    const razorpay = getRazorpayClient();

    try {
        const refund = await razorpay.payments.refund(
            task.gatewayPaymentId,
            {
                amount: task.amountPaise,
                speed: "normal",
                notes: {
                    reconciliationId: task._id.toString(),
                    orderId: task.order.toString(),
                    paymentId: task.payment.toString(),
                },
            }
        );

        if (!refund?.id) {
            throw new AppError(
                "Razorpay refund response is missing refund ID",
                502
            );
        }

        const updated = await markRefundInitiated({
            reconciliationId: task._id,
            lockToken: task.lockToken,
            gatewayRefundId: refund.id,
        });

        if (!updated) {
            throw new AppError(
                "Refund execution lock was lost",
                409
            );
        }

        return {
            processed: true,
            status: updated.status,
            gatewayRefundId: refund.id,
        };
    } catch (error) {
        if (error instanceof AppError && error.statusCode === 409) {
            throw error;
        }

        const errorMessage = String(
            error?.error?.description ||
            error?.message ||
            "Razorpay refund request failed"
        ).slice(0, 500);

        const nextAttemptAt = new Date(
            now.getTime() + computeRetryDelayMs(task.attempts)
        );

        const updated = await scheduleRefundRetry({
            reconciliationId: task._id,
            lockToken: task.lockToken,
            nextAttemptAt,
            error: errorMessage,
        });

        if (!updated) {
            throw new AppError(
                "Refund execution lock was lost",
                409
            );
        }

        return {
            processed: true,
            status: updated.status,
            reason: "RETRY_SCHEDULED",
            nextAttemptAt: updated.nextAttemptAt,
        };
    }
};
