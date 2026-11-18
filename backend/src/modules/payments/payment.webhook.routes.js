import express from "express";
import {
    razorpayWebhook,
} from "./payment.webhook.controller.js";

const router = express.Router();

router.post(
    "/razorpay",
    express.raw({
        type: "application/json",
    }),
    (req, res, next) => {
        if (!Buffer.isBuffer(req.body)) {
            return res.status(400).json({
                success: false,
                message: "Invalid webhook request body",
            });
        }

        req.rawBody = req.body;
        next();
    },
    razorpayWebhook
);

export default router;