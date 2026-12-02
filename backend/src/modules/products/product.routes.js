import express from "express";

import {
    createProduct,
    getProducts,
    getProductBySlug,
    updateProduct,
    deleteProduct,
} from "./product.controller.js";

import authenticate from "../../shared/middleware/auth.middleware.js";
import authorize from "../../shared/middleware/authorize.middleware.js";
import validate from "../../shared/middleware/validate.middleware.js";
import upload from "../../shared/middleware/upload.middleware.js";

import {
    createProductSchema,
    updateProductSchema,
    normalizeProductMultipartBody,
} from "./product.validation.js";

const router = express.Router();

router.get("/", getProducts);

router.get(
    "/:slug",
    getProductBySlug
);

router.patch(
    "/:id",
    authenticate,
    authorize("ADMIN"),
    upload.array("images", 5),
    normalizeProductMultipartBody,
    validate(updateProductSchema),
    updateProduct
);

router.post(
    "/",
    authenticate,
    authorize("ADMIN"),
    upload.array("images", 5),
    normalizeProductMultipartBody,
    validate(createProductSchema),
    createProduct
);

router.delete(
    "/:id",
    authenticate,
    authorize("ADMIN"),
    deleteProduct
);

export default router;