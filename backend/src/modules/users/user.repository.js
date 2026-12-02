import User from "./user.model.js";

const escapeRegex = (value) =>
    String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const createUser = async (userData) => {
    return User.create(userData);
};

export const findUserByEmail = async (email) => {
    return User.findOne({ email: String(email).trim().toLowerCase() }).select(
        "+password"
    );
};

export const findUserById = async (id) => {
    return User.findById(id);
};

export const findUsers = async ({
    page = 1,
    limit = 10,
    search = "",
    role,
    status,
} = {}) => {
    const normalizedPage = Math.max(Number(page) || 1, 1);
    const normalizedLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);
    const query = {};

    if (search) {
        const safeSearch = escapeRegex(search);
        query.$or = [
            {
                name: {
                    $regex: safeSearch,
                    $options: "i",
                },
            },
            {
                email: {
                    $regex: safeSearch,
                    $options: "i",
                },
            },
        ];
    }

    if (role) {
        query.role = role;
    }

    if (status) {
        query.status = status;
    }

    const skip = (normalizedPage - 1) * normalizedLimit;

    const [docs, totalDocs] =
        await Promise.all([
            User.find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(normalizedLimit),
            User.countDocuments(query),
        ]);

    return {
        docs,
        totalDocs,
        page: normalizedPage,
        totalPages: Math.ceil(
            totalDocs / normalizedLimit
        ),
        hasNextPage:
            normalizedPage * normalizedLimit < totalDocs,
        hasPrevPage: normalizedPage > 1,
    };
};

export const getUsers = findUsers;

export const updateUserRole = (
    id,
    role
) => {
    return User.findByIdAndUpdate(
        id,
        { role },
        { new: true }
    );
};

export const updateUserStatus = (
    id,
    status
) => {
    return User.findByIdAndUpdate(
        id,
        { status },
        { new: true }
    );
};

export const deleteUser = (id) => {
    return User.findByIdAndDelete(id);
};