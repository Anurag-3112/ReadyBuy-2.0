import Card from "react-bootstrap/Card";
import Col from "react-bootstrap/Col";
import ProgressBar from "react-bootstrap/ProgressBar";
import Row from "react-bootstrap/Row";
import RatingStars from "./RatingStars";

const RatingSummary = ({ summary }) => {
    const averageRating = Number(summary?.averageRating || 0);
    const reviewCount = Number(summary?.reviewCount || 0);
    const distribution = summary?.distribution || [];

    const countByStar = new Map(
        distribution.map((entry) => [entry._id, entry.count])
    );

    return (
        <Card className="shadow-sm border-0">
            <Card.Body>
                <Row className="align-items-center g-4">
                    <Col md={4} className="text-center border-end">
                        <h2 className="display-5 fw-bold mb-1">
                            {averageRating.toFixed(1)}
                        </h2>
                        <div className="d-flex justify-content-center mb-2">
                            <RatingStars rating={Math.round(averageRating)} size={22} />
                        </div>
                        <small className="text-muted">
                            Based on {reviewCount} review{reviewCount === 1 ? "" : "s"}
                        </small>
                    </Col>
                    <Col md={8}>
                        {[5, 4, 3, 2, 1].map((star) => {
                            const count = countByStar.get(star) || 0;
                            const percentage =
                                reviewCount > 0 ? Math.round((count / reviewCount) * 100) : 0;

                            return (
                                <div
                                    key={star}
                                    className="d-flex align-items-center gap-3 mb-2"
                                >
                                    <span style={{ width: "50px" }}>
                                        {star} ★
                                    </span>
                                    <ProgressBar
                                        now={percentage}
                                        variant="warning"
                                        className="flex-grow-1"
                                        style={{ height: "10px" }}
                                    />
                                    <small
                                        className="text-muted text-end"
                                        style={{ width: "40px" }}
                                    >
                                        {count}
                                    </small>
                                </div>
                            );
                        })}
                    </Col>
                </Row>
            </Card.Body>
        </Card>
    );
};

export default RatingSummary;
