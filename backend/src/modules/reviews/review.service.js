import AppError from "../../shared/errors/AppError.js";
import Product from "../products/product.model.js";
import Order from "../orders/order.model.js";
import { uploadBufferToCloudinary } from "../../shared/utils/cloudinaryUpload.js";
import {
    createReviewRepository,
    getReviewByIdRepository,
    getReviewByUserAndProductRepository,
    getReviewsByProductRepository,
    getReviewsByUserRepository,
    updateReviewRepository,
    deleteReviewRepository,
    getProductReviewStatsRepository,
    getRatingDistributionRepository,
} from "./review.repository.js";

const updateProductRating = async (productId) => {
    const stats =
        await getProductReviewStatsRepository(productId);

    const average = Number(
        (stats.averageRating || 0).toFixed(1)
    );
    const count = stats.reviewCount || 0;

    await Product.findByIdAndUpdate(
        productId,
        {
            "rating.average": average,
            "rating.count": count,
            reviewCount: count,
        }
    );
};

const uploadReviewImages = async (files = []) => {
    if (!Array.isArray(files) || files.length === 0) {
        return [];
    }

    const uploadedUrls = [];
    for (const file of files) {
        const result = await uploadBufferToCloudinary(
            file,
            "readybuy/reviews"
        );
        uploadedUrls.push(result.secure_url);
    }

    return uploadedUrls;
};

export const createReviewService = async (
    userId,
    payload,
    files = []
) => {
    const product = await Product.findById(payload.product);
    if (!product) {
        throw new AppError("Product not found.", 404);
    }

    const existing =
        await getReviewByUserAndProductRepository(
            userId,
            payload.product
        );

    if (existing) {
        throw new AppError(
            "You have already reviewed this product.",
            409
        );
    }

    const order = await Order.findOne({
        user: userId,
        "items.product": payload.product,
        status: "DELIVERED",
    });

    const uploadedImages = await uploadReviewImages(files);
    const images = [
        ...(Array.isArray(payload.images) ? payload.images : []),
        ...uploadedImages,
    ];

    const review = await createReviewRepository({
        ...payload,
        images,
        user: userId,
        isVerifiedPurchase: !!order,
    });

    await updateProductRating(
        payload.product
    );

    return review;
};

export const getReviewsByProductService =
    async (
        productId,
        query
    ) => {
        return await getReviewsByProductRepository({
            product: productId,
            ...query,
        });
    };

export const getReviewsByUserService =
    async (userId) => {
        return await getReviewsByUserRepository(
            userId
        );
    };

export const getReviewByIdService =
    async (id) => {
        const review =
            await getReviewByIdRepository(id);

        if (!review) {
            throw new AppError(
                "Review not found.",
                404
            );
        }

        return review;
    };

export const updateReviewService =
    async (
        id,
        userId,
        payload,
        files = []
    ) => {
        const review =
            await getReviewByIdRepository(id);

        if (!review) {
            throw new AppError(
                "Review not found.",
                404
            );
        }

        if (
            review.user._id.toString() !==
            userId.toString()
        ) {
            throw new AppError(
                "Unauthorized.",
                403
            );
        }

        const uploadedImages = await uploadReviewImages(files);
        const nextPayload = { ...payload };

        if (uploadedImages.length > 0) {
            nextPayload.images = [
                ...(Array.isArray(payload.images)
                    ? payload.images
                    : review.images || []),
                ...uploadedImages,
            ];
        }

        const updated =
            await updateReviewRepository(
                id,
                nextPayload
            );

        await updateProductRating(
            review.product._id
        );

        return updated;
    };

export const deleteReviewService =
    async (
        id,
        userId,
        isAdmin = false
    ) => {
        const review =
            await getReviewByIdRepository(id);

        if (!review) {
            throw new AppError(
                "Review not found.",
                404
            );
        }

        if (
            !isAdmin &&
            review.user._id.toString() !==
            userId.toString()
        ) {
            throw new AppError(
                "Unauthorized.",
                403
            );
        }

        await deleteReviewRepository(id);

        await updateProductRating(
            review.product._id
        );
    };

export const getRatingSummaryService =
    async (productId) => {
        const stats =
            await getProductReviewStatsRepository(
                productId
            );

        const distribution =
            await getRatingDistributionRepository(
                productId
            );

        return {
            averageRating:
                stats.averageRating || 0,
            reviewCount:
                stats.reviewCount || 0,
            distribution,
        };
    };