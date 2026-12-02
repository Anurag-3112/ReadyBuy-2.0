import { beforeEach, describe, expect, it, vi } from "vitest";
import AppError from "../../src/shared/errors/AppError.js";
import { addWishlistSchema } from "../../src/modules/wishlist/wishlist.validation.js";
import {
    createReviewSchema,
    updateReviewSchema,
} from "../../src/modules/reviews/review.validation.js";
import {
    createProductSchema,
    normalizeProductMultipartBody,
} from "../../src/modules/products/product.validation.js";

const mocks = vi.hoisted(() => ({
    findUsers: vi.fn(),
    findUserById: vi.fn(),
    updateUserRole: vi.fn(),
    updateUserStatus: vi.fn(),
    deleteUser: vi.fn(),
    findCartByUserId: vi.fn(),
    createCart: vi.fn(),
    saveCart: vi.fn(),
    findProductById: vi.fn(),
    findOrderById: vi.fn(),
    updateOrderStatus: vi.fn(),
    releaseReservation: vi.fn(),
}));

vi.mock("../../src/modules/users/user.repository.js", () => ({
    findUsers: mocks.findUsers,
    findUserById: mocks.findUserById,
    updateUserRole: mocks.updateUserRole,
    updateUserStatus: mocks.updateUserStatus,
    deleteUser: mocks.deleteUser,
}));

vi.mock("../../src/modules/carts/cart.repository.js", () => ({
    findCartByUserId: mocks.findCartByUserId,
    createCart: mocks.createCart,
    saveCart: mocks.saveCart,
}));

vi.mock("../../src/modules/products/product.repository.js", () => ({
    findProductById: mocks.findProductById,
}));

vi.mock("../../src/modules/orders/order.repository.js", () => ({
    createOrder: vi.fn(),
    findOrdersByUser: vi.fn(),
    findOrderById: mocks.findOrderById,
    findAllOrders: vi.fn(),
    getOrderStats: vi.fn(),
    getRecentOrders: vi.fn(),
    updateOrderStatus: mocks.updateOrderStatus,
    deleteOrder: vi.fn(),
    confirmPendingOrder: vi.fn(),
}));

vi.mock("../../src/modules/reservations/reservation.lifecycle.service.js", () => ({
    releaseReservation: mocks.releaseReservation,
    finalizeReservationInSession: vi.fn(),
}));

import {
    getUserService,
    updateStatusService,
} from "../../src/modules/users/user.service.js";
import {
    addToCartService,
    getCartService,
    updateCartItemService,
} from "../../src/modules/carts/cart.service.js";
import { updateOrderStatusService } from "../../src/modules/orders/order.service.js";

