import express from "express";
import {
    register,
    login,
    refreshToken,
    logout,
    profile,
} from "./auth.controller.js";
import validate from "../../shared/middleware/validate.middleware.js";
import {
    registerSchema,
    loginSchema,
} from "./auth.validation.js";
import authenticate from "../../shared/middleware/auth.middleware.js";
import { authLimiter } from "../../shared/middleware/rateLimit.middleware.js";

const router = express.Router();

router.post(
    "/register",
    authLimiter,
    validate(registerSchema),
    register
);

router.post(
    "/login",
    authLimiter,
    validate(loginSchema),
    login
);

router.post(
    "/refresh",
    refreshToken
);

router.post(
    "/logout",
    authenticate,
    logout
);

router.get(
    "/profile",
    authenticate,
    profile
);

export default router;