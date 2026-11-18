import { ZodError } from "zod";
import logger from "../logger/logger.js";

const errorHandler = (err, req, res, next) => {
    let statusCode = err.statusCode || 500;

    if (err instanceof ZodError) {
        statusCode = 400;
    }

    logger.error(err.stack || err.message);

    return res.status(statusCode).json({
        success: false,
        message: err.message || "Internal Server Error",
    });
};

export default errorHandler;