import { z } from "zod";

export const createCategorySchema = z.object({
    name: z
        .string()
        .trim()
        .min(2, "Category name must be at least 2 characters.")
        .max(100, "Category name cannot exceed 100 characters."),
    description: z
        .string()
        .trim()
        .max(500, "Description cannot exceed 500 characters.")
        .optional()
        .default(""),
    image: z
        .string()
        .trim()
        .optional()
        .default(""),
    status: z
        .enum(["ACTIVE", "INACTIVE"])
        .optional()
        .default("ACTIVE"),
    isFeatured: z.coerce.boolean().optional(),
    displayOrder: z.coerce.number().int().optional(),
    seoTitle: z.string().trim().optional(),
    seoDescription: z.string().trim().optional(),
});

export const updateCategorySchema = createCategorySchema.partial();