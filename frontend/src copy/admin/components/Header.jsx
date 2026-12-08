import Navbar from "react-bootstrap/Navbar";
import Container from "react-bootstrap/Container";
import Button from "react-bootstrap/Button";
import { useContext } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../../Context/AuthContext";

const Header = () => {
    const navigate = useNavigate();
    const { logout } = useContext(AuthContext);

    const handleLogout = () => {
        logout();
        navigate("/login", { replace: true });
    };

    return (
        <Navbar bg="dark" variant="dark" expand="lg" className="shadow" style={{ height: "70px", flexShrink: 0 }}>
            <Container fluid>
                <Navbar.Brand className="fw-bold">ReadyBuy Admin</Navbar.Brand>
                <Button variant="outline-light" onClick={handleLogout}>
                    Logout
                </Button>
            </Container>
        </Navbar>
    );
};

export default Header;
