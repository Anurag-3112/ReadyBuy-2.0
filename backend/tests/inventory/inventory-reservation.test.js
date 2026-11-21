
import "dotenv/config";

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

const { releaseReservedSizeStockMock } = vi.hoisted(() => ({
    releaseReservedSizeStockMock: vi.fn(),
}));

vi.mock("../../src/modules/products/product.repository.js", async (importOriginal) => {
    const actual = await importOriginal();

    return {
        ...actual,
        releaseReservedSizeStock: releaseReservedSizeStockMock,
    };
});

import mongoose from "mongoose";

import Product from "../../src/modules/products/product.model.js";
import Reservation from "../../src/modules/reservations/reservation.model.js";

import {
    reserveOrderInventory,
} from "../../src/modules/reservations/reservation.service.js";

import {
    finalizeReservation,
} from "../../src/modules/reservations/reservation.lifecycle.service.js";

import {
    processExpiredReservations,
} from "../../src/modules/reservations/reservation.expiration.worker.js";

const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI;

let productA;
let productB;
let orderId;

const createProduct = async ({ name, size, stock }) => {
    return Product.create({
        name,
        slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${new mongoose.Types.ObjectId()}`,
        description: `Test product ${name}`,
        brand: "TestBrand",
        category: "men",
        images: [],
        price: {
            original: 1000,
            discounted: 900,
        },
        sizes: [
            {
                name: size,
                stock,
                reservedStock: 0,
            },
        ],
        status: "ACTIVE",
    });
};

const getSizeInventory = async (productId, size) => {
    const product = await Product.findById(productId).lean();

    if (!product) {
        throw new Error(`Product ${productId} not found`);
    }

    const sizeEntry = product.sizes.find(
        (entry) => entry.name === size
    );

    if (!sizeEntry) {
        throw new Error(`Size ${size} not found`);
    }

    return {
        stock: sizeEntry.stock,
        reservedStock: sizeEntry.reservedStock,
    };
};

describe("Inventory reservation integration tests", () => {
    beforeAll(async () => {
        if (!MONGODB_TEST_URI) {
            throw new Error(
                "Set MONGODB_TEST_URI to a dedicated replica-set test database"
            );
        }

        await mongoose.connect(MONGODB_TEST_URI);
    });

    beforeEach(async () => {
        releaseReservedSizeStockMock.mockReset();

        // Delegate to the real repository implementation by default.
        const repository = await vi.importActual(
            "../../src/modules/products/product.repository.js"
        );

        releaseReservedSizeStockMock.mockImplementation(
            repository.releaseReservedSizeStock
        );

        await Reservation.deleteMany({});
        await Product.deleteMany({});

        productA = await createProduct({
            name: "Test Shirt",
            size: "M",
            stock: 10,
        });

        productB = await createProduct({
            name: "Test Jacket",
            size: "L",
            stock: 5,
        });

        orderId = new mongoose.Types.ObjectId();
    });

    afterAll(async () => {
        await mongoose.disconnect();
    });

    it("reserves stock for the requested size", async () => {
        const reservation = await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
        });

        expect(reservation.status).toBe("RESERVED");

        await expect(
            getSizeInventory(productA._id, "M")
        ).resolves.toEqual({
            stock: 7,
            reservedStock: 3,
        });
    });

    it("rolls back every item if one item is unavailable", async () => {
        await expect(
            reserveOrderInventory({
                orderId,
                items: [
                    {
                        product: productA._id,
                        size: "M",
                        quantity: 2,
                    },
                    {
                        product: productB._id,
                        size: "L",
                        quantity: 99,
                    },
                ],
            })
        ).rejects.toMatchObject({
            code: "INSUFFICIENT_STOCK",
        });

        expect(
            await getSizeInventory(productA._id, "M")
        ).toEqual({
            stock: 10,
            reservedStock: 0,
        });

        expect(
            await getSizeInventory(productB._id, "L")
        ).toEqual({
            stock: 5,
            reservedStock: 0,
        });

        expect(
            await Reservation.findOne({ order: orderId })
        ).toBeNull();
    });

    it("does not reserve stock twice for the same order", async () => {
        const items = [
            {
                product: productA._id,
                size: "M",
                quantity: 3,
            },
        ];

        await reserveOrderInventory({ orderId, items });
        await reserveOrderInventory({ orderId, items });

        expect(
            await getSizeInventory(productA._id, "M")
        ).toEqual({
            stock: 7,
            reservedStock: 3,
        });

        expect(
            await Reservation.countDocuments({ order: orderId })
        ).toBe(1);
    });

    // CONCURRENCY TEST 1:
    // Two different orders compete for the final unit.
    it("prevents overselling when two orders compete for the last unit", async () => {
        const scarceProduct = await createProduct({
            name: "Scarce Shirt",
            size: "M",
            stock: 1,
        });

        const orderA = new mongoose.Types.ObjectId();
        const orderB = new mongoose.Types.ObjectId();

        const results = await Promise.allSettled([
            reserveOrderInventory({
                orderId: orderA,
                items: [
                    {
                        product: scarceProduct._id,
                        size: "M",
                        quantity: 1,
                    },
                ],
            }),
            reserveOrderInventory({
                orderId: orderB,
                items: [
                    {
                        product: scarceProduct._id,
                        size: "M",
                        quantity: 1,
                    },
                ],
            }),
        ]);

        const successful = results.filter(
            (result) => result.status === "fulfilled"
        );

        const failed = results.filter(
            (result) => result.status === "rejected"
        );

        expect(successful).toHaveLength(1);
        expect(failed).toHaveLength(1);

        // The losing request must fail. Its precise error can depend on
        // transaction scheduling, so verify the invariant and not one
        // specific MongoDB transaction error code.
        expect(failed[0].reason).toBeInstanceOf(Error);

        await expect(
            getSizeInventory(scarceProduct._id, "M")
        ).resolves.toEqual({
            stock: 0,
            reservedStock: 1,
        });

        expect(
            await Reservation.countDocuments({
                order: { $in: [orderA, orderB] },
            })
        ).toBe(1);
    });

    it("commits a reservation only once", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
        });

        await finalizeReservation({
            orderId,
            action: "COMMIT",
        });

        await finalizeReservation({
            orderId,
            action: "COMMIT",
        });

        expect(
            await getSizeInventory(productA._id, "M")
        ).toEqual({
            stock: 7,
            reservedStock: 0,
        });

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(reservation.status).toBe("COMMITTED");
    });

    it("releases a reservation only once", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
        });

        await finalizeReservation({
            orderId,
            action: "RELEASE",
        });

        await finalizeReservation({
            orderId,
            action: "RELEASE",
        });

        expect(
            await getSizeInventory(productA._id, "M")
        ).toEqual({
            stock: 10,
            reservedStock: 0,
        });

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(reservation.status).toBe("RELEASED");
    });

    // CONCURRENCY TEST 2:
    // Commit and release race to finalize the same reservation.
    it("allows only one concurrent commit or release to finalize a reservation", async () => {
        const quantity = 3;

        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity,
                },
            ],
        });

        const results = await Promise.allSettled([
            finalizeReservation({
                orderId,
                action: "COMMIT",
            }),
            finalizeReservation({
                orderId,
                action: "RELEASE",
            }),
        ]);

        const successful = results.filter(
            (result) => result.status === "fulfilled"
        );

        const failed = results.filter(
            (result) => result.status === "rejected"
        );

        expect(successful).toHaveLength(1);
        expect(failed).toHaveLength(1);

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(["COMMITTED", "RELEASED"]).toContain(
            reservation.status
        );

        const inventory = await getSizeInventory(
            productA._id,
            "M"
        );

        expect(inventory.reservedStock).toBe(0);

        if (reservation.status === "COMMITTED") {
            // The stock was sold; it is not returned to available stock.
            expect(inventory).toEqual({
                stock: 7,
                reservedStock: 0,
            });
        } else {
            // The reservation was released; stock is available again.
            expect(inventory).toEqual({
                stock: 10,
                reservedStock: 0,
            });
        }
    });

    it("does not commit an expired reservation", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
            ttlMinutes: 1,
        });

        await Reservation.updateOne(
            { order: orderId },
            {
                $set: {
                    expiresAt: new Date(Date.now() - 1000),
                },
            }
        );

        const result = await finalizeReservation({
            orderId,
            action: "COMMIT",
        });

        expect(result.status).toBe("EXPIRED");

        expect(
            await getSizeInventory(productA._id, "M")
        ).toEqual({
            stock: 10,
            reservedStock: 0,
        });
    });

    it("expires reservations and restores stock", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
        });

        await Reservation.updateOne(
            { order: orderId },
            {
                $set: {
                    expiresAt: new Date(Date.now() - 1000),
                },
            }
        );

        const result = await processExpiredReservations();

        expect(result.expired).toBe(1);
        expect(result.failed).toBe(0);

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(reservation.status).toBe("EXPIRED");

        await expect(
            getSizeInventory(productA._id, "M")
        ).resolves.toEqual({
            stock: 10,
            reservedStock: 0,
        });
    });

    it("does not restore stock twice when the worker runs again", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
        });

        await Reservation.updateOne(
            { order: orderId },
            {
                $set: {
                    expiresAt: new Date(Date.now() - 1000),
                },
            }
        );

        await processExpiredReservations();
        const secondResult = await processExpiredReservations();

        expect(secondResult.expired).toBe(0);

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(reservation.status).toBe("EXPIRED");

        await expect(
            getSizeInventory(productA._id, "M")
        ).resolves.toEqual({
            stock: 10,
            reservedStock: 0,
        });
    });

    it("leaves an unexpired reservation RESERVED", async () => {
        await reserveOrderInventory({
            orderId,
            items: [
                {
                    product: productA._id,
                    size: "M",
                    quantity: 3,
                },
            ],
            ttlMinutes: 10,
        });

        const result = await processExpiredReservations();

        expect(result.expired).toBe(0);
        expect(result.failed).toBe(0);

        const reservation = await Reservation.findOne({
            order: orderId,
        });

        expect(reservation.status).toBe("RESERVED");

        await expect(
            getSizeInventory(productA._id, "M")
        ).resolves.toEqual({
            stock: 7,
            reservedStock: 3,
        });
    });

    it(
        "keeps reservation status and stock unchanged when expiration fails",
        async () => {
            await reserveOrderInventory({
                orderId,
                items: [
                    {
                        product: productA._id,
                        size: "M",
                        quantity: 3,
                    },
                ],
            });

            await Reservation.updateOne(
                { order: orderId },
                {
                    $set: {
                        expiresAt: new Date(Date.now() - 1000),
                    },
                }
            );

            const inventoryBefore = await getSizeInventory(
                productA._id,
                "M"
            );

            releaseReservedSizeStockMock.mockRejectedValueOnce(
                new Error("Simulated inventory release failure")
            );

            const result = await processExpiredReservations();

            expect(result.failed).toBe(1);
            expect(result.expired).toBe(0);

            const reservation = await Reservation.findOne({
                order: orderId,
            });

            expect(reservation.status).toBe("RESERVED");

            await expect(
                getSizeInventory(productA._id, "M")
            ).resolves.toEqual(inventoryBefore);
        },
        15000
    );
});
