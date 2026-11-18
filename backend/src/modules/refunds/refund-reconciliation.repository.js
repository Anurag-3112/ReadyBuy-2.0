
import RefundReconciliation from "./refund-reconciliation.model.js";
import crypto from "node:crypto";

export const createRefundReconciliation = async (
    refundData,
    session
) => {
    const [record] = await RefundReconciliation.create(
        [refundData],
        { session }
    );

    return record;
};

export const findRefundReconciliationByPayment = (
    paymentId,
    session = null
) => {
    let query = RefundReconciliation.findOne({
        payment: paymentId,
    });

    if (session) {
        query = query.session(session);
    }

    return query;
};

export const findRefundReconciliationById = (
    reconciliationId
) =>
    RefundReconciliation.findById(reconciliationId);

export const updateRefundReconciliation = (
    reconciliationId,
    update,
    session = null
) => {
    let query = RefundReconciliation.findByIdAndUpdate(
        reconciliationId,
        update,
        {
            new: true,
            runValidators: true,
        }
    );

    if (session) {
        query = query.session(session);
    }

    return query;
};


export const claimNextRefundReconciliation = async ({
    now = new Date(),
} = {}) => {
    const lockToken = crypto.randomUUID();

    const task = await RefundReconciliation.findOneAndUpdate(
        {
            status: {
                $in: ["PENDING", "RETRY_PENDING"],
            },
            nextAttemptAt: {
                $lte: now,
            },
        },
        {
            $set: {
                status: "PROCESSING",
                lockedAt: now,
                lockToken,
            },
            $inc: {
                attempts: 1,
            },
        },
        {
            sort: {
                nextAttemptAt: 1,
                createdAt: 1,
            },
            returnDocument: "after",
            runValidators: true,
        }
    );

    return task;
};

export const markRefundInitiated = ({
    reconciliationId,
    lockToken,
    gatewayRefundId,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "PROCESSING",
            lockToken,
        },
        {
            $set: {
                status: "REFUND_INITIATED",
                gatewayRefundId,
                lockedAt: null,
                lockToken: null,
                lastError: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const scheduleRefundRetry = ({
    reconciliationId,
    lockToken,
    nextAttemptAt,
    error,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "PROCESSING",
            lockToken,
        },
        {
            $set: {
                status: "RETRY_PENDING",
                nextAttemptAt,
                lastError: error,
                lockedAt: null,
                lockToken: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const claimStaleRefundReconciliation = async ({
    now = new Date(),
    leaseDurationMs = 60_000,
} = {}) => {
    const lockToken = crypto.randomUUID();

    const staleBefore = new Date(
        now.getTime() - leaseDurationMs
    );

    return RefundReconciliation.findOneAndUpdate(
        {
            status: {
                $in: [
                    "PROCESSING",
                    "RECONCILIATION_REQUIRED",
                ],
            },
            lockedAt: {
                $lte: staleBefore,
            },
        },
        {
            $set: {
                status: "RECONCILIATION_REQUIRED",
                lockedAt: now,
                lockToken,
            },
        },
        {
            sort: {
                lockedAt: 1,
            },
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const markReconciledRefundInitiated = ({
    reconciliationId,
    lockToken,
    gatewayRefundId,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "RECONCILIATION_REQUIRED",
            lockToken,
        },
        {
            $set: {
                status: "REFUND_INITIATED",
                gatewayRefundId,
                lockedAt: null,
                lockToken: null,
                lastError: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const markRefundManualReview = ({
    reconciliationId,
    lockToken,
    error,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "RECONCILIATION_REQUIRED",
            lockToken,
        },
        {
            $set: {
                status: "MANUAL_REVIEW",
                lastError: error,
                lockedAt: null,
                lockToken: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const claimNextInitiatedRefund = async ({
    now = new Date(),
    leaseDurationMs = 60_000,
} = {}) => {
    const lockToken = crypto.randomUUID();

    const staleBefore = new Date(
        now.getTime() - leaseDurationMs
    );

    return RefundReconciliation.findOneAndUpdate(
        {
            status: "REFUND_INITIATED",
            nextAttemptAt: { $lte: now },
            $or: [
                { lockedAt: null },
                { lockedAt: { $exists: false } },
                { lockedAt: { $lte: staleBefore } },
            ],
        },
        {
            $set: {
                lockedAt: now,
                lockToken,
            },
        },
        {
            sort: { nextAttemptAt: 1, createdAt: 1 },
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const scheduleRefundStatusPoll = ({
    reconciliationId,
    lockToken,
    nextAttemptAt,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "REFUND_INITIATED",
            lockToken,
        },
        {
            $set: {
                nextAttemptAt,
                lockedAt: null,
                lockToken: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );
};

export const markRefundStatusManualReview = ({
    reconciliationId,
    lockToken,
    error,
    session = null,
}) => {
    let query = RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "REFUND_INITIATED",
            lockToken,
        },
        {
            $set: {
                status: "MANUAL_REVIEW",
                lastError: error,
                lockedAt: null,
                lockToken: null,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
        }
    );

    if (session) {
        query = query.session(session);
    }

    return query;
};

export const markRefundAsCompleted = ({
    reconciliationId,
    lockToken,
    refundedAt,
    session,
}) => {
    return RefundReconciliation.findOneAndUpdate(
        {
            _id: reconciliationId,
            status: "REFUND_INITIATED",
            lockToken,
        },
        {
            $set: {
                status: "REFUNDED",
                refundedAt,
                lockedAt: null,
                lockToken: null,
                lastError: null,
            },
        },
        {
            session,
            returnDocument: "after",
            runValidators: true,
        }
    );
};