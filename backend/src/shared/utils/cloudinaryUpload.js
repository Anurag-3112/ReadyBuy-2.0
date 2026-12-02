import streamifier from "streamifier";
import cloudinary from "../../config/cloudinary.js";

export const uploadBufferToCloudinary = (file, folder = "readybuy") => {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            { folder },
            (error, result) => {
                if (error) {
                    return reject(error);
                }
                resolve(result);
            }
        );

        streamifier.createReadStream(file.buffer).pipe(stream);
    });
};
