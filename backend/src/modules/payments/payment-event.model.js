import mongoose from "mongoose";

const paymentEventSchema = new mongoose.Schema(
    {
        eventId: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },
        event: {
            type: String,
            required: true,
            trim: true,
        },
        processed: {
            type: Boolean,
            default: false,
        },
        processing: {
            type: Boolean,
            default: false,
            index: true,
        },

        lockedAt: {
            type: Date,
            default: null,
        },

        lockToken: {
            type: String,
            default: null,
        },

        attempts: {
            type: Number,
            default: 0,
            min: 0,
        },
        processedAt: {
            type: Date,
        },
        error: {
            type: String,
            trim: true,
        },
    },
    {
        timestamps: true,
    }
);

export default mongoose.model(
    "PaymentEvent",
    paymentEventSchema
);