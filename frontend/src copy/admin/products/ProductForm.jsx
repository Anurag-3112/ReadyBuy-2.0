import { useEffect, useState } from "react";
import Form from "react-bootstrap/Form";
import Button from "react-bootstrap/Button";
import Row from "react-bootstrap/Row";
import Col from "react-bootstrap/Col";
import Card from "react-bootstrap/Card";
import Image from "react-bootstrap/Image";

const STANDARD_SIZES = ["S", "M", "L", "XL", "XXL"];

const buildInitialForm = (initialData) => ({
    name: initialData?.name || "",
    description: initialData?.description || "",
    brand: initialData?.brand || "",
    category: initialData?.category || "men",
    originalPrice: initialData?.price?.original ?? "",
    discountedPrice: initialData?.price?.discounted ?? "",
    stock: initialData?.stock ?? "",
    status: initialData?.status || "ACTIVE",
    isFeatured: initialData?.isFeatured || false,
    isNewArrival: initialData?.isNewArrival || false,
});

const buildInitialSizes = (initialData) => {
    const existingMap = new Map(
        (initialData?.sizes || []).map((entry) => [entry.name, entry.stock])
    );

    return STANDARD_SIZES.map((name) => ({
        name,
        stock: existingMap.has(name) ? existingMap.get(name) : 0,
    }));
};

