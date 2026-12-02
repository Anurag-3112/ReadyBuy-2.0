import { z } from "zod";

export const addWishlistSchema = z.object({
    product: z
        .string({
            required_error: "Product is required.",
        })
        .trim()
        .min(1),
});