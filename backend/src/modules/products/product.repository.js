import Product from "./product.model.js";

export const createProduct = (data) =>
    Product.create(data);

export const findProductById = (id) =>
    Product.findById(id);

export const findProductBySlug =
    (slug) =>
        Product.findOne({
            slug,
            status: "ACTIVE",
        });


export const updateProduct = (
    id,
    payload
) =>
    Product.findByIdAndUpdate(
        id,
        payload,
        {
            new: true,
            runValidators: true,
        }
    );

export const deleteProduct = (id) =>
    Product.findByIdAndDelete(id);

export const getProducts = async ({
    page = 1,
    limit = 10,
    search,
    category,
    sort,
}) => {
    const query = {
        status: "ACTIVE",
    };

    if (category) {
        query.category = category;
    }

    if (search) {
        query.$text = {
            $search: search,
        };
    }

    let sortOption = {
        "rating.average": -1
    };

    switch (sort) {
        case "price_asc":
            sortOption = {
                "price.discounted": 1,
            };
            break;

        case "price_desc":
            sortOption = {
                "price.discounted": -1,
            };
            break;

        case "rating":
            sortOption = {
                "rating.average": -1,
            };
            break;

        default:
            sortOption = {
                createdAt: -1,
            };
    }

    return Product.paginate(query, {
        page,
        limit,
        sort: sortOption,
    });
};

export const decrementStock =
    (productId, quantity) =>
        Product.findOneAndUpdate(
            {
                _id: productId,
                stock: {
                    $gte: quantity,
                },
            },
            {
                $inc: {
                    stock: -quantity,
                },
            },
            {
                new: true,
            }
        );

const syncProductTotalStockFromSizes = async (product, session = null) => {
    if (!product) {
        return null;
    }

    const totalStock = (product.sizes || []).reduce(
        (sum, entry) => sum + (Number(entry.stock) || 0),
        0
    );

    return Product.findByIdAndUpdate(
        product._id,
        {
            $set: {
                stock: totalStock,
            },
        },
        {
            returnDocument: "after",
            ...(session ? { session } : {}),
        }
    );
};

export const reserveSizeStock = async (
    productId,
    size,
    quantity,
    session = null
) => {
    const updated = await Product.findOneAndUpdate(
        {
            _id: productId,
            status: "ACTIVE",
            sizes: {
                $elemMatch: {
                    name: size,
                    stock: { $gte: quantity },
                },
            },
        },
        {
            $inc: {
                "sizes.$.stock": -quantity,
                "sizes.$.reservedStock": quantity,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
            ...(session ? { session } : {}),
        }
    );

    return syncProductTotalStockFromSizes(updated, session);
};

export const commitReservedSizeStock = (
    productId,
    size,
    quantity,
    session = null
) =>
    Product.findOneAndUpdate(
        {
            _id: productId,
            sizes: {
                $elemMatch: {
                    name: size,
                    reservedStock: { $gte: quantity },
                },
            },
        },
        {
            $inc: {
                "sizes.$.reservedStock": -quantity,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
            ...(session ? { session } : {}),
        }
    );

export const releaseReservedSizeStock = async (
    productId,
    size,
    quantity,
    session = null
) => {
    const updated = await Product.findOneAndUpdate(
        {
            _id: productId,
            sizes: {
                $elemMatch: {
                    name: size,
                    reservedStock: { $gte: quantity },
                },
            },
        },
        {
            $inc: {
                "sizes.$.stock": quantity,
                "sizes.$.reservedStock": -quantity,
            },
        },
        {
            returnDocument: "after",
            runValidators: true,
            ...(session ? { session } : {}),
        }
    );

    return syncProductTotalStockFromSizes(updated, session);
};