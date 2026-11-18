import app from "./app.js";
import config from "./config/env.js";
import { connectDatabase } from "./config/database.js";
import { connectRabbitMQ } from "./config/rabbitmq.js";
import logger from "./shared/logger/logger.js";

import { startInventoryConsumer } from "./modules/inventory/inventory.consumer.js";
import { startEmailConsumer } from "./events/consumers/email.consumer.js";
import { startOutboxWorker } from "./modules/outbox/outbox.worker.js";
import { startReservationExpirationWorker } from "./modules/reservations/reservation.expiration.worker.js";
import { startRefundWorker } from "./modules/refunds/refund.worker.js";

const startServer = async () => {
    try {
        await connectDatabase();
        await connectRabbitMQ();

        await startInventoryConsumer();
        await startEmailConsumer();

        const stopOutboxWorker = startOutboxWorker();
        const stopReservationExpirationWorker = startReservationExpirationWorker(config.reservationExpiration);
        const stopRefundWorker = startRefundWorker();

        const server = app.listen(config.port, () => {
            logger.info(`Server running on port ${config.port}`);
        });

        server.on("error", (error) => {
            logger.error(error);
            process.exit(1);
        });

        const shutdown = async (signal) => {
            logger.info(`Received ${signal}; shutting down`);

            await Promise.all([
                stopOutboxWorker(),
                stopReservationExpirationWorker(),
                stopRefundWorker(),
            ]);

            server.close(() => {
                process.exit(0);
            });
        };

        process.once("SIGINT", () => shutdown("SIGINT"));
        process.once("SIGTERM", () => shutdown("SIGTERM"));

    } catch (error) {
        logger.error(error);
        process.exit(1);
    }
};

startServer();