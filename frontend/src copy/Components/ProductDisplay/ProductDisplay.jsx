import React, { useState, useContext } from "react";
import "./ProductDisplay.css";
import star_icon from "../assets/star_icon.png";
import stardull_icon from "../assets/stardull_icon.png";
import { ShopContext } from "../../Context/ShopContext";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import WishlistButton from "../Wishlist/WishlistButton";

const getInitialImage = (product) =>
    product?.images?.[0]?.url || "/placeholder.png";

const getInitialSize = (product) => {
    if (product?.sizes?.length > 0) {
        const firstAvailable =
            product.sizes.find((size) => size.stock > 0) ||
            product.sizes[0];
        return firstAvailable.name;
    }
    return null;
};

const ProductDisplay = ({ s_product }) => {
    const navigate = useNavigate();
    const [adding, setAdding] = useState(false);
    const {
        cartItems = [],
        addToCart,
        removeFromCart,
    } = useContext(ShopContext);
    const [selectedImage, setSelectedImage] = useState(null);
    const [selectedSizeState, setSelectedSizeState] = useState(null);

    if (!s_product) {
        return <div>Loading...</div>;
    }

    const mainImage = selectedImage || getInitialImage(s_product);
    const sizes = s_product.sizes || [];
    const selectedSize =
        selectedSizeState &&
        sizes.some((size) => size.name === selectedSizeState)
            ? selectedSizeState
            : getInitialSize(s_product);

    const productId = s_product._id;
    const cartItem = cartItems.find(
        (item) =>
            item.product?._id === productId &&
            item.size === selectedSize
    );
    const quantity = cartItem?.quantity || 0;
    const selectedSizeObj = sizes.find(
        (s) => s.name === selectedSize
    );
    const isOutOfStock =
        sizes.length === 0 || !selectedSizeObj || selectedSizeObj.stock <= 0;
    const averageRating = Math.round(s_product.rating?.average || 0);

    const handleAdd = async () => {
        const token = localStorage.getItem("accessToken");
        if (!token) {
            navigate("/login");
            return;
        }
        if (!selectedSize) {
            toast.error("Please select an available size.");
            return;
        }
        if (isOutOfStock) {
            toast.error("Selected size is out of stock.");
            return;
        }
        try {
            setAdding(true);
            await addToCart(productId, selectedSize);
        } catch (error) {
            console.error(error);
        } finally {
            setAdding(false);
        }
    };

    return (
        <div className="product-display">
            <div className="product-display-left">
                <div className="product-display-img-list">
                    {(s_product.images || []).map(
                        (image, index) => (
                            <img
                                key={image.publicId || index}
                                src={image.url}
                                alt={s_product.name}
                                onClick={() =>
                                    setSelectedImage(image.url)
                                }
                                className={
                                    mainImage === image.url
                                        ? "active-thumb"
                                        : ""
                                }
                            />
                        )
                    )}
                </div>
                <div className="product-display-img">
                    <img
                        src={mainImage}
                        alt={s_product.name}
                    />
                </div>
            </div>
            <div className="product-display-right">
                <h1>{s_product.name}</h1>
                <div className="product-display-right-star">
                    {[1, 2, 3, 4, 5].map((star) => (
                        <img
                            key={star}
                            src={star <= averageRating ? star_icon : stardull_icon}
                            alt=""
                        />
                    ))}
                    <p>
                        ({s_product.reviewCount || s_product.rating?.count || 0})
                    </p>
                </div>
                <div className="product-display-right-prices">
                    <div className="old-price">
                        ₹{s_product.price?.original || 0}
                    </div>
                    <div className="new-price">
                        ₹{s_product.price?.discounted || 0}
                    </div>
                </div>
                <div className="product-display-right-description">
                    {s_product.description}
                </div>
                <div className="product-display-right-size">
                    <h3>Select Size</h3>
                    {sizes.length === 0 ? (
                        <p className="text-danger mb-3">
                            Currently out of stock
                        </p>
                    ) : (
                        <>
                            <div className="product-display-right-size-options">
                                {sizes.map((size) => (
                                    <div
                                        key={size.name}
                                        className={`${selectedSize === size.name
                                            ? "selected-size"
                                            : ""
                                            } ${size.stock === 0
                                                ? "disabled-size"
                                                : ""
                                            }`}
                                        onClick={() => {
                                            if (size.stock === 0) return;
                                            setSelectedSizeState(size.name);
                                        }}
                                    >
                                        {size.name}
                                    </div>
                                ))}
                            </div>
                            <p className="selected-size-text">
                                Selected Size:
                                <strong>
                                    {" "}
                                    {selectedSize}
                                </strong>
                            </p>
                            {selectedSizeObj?.stock !== undefined && (
                                <small className="text-muted">
                                    Stock: {selectedSizeObj.stock}
                                </small>
                            )}
                        </>
                    )}
                </div>
                <div className="d-flex align-items-center gap-2 mt-3">
                    {quantity === 0 ? (
                        <button
                            onClick={handleAdd}
                            disabled={adding || isOutOfStock}
                        >
                            {isOutOfStock
                                ? "Out of Stock"
                                : adding
                                    ? "Adding..."
                                    : "Add To Cart"}
                        </button>
                    ) : (
                        <div className="product-quantity-controls">
                            <button
                                className="qty-btn minus"
                                onClick={() =>
                                    removeFromCart(
                                        productId,
                                        selectedSize
                                    )
                                }
                            >
                                −
                            </button>
                            <span className="qty-display">
                                {quantity}
                            </span>
                            <button
                                className="qty-btn plus"
                                onClick={handleAdd}
                                disabled={adding || isOutOfStock}
                            >
                                +
                            </button>
                        </div>
                    )}
                    <WishlistButton
                        productId={productId}
                    />
                </div>
            </div>
        </div>
    );
};

export default ProductDisplay;
