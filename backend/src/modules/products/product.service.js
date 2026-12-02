import AppError from "../../shared/errors/AppError.js";
import slugify from "slugify";
import cloudinary from "../../config/cloudinary.js";
import { uploadBufferToCloudinary } from "../../shared/utils/cloudinaryUpload.js";

import {
    createProduct,
    findProductBySlug,
    findProductById,
    getProducts,
    updateProduct,
    deleteProduct,
} from "./product.repository.js";

import {
    getCachedProducts,
    setCachedProducts,
    deleteCachePattern,
} from "./product.cache.js";

const invalidateProductCache = async () => {
    await deleteCachePattern("products:*");
};

const syncStockFromSizes = (data) => {
    if (Array.isArray(data.sizes) && data.sizes.length > 0) {
        data.stock = data.sizes.reduce(
            (total, sizeEntry) => total + (Number(sizeEntry.stock) || 0),
            0
        );
    }
    return data;
};

export const createProductService = async (
    productData,
    files = []
) => {
    const uploadedImages = [];
    for (const file of files) {
        const result = await uploadBufferToCloudinary(
            file,
            "readybuy/products"
        );
        uploadedImages.push({
            url: result.secure_url,
            publicId: result.public_id,
        });
    }

    const payload = syncStockFromSizes({
        ...productData,
        slug: slugify(productData.name, {
            lower: true,
            strict: true,
        }),
        images: uploadedImages.length
            ? uploadedImages
            : productData.images || [],
    });

    const product = await createProduct(payload);
    await invalidateProductCache();
    return product;
};

export const getProductsService = async (query) => {
    const cacheKey = `products:${JSON.stringify(query)}`;
    const cached = await getCachedProducts(cacheKey);
    if (cached) {
        return cached;
    }
    const products = await getProducts(query);
    await setCachedProducts(cacheKey, products);
    return products;
};

export const getProductBySlugService = async (slug) => {
    const product = await findProductBySlug(slug);
    if (!product) {
        throw new AppError("Product not found", 404);
    }
    return product;
};

export const updateProductService = async (
    id,
    payload,
    files = []
) => {
    const existingProduct = await findProductById(id);
    if (!existingProduct) {
        throw new AppError("Product not found", 404);
    }

    const mergedPayload = { ...payload };
    if (Array.isArray(mergedPayload.sizes)) {
        const reservedBySize = new Map(
            (existingProduct.sizes || []).map((entry) => [
                entry.name,
                Number(entry.reservedStock) || 0,
            ])
        );
        mergedPayload.sizes = mergedPayload.sizes.map((entry) => ({
            ...entry,
            reservedStock:
                entry.reservedStock !== undefined
                    ? entry.reservedStock
                    : (reservedBySize.get(entry.name) ?? 0),
        }));
    }

    const nextPayload = syncStockFromSizes(mergedPayload);

    if (nextPayload.name) {
        nextPayload.slug = slugify(nextPayload.name, {
            lower: true,
            strict: true,
            trim: true,
        });
    }

    const uploadedImages = [];
    for (const file of files) {
        const result = await uploadBufferToCloudinary(
            file,
            "readybuy/products"
        );
        uploadedImages.push({
            url: result.secure_url,
            publicId: result.public_id,
        });
    }

    if (
        nextPayload.existingImages !== undefined ||
        uploadedImages.length > 0
    ) {
        const retained = Array.isArray(nextPayload.existingImages)
            ? nextPayload.existingImages.filter(
                (img) => img && typeof img === "object" && img.url
            )
            : existingProduct.images || [];
        nextPayload.images = [...retained, ...uploadedImages];
        delete nextPayload.existingImages;
    }

    const product = await updateProduct(id, nextPayload);
    if (!product) {
        throw new AppError("Product not found", 404);
    }
    await invalidateProductCache();
    return product;
};

export const deleteProductService = async (id) => {
    const product = await findProductById(id);
    if (!product) {
        throw new AppError("Product not found", 404);
    }

    for (const image of product.images || []) {
        if (image?.publicId) {
            await cloudinary.uploader.destroy(image.publicId);
        }
    }

    await deleteProduct(id);
    await invalidateProductCache();
    return product;
};

export const validateInventoryQuantity = (quantity) => {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error(
            "Inventory quantity must be a positive safe integer"
        );
    }
};