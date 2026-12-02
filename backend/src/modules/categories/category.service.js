import AppError from "../../shared/errors/AppError.js";
import * as repository from "./category.repository.js";
import { generateSlug } from "../../shared/utils/slug.js";

export const createCategoryService =
    async (payload) => {
        const nextPayload = {
            ...payload,
            slug: generateSlug(payload.name),
        };

        const existing =
            await repository.categoryExists(
                nextPayload.name
            );

        if (existing) {
            throw new AppError(
                "Category already exists.",
                409
            );
        }

        const existingSlug =
            await repository.categorySlugExists(
                nextPayload.slug
            );

        if (existingSlug) {
            throw new AppError(
                "Slug already exists.",
                409
            );
        }

        return repository.createCategory(
            nextPayload
        );
    };

export const getCategoriesService = (
    query
) =>
    repository.getCategories(query);

export const getAllCategoriesService =
    () =>
        repository.getAllCategories();

export const getCategoryService = async (
    id
) => {
    const category = await repository.getCategoryById(id);
    if (!category) {
        throw new AppError("Category not found.", 404);
    }
    return category;
};

export const getCategoryBySlugService = async (
    slug
) => {
    const category = await repository.getCategoryBySlug(slug);
    if (!category) {
        throw new AppError("Category not found.", 404);
    }
    return category;
};

export const updateCategoryService =
    async (id, payload) => {
        const nextPayload = { ...payload };

        if (nextPayload.name) {
            nextPayload.slug = generateSlug(
                nextPayload.name
            );

            const existingSlug =
                await repository.categorySlugExists(
                    nextPayload.slug,
                    id
                );

            if (existingSlug) {
                throw new AppError(
                    "Slug already exists.",
                    409
                );
            }
        }

        const updated = await repository.updateCategory(
            id,
            nextPayload
        );

        if (!updated) {
            throw new AppError("Category not found.", 404);
        }

        return updated;
    };

export const deleteCategoryService =
    async (id) => {
        const category =
            await repository.getCategoryById(
                id
            );

        if (!category) {
            throw new AppError(
                "Category not found.",
                404
            );
        }

        const productCount =
            await repository.countProductsByCategory(
                category.slug
            );

        if (productCount > 0) {
            throw new AppError(
                "Category contains products.",
                409
            );
        }

        return repository.deleteCategory(
            id
        );
    };