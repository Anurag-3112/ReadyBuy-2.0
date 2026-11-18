
import mongoose from "mongoose";

const refundReconciliationSchema = new mongoose.Schema(
    {
        payment: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Payment",
            required: true,
            unique: true,
        },

        order: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Order",
            required: true,
            index: true,
        },

        gatewayPaymentId: {
            type: String,
            required: true,
            trim: true,
        },

        // Store monetary amounts in the smallest currency unit.
        // For INR, this means paise.
        amountPaise: {
            type: Number,
            required: true,
            min: 1,
        },

        currency: {
            type: String,
            required: true,
            uppercase: true,
            default: "INR",
        },

        status: {
            type: String,
            enum: [
                "PENDING",
                "PROCESSING",
                "RETRY_PENDING",
                "RECONCILIATION_REQUIRED",
                "REFUND_INITIATED",
                "REFUNDED",
                "MANUAL_REVIEW",
            ],
            default: "PENDING",
            index: true,
        },

        attempts: {
            type: Number,
            default: 0,
            min: 0,
        },

        nextAttemptAt: {
            type: Date,
            default: Date.now,
            index: true,
        },

        lockedAt: {
            type: Date,
        },

        lockToken: {
            type: String,
            default: null,
        },

        gatewayRefundId: {
            type: String,
            trim: true,
        },

        lastError: {
            type: String,
            trim: true,
        },

        refundedAt: {
            type: Date,
        },
    },
    {
        timestamps: true,
    }
);

refundReconciliationSchema.index({
    status: 1,
    nextAttemptAt: 1,
    createdAt: 1,
});

export default mongoose.model(
    "RefundReconciliation",
    refundReconciliationSchema
);
