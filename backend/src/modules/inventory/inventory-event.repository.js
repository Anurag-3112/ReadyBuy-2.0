
import InventoryEvent from "./inventory-event.model.js";

export const findInventoryEvent = (orderId) =>
    InventoryEvent.findOne({ orderId });

export const createInventoryEvent = (orderId) =>
    InventoryEvent.create({
        orderId,
        status: "PROCESSING",
    });

export const markInventoryCompleted = (orderId) =>
    InventoryEvent.findOneAndUpdate(
        {
            orderId,
            status: "PROCESSING",
        },
        {
            $set: {
                status: "COMPLETED",
                processedAt: new Date(),
            },
            $unset: {
                error: 1,
            },
        },
        {
            new: true,
        }
    );

export const markInventoryFailed = (orderId, error) =>
    InventoryEvent.findOneAndUpdate(
        {
            orderId,
            status: "PROCESSING",
        },
        {
            $set: {
                status: "FAILED",
                error:
                    error?.message ||
                    "Inventory processing failed",
            },
        },
        {
            new: true,
        }
    );

export const markInventoryProcessing = (orderId) =>
    InventoryEvent.findOneAndUpdate(
        {
            orderId,
            status: "FAILED",
        },
        {
            $set: {
                status: "PROCESSING",
            },
            $unset: {
                error: 1,
                processedAt: 1,
            },
        },
        {
            new: true,
        }
    );