describe("Core service & validation regressions", () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    describe("user.service.js AppError status codes & validation", () => {
        it("throws 400 AppError for malformed ObjectId", async () => {
            await expect(getUserService("not-an-object-id")).rejects.toMatchObject({
                statusCode: 400,
                message: "Invalid user id",
            });
        });

        it("throws 404 AppError when user does not exist", async () => {
            mocks.findUserById.mockResolvedValue(null);

            await expect(
                getUserService("507f1f77bcf86cd799439011")
            ).rejects.toMatchObject({
                statusCode: 404,
                message: "User not found",
            });
        });

        it("rejects deprecated INACTIVE status with 400 AppError", async () => {
            await expect(
                updateStatusService("507f1f77bcf86cd799439011", "INACTIVE")
            ).rejects.toMatchObject({
                statusCode: 400,
                message: "Invalid status",
            });
        });
    });

    describe("Validation schemas match validate.middleware req.body", () => {
        it("validates flat wishlist payload", async () => {
            const parsed = await addWishlistSchema.parseAsync({
                product: "507f1f77bcf86cd799439011",
            });
            expect(parsed).toEqual({ product: "507f1f77bcf86cd799439011" });
        });

        it("coerces multipart string rating in review schemas", async () => {
            const created = await createReviewSchema.parseAsync({
                product: "507f1f77bcf86cd799439011",
                rating: "5",
                comment: "Really comfortable fit and fabric quality!",
            });
            expect(created.rating).toBe(5);

            const updated = await updateReviewSchema.parseAsync({
                rating: "4",
            });
            expect(updated.rating).toBe(4);
        });

        it("normalizes FormData bracket price and JSON sizes before Zod validation", async () => {
            const req = {
                body: {
                    name: "Classic Tee",
                    description: "Soft combed cotton crewneck tee",
                    category: "men",
                    "price[original]": "1299",
                    "price[discounted]": "999",
                    sizes: JSON.stringify([
                        { name: "M", stock: 5 },
                        { name: "L", stock: 0 },
                    ]),
                    isFeatured: "true",
                },
            };

            let nextCalled = false;
            normalizeProductMultipartBody(req, {}, () => {
                nextCalled = true;
            });

            expect(nextCalled).toBe(true);
            const parsed = await createProductSchema.parseAsync(req.body);
            expect(parsed.price).toEqual({ original: 1299, discounted: 999 });
            expect(parsed.sizes).toHaveLength(2);
            expect(parsed.isFeatured).toBe(true);
        });
    });

    describe("cart.service.js stock checks & deleted product filtering", () => {
        it("rejects adding quantity above selected size stock", async () => {
            mocks.findProductById.mockResolvedValue({
                _id: "prod_1",
                status: "ACTIVE",
                stock: 20,
                sizes: [
                    { name: "M", stock: 2 },
                    { name: "L", stock: 18 },
                ],
            });

            await expect(
                addToCartService("user_1", "prod_1", "M", 3)
            ).rejects.toThrow(AppError);
        });

        it("rejects updating cart quantity above size stock", async () => {
            mocks.findCartByUserId.mockResolvedValue({
                user: "user_1",
                items: [
                    {
                        product: { _id: "prod_1" },
                        size: "S",
                        quantity: 1,
                    },
                ],
            });
            mocks.findProductById.mockResolvedValue({
                _id: "prod_1",
                status: "ACTIVE",
                stock: 10,
                sizes: [{ name: "S", stock: 2 }],
            });

            await expect(
                updateCartItemService("user_1", "prod_1", "S", 4)
            ).rejects.toMatchObject({
                statusCode: 400,
                message: "Insufficient stock",
            });
        });

        it("filters and persists cleanup of null deleted products when computing cart totals", async () => {
            mocks.findCartByUserId.mockResolvedValue({
                items: [
                    { product: null, size: "M", quantity: 1 },
                    {
                        product: {
                            _id: "prod_2",
                            price: { discounted: 500 },
                        },
                        size: "L",
                        quantity: 2,
                    },
                ],
            });

            const summary = await getCartService("user_1");
            expect(mocks.saveCart).toHaveBeenCalledOnce();
            expect(summary.cart.items).toHaveLength(1);
            expect(summary.totalItems).toBe(2);
            expect(summary.totalAmount).toBe(1000);
        });

        it("strips orphaned null product items before adding to cart", async () => {
            const cartDoc = {
                user: "user_1",
                items: [{ product: null, size: "M", quantity: 1 }],
            };
            mocks.findProductById.mockResolvedValue({
                _id: "prod_3",
                status: "ACTIVE",
                stock: 5,
                sizes: [{ name: "L", stock: 5 }],
            });
            mocks.findCartByUserId.mockResolvedValue(cartDoc);

            await addToCartService("user_1", "prod_3", "L", 1);

            expect(mocks.saveCart).toHaveBeenCalledWith(cartDoc);
            expect(cartDoc.items).toEqual([
                { product: "prod_3", size: "L", quantity: 1 },
            ]);
        });
    });

    describe("order.service.js status transitions & pending cancellation", () => {
        it("rejects backward transition from SHIPPED to CONFIRMED with 409", async () => {
            mocks.findOrderById.mockResolvedValue({
                _id: "ord_1",
                status: "SHIPPED",
            });

            await expect(
                updateOrderStatusService("ord_1", "CONFIRMED")
            ).rejects.toMatchObject({
                statusCode: 409,
            });
        });

        it("releases PENDING inventory reservation when cancelling a PENDING order", async () => {
            mocks.findOrderById.mockResolvedValue({
                _id: "ord_2",
                status: "PENDING",
            });
            mocks.releaseReservation.mockResolvedValue({ status: "RELEASED" });
            mocks.updateOrderStatus.mockResolvedValue({
                _id: "ord_2",
                status: "CANCELLED",
            });

            const updated = await updateOrderStatusService("ord_2", "CANCELLED");

            expect(mocks.releaseReservation).toHaveBeenCalledWith("ord_2");
            expect(updated.status).toBe("CANCELLED");
        });
    });
});
