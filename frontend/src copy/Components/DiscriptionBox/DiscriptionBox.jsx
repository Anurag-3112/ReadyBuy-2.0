import React, { useState } from "react";
import "./DiscriptionBox.css";

const DiscriptionBox = ({ s_product }) => {
    const [activeTab, setActiveTab] = useState("description");
    const reviewCount = s_product?.reviewCount || s_product?.rating?.count || 0;

    return (
        <section className="discriptionBox">
            <div className="descriptionbox-navigator">
                <button
                    className={
                        activeTab === "description"
                            ? "descriptionbox-nav-box"
                            : "descriptionbox-nav-box-fade"
                    }
                    type="button"
                    onClick={() => setActiveTab("description")}
                >
                    Description
                </button>
                <button
                    className={
                        activeTab === "reviews"
                            ? "descriptionbox-nav-box"
                            : "descriptionbox-nav-box-fade"
                    }
                    type="button"
                    onClick={() => setActiveTab("reviews")}
                >
                    Reviews ({reviewCount})
                </button>
            </div>
            <div className="descriptionbox-description">
                {activeTab === "description" ? (
                    <p>
                        {s_product?.description ||
                            "No description available."}
                    </p>
                ) : (
                    <p>
                        Rated {s_product?.rating?.average || 0} out of 5 across{" "}
                        {reviewCount} customer review{reviewCount === 1 ? "" : "s"}.
                        Scroll down to read or submit a review.
                    </p>
                )}
            </div>
        </section>
    );
};

export default DiscriptionBox;
