
import AppError from "../../shared/errors/AppError.js";
import getRazorpayClient from "../../config/razorpay-client.js";

import {
    claimStaleRefundReconciliation,
    markReconciledRefundInitiated,
    markRefundManualReview,
} from "./refund-reconciliation.repository.js";

const findMatchingRefunds = (refunds, task) => {
    return refunds.filter((refund) => (
        refund.payment_id === task.gatewayPaymentId &&
        Number(refund.amount) === task.amountPaise &&
        String(refund.currency).toUpperCase() === task.currency
    ));
};

export const reconcileOneStaleRefund = async ({
    now = new Date(),
    leaseDurationMs = 60_000,
} = {}) => {
    const task = await claimStaleRefundReconciliation({
        now,
        leaseDurationMs,
    });

    if (!task) {
        return {
            processed: false,
            reason: "NO_STALE_TASK",
        };
    }

    const razorpay = getRazorpayClient();

    let response;

    try {
        response = await razorpay.refunds.all({
            payment_id: task.gatewayPaymentId,
            count: 100,
        });
    } catch (error) {
        // Do not create another refund after a lookup failure.
        // Leave the reconciliation task locked until its lease expires.
        console.error("Razorpay refund lookup failed:", {
            reconciliationId: task._id.toString(),
            message: error.message,
        });

        return {
            processed: true,
            reconciled: false,
            reason: "GATEWAY_LOOKUP_FAILED",
        };
    }

    const refunds = response?.items;

    if (!Array.isArray(refunds)) {
        return {
            processed: true,
            reconciled: false,
            reason: "INVALID_GATEWAY_RESPONSE",
        };
    }

    const matchingRefunds = findMatchingRefunds(refunds, task);

    if (matchingRefunds.length === 1) {
        const refund = matchingRefunds[0];

        const updated = await markReconciledRefundInitiated({
            reconciliationId: task._id.toString(),
            lockToken: task.lockToken,
            gatewayRefundId: refund.id,
        });

        if (!updated) {
            throw new AppError(
                "Refund reconciliation lock was lost",
                409
            );
        }

        return {
            processed: true,
            reconciled: true,
            status: updated.status,
            gatewayRefundId: refund.id,
        };
    }

    const reason = matchingRefunds.length > 1
        ? "Multiple Razorpay refunds match this reconciliation task"
        : "No matching Razorpay refund found; previous request outcome remains uncertain";

    if (matchingRefunds.length > 1) {
        const updated = await markRefundManualReview({
            reconciliationId: task._id.toString(),
            lockToken: task.lockToken,
            error: reason,
        });

        if (!updated) {
            throw new AppError(
                "Refund reconciliation lock was lost",
                409
            );
        }

        return {
            processed: true,
            reconciled: false,
            status: updated.status,
            reason: "MULTIPLE_MATCHES",
        };
    }

    // No matching refund is not proof that the original request failed.
    // Keep the task in RECONCILIATION_REQUIRED.
    // Its lease will expire, allowing another reconciliation attempt.

    return {
        processed: true,
        reconciled: false,
        status: task.status,
        reason: "NO_MATCH_FOUND",
    };
};
