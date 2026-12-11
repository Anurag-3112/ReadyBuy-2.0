/* eslint-disable react-refresh/only-export-components */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useState,
} from "react";
import { toast } from "react-toastify";
import { AuthContext } from "./AuthContext";
import {
    getCart,
    addToCart as addCartItem,
    updateCartQuantity,
    removeFromCart as deleteCartItem,
} from "../services/cart.service";

export const ShopContext = createContext(null);

const ShopContextProvider = ({ children }) => {
    const { isAuthenticated } = useContext(AuthContext);
    const [cartItems, setCartItems] = useState([]);
    const [loading, setLoading] = useState(false);

    const refreshCart = useCallback(async () => {
        if (!isAuthenticated) {
            setCartItems([]);
            return;
        }

        setLoading(true);

        try {
            const data = await getCart();
            const items = (data?.data?.cart?.items || []).filter(
                (item) => Boolean(item?.product)
            );
            setCartItems(items);
        } catch (error) {
            console.error(
                error.response?.data?.message ||
                error.message
            );
        } finally {
            setLoading(false);
        }
    }, [isAuthenticated]);

    useEffect(() => {
        refreshCart();
    }, [refreshCart]);

    const addToCart = async (
        productId,
        size
    ) => {
        if (!isAuthenticated) {
            toast.info("Please login first.");
            return false;
        }

        try {
            await addCartItem({
                productId,
                size,
                quantity: 1,
            });
            await refreshCart();
            return true;
        } catch (error) {
            toast.error(
                error.response?.data?.message ||
                error.message ||
                "Unable to add item to cart."
            );
            return false;
        }
    };

    const updateQuantity = async (
        productId,
        size,
        quantity
    ) => {
        if (!isAuthenticated) return;

        try {
            await updateCartQuantity(
                productId,
                size,
                quantity
            );
            await refreshCart();
        } catch (error) {
            toast.error(
                error.response?.data?.message ||
                error.message ||
                "Unable to update cart quantity."
            );
        }
    };

    const removeFromCart = async (
        productId,
        size
    ) => {
        if (!isAuthenticated) return;

        try {
            const item = cartItems.find(
                (cartItem) =>
                    cartItem.product?._id === productId &&
                    cartItem.size === size
            );

            if (!item) return;

            if (item.quantity <= 1) {
                await deleteCartItem(
                    productId,
                    size
                );
            } else {
                await updateCartQuantity(
                    productId,
                    size,
                    item.quantity - 1
                );
            }

            await refreshCart();
        } catch (error) {
            toast.error(
                error.response?.data?.message ||
                error.message ||
                "Unable to update cart."
            );
        }
    };

    const removeItemCompletely = async (
        productId,
        size
    ) => {
        if (!isAuthenticated) return;

        try {
            await deleteCartItem(productId, size);
            await refreshCart();
        } catch (error) {
            toast.error(
                error.response?.data?.message ||
                error.message ||
                "Unable to remove item from cart."
            );
        }
    };

    const clearCart = () => {
        setCartItems([]);
    };

    return (
        <ShopContext.Provider
            value={{
                cartItems,
                loading,
                addToCart,
                removeFromCart,
                removeItemCompletely,
                updateQuantity,
                refreshCart,
                clearCart,
            }}
        >
            {children}
        </ShopContext.Provider>
    );
};

export default ShopContextProvider;
