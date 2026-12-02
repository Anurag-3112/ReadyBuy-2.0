import multer from "multer";
import AppError from "../errors/AppError.js";

const ALLOWED_IMAGE_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
]);

const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter: (_req, file, cb) => {
        if (ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
            return cb(null, true);
        }
        return cb(new AppError("Only image files (jpeg, png, webp, gif, avif) are allowed", 400));
    },
});

export default upload;