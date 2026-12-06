import Modal from "react-bootstrap/Modal";
import Button from "react-bootstrap/Button";
import Alert from "react-bootstrap/Alert";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteCategory } from "../services/category.admin.service";
import { toast } from "react-toastify";

const DeleteCategoryModal = ({ show, handleClose, category, onDeleted }) => {
    const queryClient = useQueryClient();
    const mutation = useMutation({
        mutationFn: () => deleteCategory(category._id),
        onSuccess: () => {
            if (onDeleted) {
                onDeleted();
            } else {
                toast.success("Category deleted successfully.");
            }
            queryClient.invalidateQueries({ queryKey: ["categories"] });
            handleClose();
        },
        onError: (error) => {
            toast.error(error.response?.data?.message || "Unable to delete category.");
        },
    });

    if (!category) return null;

    return (
        <Modal show={show} onHide={handleClose} centered>
            <Modal.Header closeButton>
                <Modal.Title>Delete Category</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <Alert variant="warning">
                    Are you sure you want to delete <strong>{category.name}</strong>?
                </Alert>
            </Modal.Body>
            <Modal.Footer>
                <Button variant="secondary" onClick={handleClose} disabled={mutation.isPending}>
                    Cancel
                </Button>
                <Button variant="danger" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
                    {mutation.isPending ? "Deleting..." : "Delete"}
                </Button>
            </Modal.Footer>
        </Modal>
    );
};

export default DeleteCategoryModal;
