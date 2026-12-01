import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import config from "../../config/env.js";
import AppError from "../../shared/errors/AppError.js";
import {
    createUser,
    findUserByEmail,
    findUserById,
} from "../users/user.repository.js";
import {
    generateAccessToken,
    generateRefreshToken,
} from "../../shared/utils/jwt.js";
import { toUserResponse } from "../users/user.mapper.js";

export const registerUser = async (userData) => {
    const existingUser = await findUserByEmail(userData.email);

    if (existingUser) {
        throw new AppError(
            "Email already exists",
            409
        );
    }

    const hashedPassword = await bcrypt.hash(
        userData.password,
        10
    );

    const user = await createUser({
        name: userData.name,
        email: userData.email,
        password: hashedPassword,
    });

    const payload = {
        userId: user._id,
        role: user.role,
    };

    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    user.refreshToken = refreshToken;
    user.lastLogin = new Date();

    await user.save();

    return {
        user: toUserResponse(user),
        accessToken,
        refreshToken,
    };
};

export const loginUser = async (email, password) => {
    const user = await findUserByEmail(email);

    if (!user) {
        throw new AppError(
            "Invalid credentials",
            401
        );
    }

    if (user.status === "BLOCKED") {
        throw new AppError(
            "Your account has been blocked",
            403
        );
    }

    const isMatch = await bcrypt.compare(
        password,
        user.password
    );

    if (!isMatch) {
        throw new AppError(
            "Invalid credentials",
            401
        );
    }

    const payload = {
        userId: user._id,
        role: user.role,
    };

    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    user.refreshToken = refreshToken;
    user.lastLogin = new Date();

    await user.save();

    return {
        user: toUserResponse(user),
        accessToken,
        refreshToken,
    };
};

export const refreshUserToken = async (refreshToken) => {
    if (!refreshToken) {
        throw new AppError("Refresh token is required", 400);
    }

    let decoded;
    try {
        decoded = jwt.verify(refreshToken, config.jwt.refreshSecret);
    } catch {
        throw new AppError("Invalid or expired refresh token", 401);
    }

    const user = await findUserById(decoded.userId);
    if (!user || user.refreshToken !== refreshToken) {
        throw new AppError("Invalid refresh token", 401);
    }

    if (user.status === "BLOCKED") {
        throw new AppError("Your account has been blocked", 403);
    }

    const payload = {
        userId: user._id,
        role: user.role,
    };

    const newAccessToken = generateAccessToken(payload);
    const newRefreshToken = generateRefreshToken(payload);

    user.refreshToken = newRefreshToken;
    await user.save();

    return {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
    };
};

export const logoutUser = async (userId) => {
    const user = await findUserById(userId);
    if (user) {
        user.refreshToken = null;
        await user.save();
    }
};