const ProductForm = ({ initialData, onSubmit, loading = false }) => {
    const [form, setForm] = useState(() => buildInitialForm(initialData));
    const [sizes, setSizes] = useState(() => buildInitialSizes(initialData));
    const [images, setImages] = useState([]);
    const [previewImages, setPreviewImages] = useState([]);
    const [existingImages, setExistingImages] = useState(
        () => initialData?.images || []
    );
    const [errors, setErrors] = useState({});

    useEffect(() => {
        return () => {
            previewImages.forEach((img) => {
                if (img.startsWith("blob:")) {
                    URL.revokeObjectURL(img);
                }
            });
        };
    }, [previewImages]);

    const handleChange = (e) => {
        const { name, value, checked, type } = e.target;
        setForm((prev) => ({
            ...prev,
            [name]: type === "checkbox" ? checked : value,
        }));
    };

    const handleSizeStockChange = (sizeName, value) => {
        const parsed = Math.max(0, Number(value) || 0);
        setSizes((prev) =>
            prev.map((entry) =>
                entry.name === sizeName ? { ...entry, stock: parsed } : entry
            )
        );
    };

    const totalSizeStock = sizes.reduce((sum, entry) => sum + (Number(entry.stock) || 0), 0);

    const validate = () => {
        const validationErrors = {};
        if (!form.name.trim() || form.name.trim().length < 3) {
            validationErrors.name = "Product name must be at least 3 characters.";
        }
        if (!form.brand.trim()) {
            validationErrors.brand = "Brand is required.";
        }
        if (!form.description.trim() || form.description.trim().length < 10) {
            validationErrors.description = "Description must be at least 10 characters.";
        }
        if (!form.category) {
            validationErrors.category = "Please select a category.";
        }
        if (!form.originalPrice || Number(form.originalPrice) <= 0) {
            validationErrors.originalPrice = "Original price must be greater than 0.";
        }
        if (!form.discountedPrice || Number(form.discountedPrice) <= 0) {
            validationErrors.discountedPrice = "Discounted price must be greater than 0.";
        }
        if (Number(form.discountedPrice) > Number(form.originalPrice)) {
            validationErrors.discountedPrice = "Discounted price cannot exceed original price.";
        }
        if (images.length === 0 && existingImages.length === 0) {
            validationErrors.images = "Please upload at least one product image.";
        }
        setErrors(validationErrors);
        return Object.keys(validationErrors).length === 0;
    };

    const handleImageChange = (e) => {
        const files = Array.from(e.target.files);
        previewImages.forEach((img) => {
            if (img.startsWith("blob:")) {
                URL.revokeObjectURL(img);
            }
        });
        setImages(files);
        setPreviewImages(files.map((file) => URL.createObjectURL(file)));
    };

    const removeImage = (index) => {
        const updatedImages = [...images];
        const updatedPreview = [...previewImages];
        if (updatedPreview[index]?.startsWith("blob:")) {
            URL.revokeObjectURL(updatedPreview[index]);
        }
        updatedImages.splice(index, 1);
        updatedPreview.splice(index, 1);
        setImages(updatedImages);
        setPreviewImages(updatedPreview);
    };

    const removeExistingImage = (index) => {
        setExistingImages((prev) => prev.filter((_, i) => i !== index));
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!validate()) return;
        const formData = new FormData();
        formData.append("name", form.name.trim());
        formData.append("description", form.description.trim());
        formData.append("brand", form.brand.trim());
        formData.append("category", form.category);
        formData.append("stock", totalSizeStock);
        formData.append("sizes", JSON.stringify(sizes));
        formData.append("status", form.status);
        formData.append("isFeatured", form.isFeatured);
        formData.append("isNewArrival", form.isNewArrival);
        formData.append("price[original]", Number(form.originalPrice));
        formData.append("price[discounted]", Number(form.discountedPrice));
        existingImages.forEach((image) => {
            formData.append("existingImages", JSON.stringify(image));
        });
        images.forEach((image) => {
            formData.append("images", image);
        });
        onSubmit(formData);
    };

    return (
        <Card className="shadow-sm border-0">
            <Card.Body>
                <Form onSubmit={handleSubmit}>
                    <Row>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Product Name</Form.Label>
                                <Form.Control type="text" name="name" value={form.name} onChange={handleChange} />
                                {errors.name && <small className="text-danger">{errors.name}</small>}
                            </Form.Group>
                        </Col>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Brand</Form.Label>
                                <Form.Control type="text" name="brand" value={form.brand} onChange={handleChange} />
                                {errors.brand && <small className="text-danger">{errors.brand}</small>}
                            </Form.Group>
                        </Col>
                    </Row>
                    <Form.Group className="mb-3">
                        <Form.Label>Description</Form.Label>
                        <Form.Control as="textarea" rows={4} name="description" value={form.description} onChange={handleChange} />
                        {errors.description && <small className="text-danger">{errors.description}</small>}
                    </Form.Group>
                    <Row>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Category</Form.Label>
                                <Form.Select name="category" value={form.category} onChange={handleChange}>
                                    <option value="">Select Category</option>
                                    <option value="men">Men</option>
                                    <option value="women">Women</option>
                                    <option value="kids">Kids</option>
                                </Form.Select>
                                {errors.category && <small className="text-danger">{errors.category}</small>}
                            </Form.Group>
                        </Col>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Total Stock (from sizes)</Form.Label>
                                <Form.Control type="number" readOnly value={totalSizeStock} />
                            </Form.Group>
                        </Col>
                    </Row>
                    <Form.Group className="mb-3">
                        <Form.Label>Stock by Size</Form.Label>
                        <Row className="g-2">
                            {sizes.map((entry) => (
                                <Col key={entry.name} xs={6} sm={4} md={2}>
                                    <Form.Label className="small text-muted">{entry.name}</Form.Label>
                                    <Form.Control
                                        type="number"
                                        min={0}
                                        value={entry.stock}
                                        onChange={(e) => handleSizeStockChange(entry.name, e.target.value)}
                                    />
                                </Col>
                            ))}
                        </Row>
                    </Form.Group>
                    <Row className="mb-4">
                        <Col md={6}>
                            <Form.Check type="checkbox" label="Featured Product" name="isFeatured" checked={form.isFeatured} onChange={handleChange} />
                        </Col>
                        <Col md={6}>
                            <Form.Check type="checkbox" label="New Arrival" name="isNewArrival" checked={form.isNewArrival} onChange={handleChange} />
                        </Col>
                    </Row>
                    {existingImages.length > 0 && (
                        <>
                            <h5 className="mb-3">Existing Images</h5>
                            <Row className="mb-4">
                                {existingImages.map((image, index) => (
                                    <Col md={3} key={index} className="mb-3">
                                        <Card>
                                            <Image src={image.url || image} fluid style={{ height: 180, objectFit: "cover" }} />
                                            <Card.Body className="text-center">
                                                <Button size="sm" variant="outline-danger" onClick={() => removeExistingImage(index)}>
                                                    Remove
                                                </Button>
                                            </Card.Body>
                                        </Card>
                                    </Col>
                                ))}
                            </Row>
                        </>
                    )}
                    <Form.Group className="mb-4">
                        <Form.Label>Product Images</Form.Label>
                        <Form.Control type="file" multiple accept="image/*" onChange={handleImageChange} />
                        {errors.images && <small className="text-danger">{errors.images}</small>}
                    </Form.Group>
                    {previewImages.length > 0 && (
                        <>
                            <h5 className="mb-3">New Images</h5>
                            <Row className="mb-4">
                                {previewImages.map((image, index) => (
                                    <Col md={3} key={index} className="mb-3">
                                        <Card>
                                            <Image src={image} fluid style={{ height: 180, objectFit: "cover" }} />
                                            <Card.Body className="text-center">
                                                <Button size="sm" variant="danger" onClick={() => removeImage(index)}>
                                                    Remove
                                                </Button>
                                            </Card.Body>
                                        </Card>
                                    </Col>
                                ))}
                            </Row>
                        </>
                    )}
                    <Row>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Original Price</Form.Label>
                                <Form.Control type="number" min={0} name="originalPrice" value={form.originalPrice} onChange={handleChange} />
                                {errors.originalPrice && <small className="text-danger">{errors.originalPrice}</small>}
                            </Form.Group>
                        </Col>
                        <Col md={6}>
                            <Form.Group className="mb-3">
                                <Form.Label>Discounted Price</Form.Label>
                                <Form.Control type="number" min={0} max={form.originalPrice || undefined} name="discountedPrice" value={form.discountedPrice} onChange={handleChange} />
                                {Number(form.discountedPrice) > Number(form.originalPrice) && form.originalPrice !== "" && (
                                    <small className="text-danger">
                                        Discounted price must be less than or equal to the original price.
                                    </small>
                                )}
                                {errors.discountedPrice && (
                                    <small className="text-danger d-block">{errors.discountedPrice}</small>
                                )}
                            </Form.Group>
                        </Col>
                    </Row>
                    <Form.Group className="mb-4">
                        <Form.Label>Product Status</Form.Label>
                        <Form.Select name="status" value={form.status} onChange={handleChange}>
                            <option value="ACTIVE">Active</option>
                            <option value="INACTIVE">Inactive</option>
                        </Form.Select>
                    </Form.Group>
                    <div className="d-grid">
                        <Button type="submit" disabled={loading} size="lg">
                            {loading ? "Saving..." : initialData ? "Update Product" : "Create Product"}
                        </Button>
                    </div>
                </Form>
            </Card.Body>
        </Card>
    );
};
export default ProductForm;
