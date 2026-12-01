import { getChannel } from "../../config/rabbitmq.js";
import logger from "../../shared/logger/logger.js";

export const startEmailConsumer = async () => {
    const channel = getChannel();
    const exchange = "readybuy.events";
    const queue = "readybuy.email.events";

    await channel.assertExchange(
        exchange,
        "fanout",
        {
            durable: true,
        }
    );

    await channel.assertQueue(
        queue,
        {
            durable: true,
        }
    );

    await channel.bindQueue(
        queue,
        exchange,
        ""
    );

    channel.consume(
        queue,
        async (msg) => {
            if (!msg) return;
            try {
                const event = JSON.parse(
                    msg.content.toString()
                );

                if (event?.eventType === "ORDER_CONFIRMED" && event?.orderId) {
                    logger.info(`Email notification queued for order ${event.orderId}`);
                }

                channel.ack(msg);
            } catch (error) {
                logger.error(`Email consumer failed: ${error.message}`);
                channel.nack(msg, false, false);
            }
        }
    );
};