import mongoose from "mongoose";

import {
    reserveSizeStock,
} from "../products/product.repository.js";
import { deleteCachePattern } from "../products/product.cache.js";

import {
    createReservation,
    findReservationByOrderId,
} from "./reservation.repository.js";

const RESERVATION_ERROR_STATUS = {
    INSUFFICIENT_STOCK: 409,
    IDEMPOTENCY_CONFLICT: 409,
    RESERVATION_CONFLICT: 409,
    INVALID_RESERVATION_TRANSITION: 409,
    INVENTORY_RELEASE_FAILED: 409,
    INVENTORY_COMMIT_FAILED: 409,
    RESERVATION_NOT_FOUND: 404,
};

export class InventoryReservationError extends Error {
    constructor(message, code = "INVENTORY_RESERVATION_FAILED") {
        super(message);
        this.name = "InventoryReservationError";
        this.code = code;
        this.statusCode = RESERVATION_ERROR_STATUS[code] || 400;
    }
}

const normalizeItems = (items) => {
    if (!Array.isArray(items) || items.length === 0) {
        throw new InventoryReservationError(
            "At least one item is required",
            "INVALID_ITEMS"
        );
    }

    const aggregated = new Map();

    for (const item of items) {
        const productId = item.product ?? item.productId;
        const size = item.size?.trim();
        const quantity = item.quantity;

        if (
            !productId ||
            !mongoose.Types.ObjectId.isValid(productId) ||
            typeof size !== "string" ||
            size.length === 0 ||
            !Number.isSafeInteger(quantity) ||
            quantity <= 0
        ) {
            throw new InventoryReservationError(
                "Each item needs a valid product, size, and positive integer quantity",
                "INVALID_ITEM"
            );
        }

        const normalizedProductId = new mongoose.Types.ObjectId(productId);
        const key = `${normalizedProductId.toString()}:${size}`;

        const previous = aggregated.get(key);
        const combinedQuantity = (previous?.quantity ?? 0) + quantity;

        if (!Number.isSafeInteger(combinedQuantity)) {
            throw new InventoryReservationError(
                "Combined item quantity is too large",
                "INVALID_QUANTITY"
            );
        }

        aggregated.set(key, {
            product: normalizedProductId,
            size,
            quantity: combinedQuantity,
        });
    }

    return [...aggregated.values()];
};

const sameReservationItems = (existingItems, requestedItems) => {
    const normalize = (items) =>
        items
            .map((item) => ({
                product: String(item.product),
                size: item.size,
                quantity: item.quantity,
            }))
            .sort((a, b) =>
                `${a.product}:${a.size}`.localeCompare(
                    `${b.product}:${b.size}`
                )
            );

    return (
        JSON.stringify(normalize(existingItems)) ===
        JSON.stringify(normalize(requestedItems))
    );
};

const assertSameReservation = (existing, requestedItems) => {
    if (!sameReservationItems(existing.items, requestedItems)) {
        throw new InventoryReservationError(
            "This order already has a reservation with different items",
            "IDEMPOTENCY_CONFLICT"
        );
    }
};

export const reserveOrderInventory = async ({
    orderId,
    items,
    ttlMinutes = 10,
}) => {
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        throw new InventoryReservationError(
            "Invalid order ID",
            "INVALID_ORDER_ID"
        );
    }

    if (!Number.isSafeInteger(ttlMinutes) || ttlMinutes < 1) {
        throw new InventoryReservationError(
            "Reservation TTL must be a positive integer",
            "INVALID_TTL"
        );
    }

    const normalizedItems = normalizeItems(items);
    const session = await mongoose.startSession();

    let reservation;

    try {
        await session.withTransaction(async () => {
            const existing = await findReservationByOrderId(
                orderId,
                session
            );

            if (existing) {
                assertSameReservation(existing, normalizedItems);
                reservation = existing;
                return;
            }

            for (const item of normalizedItems) {
                const updatedProduct = await reserveSizeStock(
                    item.product,
                    item.size,
                    item.quantity,
                    session
                );

                if (!updatedProduct) {
                    throw new InventoryReservationError(
                        `Insufficient stock for product ${item.product}, size ${item.size}`,
                        "INSUFFICIENT_STOCK"
                    );
                }
            }

            reservation = await createReservation(
                {
                    order: new mongoose.Types.ObjectId(orderId),
                    items: normalizedItems,
                    status: "RESERVED",
                    expiresAt: new Date(
                        Date.now() + ttlMinutes * 60 * 1000
                    ),
                },
                session
            );
        });

        await deleteCachePattern("products:*").catch(() => {});

        return reservation;
    } catch (error) {
        if (error?.code === 11000) {
            const existing = await findReservationByOrderId(orderId);

            if (existing) {
                assertSameReservation(existing, normalizedItems);
                return existing;
            }
        }

        throw error;
    } finally {
        await session.endSession();
    }
};