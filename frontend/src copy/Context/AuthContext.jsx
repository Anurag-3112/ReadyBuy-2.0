/* eslint-disable react-refresh/only-export-components */
import React, {
    createContext,
    useState,
} from "react";

export const AuthContext = createContext();

const readSavedUser = () => {
    const savedUser = localStorage.getItem("user");
    if (!savedUser) return null;

    try {
        return JSON.parse(savedUser);
    } catch {
        localStorage.removeItem("user");
        localStorage.removeItem("accessToken");
        localStorage.removeItem("refreshToken");
        return null;
    }
};

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(readSavedUser);
    const loading = false;

    const login = (
        userData,
        accessToken,
        refreshToken
    ) => {
        localStorage.setItem("accessToken", accessToken);
        localStorage.setItem("refreshToken", refreshToken);
        localStorage.setItem("user", JSON.stringify(userData));
        setUser(userData);
    };

    const logout = () => {
        localStorage.removeItem("accessToken");
        localStorage.removeItem("refreshToken");
        localStorage.removeItem("user");
        setUser(null);
    };

    return (
        <AuthContext.Provider
            value={{
                user,
                loading,
                login,
                logout,
                isAuthenticated: !!user,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};

export default AuthProvider;
