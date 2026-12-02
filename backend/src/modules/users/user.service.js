import mongoose from "mongoose";
import {
    findUsers,
    findUserById,
    updateUserRole,
    updateUserStatus,
    deleteUser,
} from "./user.repository.js";
import { toUserResponse } from "./user.mapper.js";
import AppError from "../../shared/errors/AppError.js";

const assertValidUserId = (id) => {
    if (!id) {
        throw new AppError("User id is required", 400);
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError("Invalid user id", 400);
    }
};

export const getUsersService = async (query) => {
    const result = await findUsers(query);
    return {
        ...result,
        docs: result.docs.map(toUserResponse),
    };
};

export const getUserService = async (id) => {
    assertValidUserId(id);
    const user = await findUserById(id);
    if (!user) {
        throw new AppError("User not found", 404);
    }
    return toUserResponse(user);
};

export const updateRoleService = async (id, role) => {
    assertValidUserId(id);
    if (!role) {
        throw new AppError("Role is required", 400);
    }
    const allowedRoles = ["USER", "ADMIN"];
    if (!allowedRoles.includes(role)) {
        throw new AppError("Invalid role", 400);
    }
    const user = await updateUserRole(id, role);
    if (!user) {
        throw new AppError("User not found", 404);
    }
    return toUserResponse(user);
};

export const updateStatusService = async (id, status) => {
    assertValidUserId(id);
    if (!status) {
        throw new AppError("Status is required", 400);
    }
    const allowedStatus = ["ACTIVE", "BLOCKED"];
    if (!allowedStatus.includes(status)) {
        throw new AppError("Invalid status", 400);
    }
    const user = await updateUserStatus(id, status);
    if (!user) {
        throw new AppError("User not found", 404);
    }
    return toUserResponse(user);
};

export const deleteUserService = async (id) => {
    assertValidUserId(id);
    const user = await deleteUser(id);
    if (!user) {
        throw new AppError("User not found", 404);
    }
    return toUserResponse(user);
};