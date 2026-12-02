import AppError from "../../shared/errors/AppError.js";
import { findOrderById } from "./order.repository.js";
import {
    findCartByUserId,
    saveCart,
} from "../carts/cart.repository.js";

export const fulfillOrder = async (orderId, userId) => {
    const order = await findOrderById(orderId);

    if (!order) {
        throw new AppError("Order not found", 404);
    }

    const ownerId =
        order.user?._id?.toString() ?? order.user?.toString();

    if (ownerId !== userId.toString()) {
        throw new AppError("Unauthorized", 403);
    }

    if (order.status !== "CONFIRMED") {
        throw new AppError(
            "Order is not ready for fulfillment",
            409
        );
    }

    const cart = await findCartByUserId(userId);

    if (cart && cart.items.length > 0) {
        cart.items = [];
        await saveCart(cart);
    }

    return {
        order,
        fulfillmentQueued: true,
    };
};