
import mongoose from "mongoose";

const outboxEventSchema = new mongoose.Schema(
    {
        eventId: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },

        eventType: {
            type: String,
            required: true,
            trim: true,
        },

        aggregateType: {
            type: String,
            required: true,
            trim: true,
        },

        aggregateId: {
            type: String,
            required: true,
            index: true,
        },

        payload: {
            type: mongoose.Schema.Types.Mixed,
            required: true,
        },

        status: {
            type: String,
            enum: ["PENDING", "PROCESSING", "PUBLISHED"],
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

        publishedAt: {
            type: Date,
        },

        lastError: {
            type: String,
            trim: true,
        },

    },
    {
        timestamps: true,
    }
);

outboxEventSchema.index({
    status: 1,
    nextAttemptAt: 1,
    createdAt: 1,
});

export default mongoose.model("OutboxEvent", outboxEventSchema);
