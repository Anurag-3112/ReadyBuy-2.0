
import mongoose from "mongoose";

const reservationItemSchema = new mongoose.Schema(
    {
        product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Product",
            required: true,
        },
        size: {
            type: String,
            required: true,
            trim: true,
        },
        quantity: {
            type: Number,
            required: true,
            min: 1,
            validate: {
                validator: Number.isSafeInteger,
                message: "Quantity must be a safe integer",
            },
        },
    },
    { _id: false }
);

const reservationSchema = new mongoose.Schema(
    {
        order: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Order",
            required: true,
            unique: true,
            index: true,
        },

        items: {
            type: [reservationItemSchema],
            required: true,
            validate: {
                validator: (items) => items.length > 0,
                message: "A reservation must contain at least one item",
            },
        },

        status: {
            type: String,
            enum: ["RESERVED", "COMMITTED", "RELEASED", "EXPIRED"],
            default: "RESERVED",
            required: true,
            index: true,
        },

        expiresAt: {
            type: Date,
            required: true,
            index: true,
        },

        committedAt: {
            type: Date,
            default: null,
        },

        releasedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

reservationSchema.index({ status: 1, expiresAt: 1 });

const Reservation = mongoose.model(
    "Reservation",
    reservationSchema
);

export default Reservation;
