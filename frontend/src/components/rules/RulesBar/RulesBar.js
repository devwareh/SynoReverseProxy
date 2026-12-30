import { FiArrowUp, FiArrowDown, FiRefreshCw } from "react-icons/fi";
import { Button, Checkbox, Select, ViewSwitch } from "../../common";
import { countRules } from "../../../utils/ruleList";

const SORT_OPTIONS = [
  { value: "description", label: "Name" },
  { value: "frontend", label: "Frontend" },
  { value: "backend", label: "Backend" },
];

/** The line above the rules: how many there are, their order and the view. */
const RulesBar = ({
  ruleCount,
  matchCount,
  isSearching,
  onReload,
  selection,
  sortBy,
  sortOrder,
  onSortBy,
  onReverse,
  view,
  onView,
  loading,
  isPhone,
}) => {
  const isAscending = sortOrder === "asc";
  return (
    <div className={view === "cards" ? "rules-bar rules-bar-cards" : "rules-bar"}>
      <h2 id="rules-heading" tabIndex={-1}>
        {ruleCount === 0 ? "Rules" : isSearching ? `${matchCount} of ${ruleCount}` : countRules(ruleCount)}
      </h2>
      <Button
        variant="icon"
        className="rules-refresh"
        onClick={onReload}
        ariaLabel="Load the rules again"
        title="Load the rules again, for changes made in DSM"
        unavailable={loading}
      >
        <FiRefreshCw />
      </Button>
      {matchCount > 0 && (
        <div className={view === "cards" ? "rules-sort rules-sort-always" : "rules-sort"}>
          <Checkbox
            id="select-all-rules"
            checked={selection.areAllVisibleSelected}
            indeterminate={selection.selected.size > 0 && !selection.areAllVisibleSelected}
            onChange={selection.toggleAll}
            disabled={loading}
            label={isPhone ? "All" : "Select all"}
            aria-label="Select all"
          />
          {!isPhone && <span className="rules-sort-label" aria-hidden="true">Sort by</span>}
          <Select
            id="sort-by"
            value={sortBy}
            onChange={(e) => onSortBy(e.target.value)}
            aria-label="Sort by"
            options={SORT_OPTIONS}
          />
          <Button
            variant="icon"
            onClick={onReverse}
            ariaLabel={`Sort ${isAscending ? "descending" : "ascending"}`}
            title={isAscending ? "From A to Z. Press to turn around." : "From Z to A. Press to turn around."}
          >
            {isAscending ? <FiArrowUp /> : <FiArrowDown />}
          </Button>
        </div>
      )}
      <ViewSwitch value={view} onChange={onView} compact={isPhone} />
    </div>
  );
};

export default RulesBar;
