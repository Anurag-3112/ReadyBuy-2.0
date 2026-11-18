import {
    processWebhook,
    verifyWebhookSignature,
} from "./payment.service.js";
import AppError from "../../shared/errors/AppError.js";

export const razorpayWebhook = async (
    req,
    res,
    next
) => {
    try {
        const signature = req.headers["x-razorpay-signature"];
        const eventId = req.headers["x-razorpay-event-id"];

        if (!eventId) {
            return res.status(400).json({
                success: false,
                message: "Missing Razorpay event ID",
            });
        }

        const rawBody = req.rawBody;

        console.log(
            "WEBHOOK SECRET:",
            JSON.stringify(process.env.RAZORPAY_WEBHOOK_SECRET)
        );
        console.log("RAW BODY:", JSON.stringify(rawBody.toString("utf8")));
        console.log("RAW BODY LENGTH:", rawBody.length);
        console.log("RECEIVED SIGNATURE:", signature);

        if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Missing webhook request body",
            });
        }

        if (
            typeof signature !== "string" ||
            !/^[a-f0-9]{64}$/i.test(signature)
        ) {
            throw new AppError("Invalid Razorpay webhook signature", 400);
        }

        verifyWebhookSignature({
            rawBody,
            signature,
        });

        let payload;

        try {
            payload = JSON.parse(rawBody.toString("utf8"));
        } catch {
            return res.status(400).json({
                success: false,
                message: "Invalid webhook JSON payload",
            });
        }

        const result = await processWebhook({
            eventId,
            event: payload.event,
            payload,
        });

        return res
            .status(200)
            .json({
                success: true,
                message: result.duplicate
                    ? "Webhook already processed"
                    : "Webhook processed",
            });
    } catch (error) {
        next(error);
    }
};