import { z } from "zod";

export const registerSchema = z.object({
    name: z.string().min(2),
    email: z.string().trim().email(),
    password: z.string().min(6).max(20),
});

export const loginSchema = z.object({
    email: z.email(),
    password: z.string(),
});