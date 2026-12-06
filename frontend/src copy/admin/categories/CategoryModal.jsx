import { useState } from "react";
import { Modal, Button, Form } from "react-bootstrap";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { createCategory, updateCategory } from "../services/category.admin.service";

const buildInitialForm = (category) => ({
    name: category?.name || "",
    description: category?.description || "",
    image: category?.image || "",
    status: category?.status || "ACTIVE",
});

const CategoryModal = ({ show, handleClose, category }) => {
    const queryClient = useQueryClient();
    const [form, setForm] = useState(() => buildInitialForm(category));

    const mutation = useMutation({
        mutationFn: (payload) => {
            if (category) {
                return updateCategory(category._id, payload);
            }
            return createCategory(payload);
        },
        onSuccess: () => {
            toast.success(category ? "Category Updated" : "Category Created");
            queryClient.invalidateQueries({ queryKey: ["categories"] });
            handleClose();
        },
        onError: (error) => {
            toast.error(
                error.response?.data?.message || "Failed to save category."
            );
        },
    });

    const submit = (e) => {
        e.preventDefault();
        mutation.mutate({
            name: form.name.trim(),
            description: form.description.trim(),
            image: form.image.trim(),
            status: form.status,
        });
    };

    return (
        <Modal show={show} onHide={handleClose} centered>
            <Form onSubmit={submit}>
                <Modal.Header closeButton>
                    <Modal.Title>{category ? "Edit" : "Create"} Category</Modal.Title>
                </Modal.Header>
                <Modal.Body>
                    <Form.Group className="mb-3">
                        <Form.Label>Name</Form.Label>
                        <Form.Control
                            required
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                    </Form.Group>
                    <Form.Group className="mb-3">
                        <Form.Label>Description</Form.Label>
                        <Form.Control
                            as="textarea"
                            rows={3}
                            value={form.description}
                            onChange={(e) => setForm({ ...form, description: e.target.value })}
                        />
                    </Form.Group>
                    <Form.Group className="mb-3">
                        <Form.Label>Image URL</Form.Label>
                        <Form.Control
                            value={form.image}
                            onChange={(e) => setForm({ ...form, image: e.target.value })}
                        />
                    </Form.Group>
                    <Form.Group className="mb-3">
                        <Form.Label>Status</Form.Label>
                        <Form.Select
                            value={form.status}
                            onChange={(e) => setForm({ ...form, status: e.target.value })}
                        >
                            <option value="ACTIVE">Active</option>
                            <option value="INACTIVE">Inactive</option>
                        </Form.Select>
                    </Form.Group>
                </Modal.Body>
                <Modal.Footer>
                    <Button variant="secondary" onClick={handleClose} disabled={mutation.isPending}>
                        Cancel
                    </Button>
                    <Button type="submit" disabled={mutation.isPending}>
                        {mutation.isPending ? "Saving..." : "Save"}
                    </Button>
                </Modal.Footer>
            </Form>
        </Modal>
    );
};

export default CategoryModal;
