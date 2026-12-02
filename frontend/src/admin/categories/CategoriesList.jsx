import { useState } from "react";
import Button from "react-bootstrap/Button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";

import CategoryTable from "./CategoryTable";
import CategoryModal from "./CategoryModal";
import CategoryFilters from "./CategoryFilters";
import DeleteCategoryModal from "./DeleteCategoryModal";

import LoadingState from "../components/LoadingState";
import EmptyState from "../components/EmptyState";
import PageHeader from "../components/PageHeader";
import PaginationControls from "../components/PaginationControls";

import { getCategories } from "../services/category.admin.service";

const CategoriesList = () => {
    const queryClient = useQueryClient();
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [showModal, setShowModal] = useState(false);
    const [selectedCategory, setSelectedCategory] = useState(null);
    const [deleteCategoryItem, setDeleteCategoryItem] = useState(null);

    const { data, isLoading, isError } = useQuery({
        queryKey: ["categories", page, search, status],
        queryFn: () => getCategories({ page, search, status }),
        placeholderData: (previousData) => previousData,
    });

    if (isLoading) {
        return <LoadingState />;
    }

    if (isError) {
        return (
            <EmptyState
                title="Failed to load categories"
                subtitle="Please try again."
            />
        );
    }

    const categories = Array.isArray(data) ? data : data?.docs || [];

    return (
        <>
            <PageHeader
                title="Categories"
                action={
                    <Button
                        onClick={() => {
                            setSelectedCategory(null);
                            setShowModal(true);
                        }}
                    >
                        Add Category
                    </Button>
                }
            />

            <CategoryFilters
                search={search}
                setSearch={(value) => {
                    setSearch(value);
                    setPage(1);
                }}
                status={status}
                setStatus={(value) => {
                    setStatus(value);
                    setPage(1);
                }}
            />
            {categories.length === 0 ? (
                <EmptyState
                    title="No Categories"
                    subtitle="Create your first category."
                />
            ) : (
                <CategoryTable
                    categories={categories}
                    onEdit={(category) => {
                        setSelectedCategory(category);
                        setShowModal(true);
                    }}
                    onDelete={setDeleteCategoryItem}
                />
            )}

            <PaginationControls
                page={data?.page || page}
                hasPrevPage={data?.hasPrevPage}
                hasNextPage={data?.hasNextPage}
                onPrevious={() => setPage((p) => Math.max(p - 1, 1))}
                onNext={() => setPage((p) => p + 1)}
            />

            <CategoryModal
                key={selectedCategory?._id || "new"}
                show={showModal}
                handleClose={() => {
                    setShowModal(false);
                    setSelectedCategory(null);
                }}
                category={selectedCategory}
            />

            <DeleteCategoryModal
                show={!!deleteCategoryItem}
                handleClose={() => setDeleteCategoryItem(null)}
                category={deleteCategoryItem}
                onDeleted={() => {
                    toast.success("Category deleted successfully.");
                    queryClient.invalidateQueries({ queryKey: ["categories"] });
                }}
            />
        </>
    );
};

export default CategoriesList;
