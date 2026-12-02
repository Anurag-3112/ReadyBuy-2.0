import { z } from "zod";

const sizeEntrySchema = z.object({
    name: z.string().trim().min(1),
    stock: z.coerce.number().int().min(0),
    reservedStock: z.coerce.number().int().min(0).optional(),
});

export const createProductSchema = z.object({
    name: z.string().trim().min(3),
    description: z.string().trim().min(10),
    category: z.enum(["men", "women", "kids"]),
    brand: z.string().trim().optional(),
    price: z
        .object({
            original: z.coerce.number().positive(),
            discounted: z.coerce.number().positive(),
        })
        .refine(
            (price) => price.discounted <= price.original,
            {
                message: "Discounted price cannot exceed original price",
                path: ["discounted"],
            }
        ),
    stock: z.coerce.number().nonnegative().optional().default(0),
    sizes: z.array(sizeEntrySchema).optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    isFeatured: z.coerce.boolean().optional(),
    isNewArrival: z.coerce.boolean().optional(),
    images: z
        .array(
            z.object({
                url: z.string(),
                publicId: z.string().optional(),
            })
        )
        .optional(),
});

export const updateProductSchema = createProductSchema
    .omit({ price: true })
    .extend({
        price: z
            .object({
                original: z.coerce.number().positive(),
                discounted: z.coerce.number().positive(),
            })
            .refine(
                (price) => price.discounted <= price.original,
                {
                    message: "Discounted price cannot exceed original price",
                    path: ["discounted"],
                }
            )
            .optional(),
        existingImages: z.array(z.any()).optional(),
    })
    .partial();

export const normalizeProductMultipartBody = (req, _res, next) => {
    if (!req.body || typeof req.body !== "object") {
        return next();
    }

    const body = { ...req.body };

    if (
        !body.price &&
        (body["price[original]"] !== undefined ||
            body["price[discounted]"] !== undefined)
    ) {
        body.price = {
            original: body["price[original]"],
            discounted: body["price[discounted]"],
        };
        delete body["price[original]"];
        delete body["price[discounted]"];
    }

    if (typeof body.sizes === "string") {
        try {
            body.sizes = JSON.parse(body.sizes);
        } catch {
            // Let Zod report invalid sizes payload.
        }
    }

    if (body.existingImages !== undefined) {
        const rawList = Array.isArray(body.existingImages)
            ? body.existingImages
            : [body.existingImages];
        body.existingImages = rawList
            .map((entry) => {
                if (typeof entry === "string") {
                    try {
                        return JSON.parse(entry);
                    } catch {
                        return entry;
                    }
                }
                return entry;
            })
            .filter(Boolean);
    }

    req.body = body;
    return next();
};