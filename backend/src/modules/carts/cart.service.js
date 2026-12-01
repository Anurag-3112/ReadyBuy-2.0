import AppError from "../../shared/errors/AppError.js";
import {
    findCartByUserId,
    createCart,
    saveCart,
} from "./cart.repository.js";
import {
    findProductById,
} from "../products/product.repository.js";

const assertValidQuantity = (quantity) => {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new AppError("Quantity must be a positive integer", 400);
    }
};

const getAvailableStockForSize = (product, size) => {
    if (!size || typeof size !== "string" || !size.trim()) {
        throw new AppError("Product size is required", 400);
    }

    if (Array.isArray(product.sizes) && product.sizes.length > 0) {
        const sizeEntry = product.sizes.find(
            (entry) => entry.name === size.trim()
        );
        if (!sizeEntry) {
            throw new AppError(`Size ${size} is not available for this product`, 400);
        }
        return sizeEntry.stock;
    }

    return product.stock;
};

const stripOrphanedCartItems = (cart) => {
    const originalLength = cart.items.length;
    cart.items = cart.items.filter((item) => Boolean(item.product));
    return cart.items.length !== originalLength;
};

const getCartItemProductId = (item) =>
    (item.product?._id ?? item.product)?.toString();

export const addToCartService = async (
    userId,
    productId,
    size,
    quantity = 1
) => {
    assertValidQuantity(quantity);

    const product = await findProductById(productId);

    if (!product || product.status !== "ACTIVE") {
        throw new AppError("Product not found", 404);
    }

    const availableStock = getAvailableStockForSize(product, size);

    if (quantity > availableStock) {
        throw new AppError("Insufficient stock", 400);
    }

    let cart = await findCartByUserId(userId);

    if (!cart) {
        cart = await createCart({
            user: userId,
            items: [],
        });
    }

    stripOrphanedCartItems(cart);

    const normalizedSize = size.trim();
    const existingItem = cart.items.find(
        (item) =>
            getCartItemProductId(item) === productId.toString() &&
            item.size === normalizedSize
    );

    if (
        existingItem &&
        existingItem.quantity + quantity > availableStock
    ) {
        throw new AppError("Insufficient stock", 400);
    }

    if (existingItem) {
        existingItem.quantity += quantity;
    } else {
        cart.items.push({
            product: productId,
            size: normalizedSize,
            quantity,
        });
    }

    await saveCart(cart);

    return await findCartByUserId(userId);
};

export const getCartService = async (userId) => {
    const cart = await findCartByUserId(userId);

    if (!cart) {
        return {
            cart: {
                items: [],
            },
            totalItems: 0,
            totalAmount: 0,
        };
    }

    let totalItems = 0;
    let totalAmount = 0;

    if (stripOrphanedCartItems(cart)) {
        await saveCart(cart);
    }

    cart.items.forEach((item) => {
        totalItems += item.quantity;
        totalAmount +=
            (item.product?.price?.discounted || 0) *
            item.quantity;
    });

    return {
        cart,
        totalItems,
        totalAmount: Number(totalAmount.toFixed(2)),
    };
};

export const updateCartItemService = async (
    userId,
    productId,
    size,
    quantity
) => {
    assertValidQuantity(quantity);

    const cart = await findCartByUserId(userId);

    if (!cart) {
        throw new AppError("Cart not found", 404);
    }

    const removedOrphans = stripOrphanedCartItems(cart);

    const normalizedSize = size?.trim();
    const item = cart.items.find(
        (entry) =>
            getCartItemProductId(entry) === productId.toString() &&
            entry.size === normalizedSize
    );

    if (!item) {
        if (removedOrphans) {
            await saveCart(cart);
        }
        throw new AppError("Item not found in cart", 404);
    }

    const product = await findProductById(productId);
    if (!product || product.status !== "ACTIVE") {
        throw new AppError("Product not found", 404);
    }

    const availableStock = getAvailableStockForSize(product, normalizedSize);
    if (quantity > availableStock) {
        throw new AppError("Insufficient stock", 400);
    }

    item.quantity = quantity;

    await saveCart(cart);

    return await findCartByUserId(userId);
};

export const removeFromCartService = async (
    userId,
    productId,
    size
) => {
    const cart = await findCartByUserId(userId);

    if (!cart) {
        throw new AppError("Cart not found", 404);
    }

    stripOrphanedCartItems(cart);

    const normalizedSize = size?.trim();
    cart.items = cart.items.filter(
        (item) =>
            !(
                getCartItemProductId(item) === productId.toString() &&
                item.size === normalizedSize
            )
    );

    await saveCart(cart);

    return await findCartByUserId(userId);
};