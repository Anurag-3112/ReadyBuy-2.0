import { useState } from "react";
import Button from "react-bootstrap/Button";
import Stack from "react-bootstrap/Stack";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import ProductModal from "./ProductModal";
import LoadingState from "../components/LoadingState";
import PageHeader from "../components/PageHeader";
import SearchInput from "../components/SearchInput";
import DataTable from "../components/DataTable";
import StatusBadge from "../components/StatusBadge";
import ConfirmDeleteModal from "../components/ConfirmDeleteModal";
import EmptyState from "../components/EmptyState";
import PaginationControls from "../components/PaginationControls";
import { getProducts, deleteProduct } from "../services/product.admin.service";

const ProductList = () => {
    const queryClient = useQueryClient();
    const [showModal, setShowModal] = useState(false);
    const [selectedProduct, setSelectedProduct] = useState(null);
    const [deleteProductData, setDeleteProductData] = useState(null);
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);

    const handleSearchChange = (value) => {
        setSearch(value);
        setPage(1);
    };

    const { data, isLoading, isError } = useQuery({
        queryKey: ["products", page, search],
        queryFn: () => getProducts({ page, search }),
        placeholderData: (previousData) => previousData,
    });

    const deleteMutation = useMutation({
        mutationFn: (id) => deleteProduct(id),
        onSuccess: () => {
            toast.success("Product deleted successfully.");
            queryClient.invalidateQueries({
                queryKey: ["products"],
            });
            setDeleteProductData(null);
        },
        onError: (error) => {
            toast.error(
                error.response?.data?.message || "Unable to delete product."
            );
        },
    });

    if (isLoading) {
        return <LoadingState />;
    }

    if (isError) {
        return <EmptyState title="Failed to load products" subtitle="Please try again." />;
    }

    const columns = ["Name", "Category", "Price", "Stock", "Status", "Actions"];

    return (
        <>
            <PageHeader
                title="Products"
                action={
                    <Button
                        onClick={() => {
                            setSelectedProduct(null);
                            setShowModal(true);
                        }}
                    >
                        Add Product
                    </Button>
                }
            />
            <SearchInput
                value={search}
                onChange={handleSearchChange}
                placeholder="Search products..."
            />
            <div className="mt-3">
                {data.docs.length === 0 ? (
                    <EmptyState
                        title="No Products"
                        subtitle="Create your first product."
                    />
                ) : (
                    <>
                        <DataTable
                            columns={columns}
                            data={data.docs}
                            emptyTitle="No Products"
                            emptySubtitle="Create your first product."
                            renderRow={(product) => {
                                const displayStock =
                                    Array.isArray(product.sizes) && product.sizes.length > 0
                                        ? product.sizes.reduce(
                                            (sum, entry) => sum + (Number(entry.stock) || 0),
                                            0
                                        )
                                        : (product.stock ?? 0);

                                return (
                                    <tr key={product._id}>
                                        <td>{product.name}</td>
                                        <td>{product.category}</td>
                                        <td>₹{product.price.discounted}</td>
                                        <td>{displayStock}</td>
                                        <td>
                                            <StatusBadge status={product.status} />
                                        </td>
                                        <td>
                                            <Stack direction="horizontal" gap={2}>
                                                <Button
                                                    size="sm"
                                                    onClick={() => {
                                                        setSelectedProduct(product);
                                                        setShowModal(true);
                                                    }}
                                                >
                                                    Edit
                                                </Button>
                                                <Button
                                                    variant="danger"
                                                    size="sm"
                                                    onClick={() => setDeleteProductData(product)}
                                                >
                                                    Delete
                                                </Button>
                                            </Stack>
                                        </td>
                                    </tr>
                                );
                            }}
                        />
                        <PaginationControls
                            page={data.page}
                            hasPrevPage={data.hasPrevPage}
                            hasNextPage={data.hasNextPage}
                            onPrevious={() => setPage((prev) => prev - 1)}
                            onNext={() => setPage((prev) => prev + 1)}
                        />
                    </>
                )}
            </div>
            <ProductModal
                show={showModal}
                handleClose={() => {
                    setShowModal(false);
                    setSelectedProduct(null);
                }}
                product={selectedProduct}
            />
            <ConfirmDeleteModal
                show={!!deleteProductData}
                handleClose={() => setDeleteProductData(null)}
                title="Delete Product"
                message={`Are you sure you want to delete "${deleteProductData?.name}"?`}
                loading={deleteMutation.isPending}
                onConfirm={() => deleteMutation.mutate(deleteProductData._id)}
            />
        </>
    );
};

export default ProductList;