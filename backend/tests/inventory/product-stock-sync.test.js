import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    findOneAndUpdate: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    findById: vi.fn(),
    deleteCachePattern: vi.fn(),
}));

vi.mock("../../src/modules/products/product.model.js", () => ({
    default: {
        findOneAndUpdate: mocks.findOneAndUpdate,
        findByIdAndUpdate: mocks.findByIdAndUpdate,
        findById: mocks.findById,
    },
}));

vi.mock("../../src/modules/products/product.cache.js", () => ({
    getCachedProducts: vi.fn(),
    setCachedProducts: vi.fn(),
    deleteCachePattern: mocks.deleteCachePattern,
}));

import {
    reserveSizeStock,
    releaseReservedSizeStock,
} from "../../src/modules/products/product.repository.js";
import { updateProductService } from "../../src/modules/products/product.service.js";

describe("Product stock synchronization", () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });

    it("reserveSizeStock decrements size stock and syncs total Product.stock", async () => {
        const afterReserve = {
            _id: "prod_1",
            sizes: [
                { name: "M", stock: 3, reservedStock: 2 },
                { name: "L", stock: 5, reservedStock: 0 },
            ],
            stock: 0,
        };
        const syncedDoc = {
            ...afterReserve,
            stock: 8,
        };

        mocks.findOneAndUpdate.mockResolvedValue(afterReserve);
        mocks.findByIdAndUpdate.mockResolvedValue(syncedDoc);

        const result = await reserveSizeStock("prod_1", "M", 2, "session_1");

        expect(mocks.findOneAndUpdate).toHaveBeenCalledOnce();
        expect(mocks.findByIdAndUpdate).toHaveBeenCalledWith(
            "prod_1",
            { $set: { stock: 8 } },
            { returnDocument: "after", session: "session_1" }
        );
        expect(result.stock).toBe(8);
    });

    it("releaseReservedSizeStock restores size stock and syncs total Product.stock", async () => {
        const afterRelease = {
            _id: "prod_1",
            sizes: [
                { name: "M", stock: 5, reservedStock: 0 },
                { name: "L", stock: 5, reservedStock: 0 },
            ],
            stock: 8,
        };
        const syncedDoc = {
            ...afterRelease,
            stock: 10,
        };

        mocks.findOneAndUpdate.mockResolvedValue(afterRelease);
        mocks.findByIdAndUpdate.mockResolvedValue(syncedDoc);

        const result = await releaseReservedSizeStock(
            "prod_1",
            "M",
            2,
            "session_2"
        );

        expect(mocks.findByIdAndUpdate).toHaveBeenCalledWith(
            "prod_1",
            { $set: { stock: 10 } },
            { returnDocument: "after", session: "session_2" }
        );
        expect(result.stock).toBe(10);
    });

    it("updateProductService preserves existing reservedStock per size and syncs total stock", async () => {
        mocks.findById.mockResolvedValue({
            _id: "prod_1",
            name: "Classic Tee",
            sizes: [
                { name: "M", stock: 3, reservedStock: 2 },
                { name: "L", stock: 5, reservedStock: 0 },
            ],
            images: [],
        });
        mocks.findByIdAndUpdate.mockImplementation((_id, update) => update);

        const updated = await updateProductService("prod_1", {
            sizes: [
                { name: "M", stock: 6 },
                { name: "L", stock: 4 },
            ],
        });

        expect(updated.stock).toBe(10);
        expect(updated.sizes).toEqual([
            { name: "M", stock: 6, reservedStock: 2 },
            { name: "L", stock: 4, reservedStock: 0 },
        ]);
        expect(mocks.deleteCachePattern).toHaveBeenCalledWith("products:*");
    });
});
