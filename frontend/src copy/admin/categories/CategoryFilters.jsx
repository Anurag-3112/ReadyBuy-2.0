import Form from "react-bootstrap/Form";
import FilterBar from "../components/FilterBar";
import SearchInput from "../components/SearchInput";

const CategoryFilters = ({
    search,
    setSearch,
    status,
    setStatus,
}) => {
    return (
        <FilterBar>
            <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search Categories..."
            />
            <Form.Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
            >
                <option value="">All Status</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
            </Form.Select>
        </FilterBar>
    );
};

export default CategoryFilters;
