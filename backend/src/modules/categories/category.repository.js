import Category from "./category.model.js";
import Product from "../products/product.model.js";

const escapeRegex = (value) =>
    String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const createCategory = (payload) =>
    Category.create(payload);

export const getCategories = async ({
    page = 1,
    limit = 10,
    search = "",
    status,
} = {}) => {
    const normalizedPage = Math.max(Number(page) || 1, 1);
    const normalizedLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);

    const query = {};

    if (search) {
        query.name = {
            $regex: escapeRegex(search),
            $options: "i",
        };
    }

    if (status) {
        query.status = status;
    }

    const skip = (normalizedPage - 1) * normalizedLimit;

    const [categories, totalDocs] =
        await Promise.all([
            Category.find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(normalizedLimit),
            Category.countDocuments(query),
        ]);

    const slugs = categories.map((category) => category.slug);
    const counts = slugs.length
        ? await Product.aggregate([
            { $match: { category: { $in: slugs } } },
            { $group: { _id: "$category", count: { $sum: 1 } } },
        ])
        : [];

    const countMap = new Map(counts.map((entry) => [entry._id, entry.count]));

    const docs = categories.map((category) => ({
        ...category.toObject(),
        productCount: countMap.get(category.slug) || 0,
    }));

    return {
        docs,
        totalDocs,
        page: normalizedPage,
        totalPages: Math.ceil(
            totalDocs / normalizedLimit
        ),
        hasPrevPage: normalizedPage > 1,
        hasNextPage:
            normalizedPage * normalizedLimit < totalDocs,
    };
};

export const getAllCategories = () =>
    Category.find().sort({
        createdAt: -1,
    });

export const getCategoryById = (id) =>
    Category.findById(id);

export const getCategoryBySlug = (slug) =>
    Category.findOne({ slug });

export const updateCategory = (
    id,
    payload
) =>
    Category.findByIdAndUpdate(
        id,
        payload,
        { new: true }
    );

export const deleteCategory = (id) =>
    Category.findByIdAndDelete(id);

export const categoryExists = (name) =>
    Category.findOne({ name });

export const categorySlugExists = (
    slug,
    excludeId
) =>
    Category.findOne({
        slug,
        _id: {
            $ne: excludeId,
        },
    });

export const countProductsByCategory = (
    slug
) =>
    Product.countDocuments({
        category: slug,
    });