import { Fragment } from "react";
import { FiPlus, FiSearch } from "react-icons/fi";
import { Button } from "../../common";
import { Toolbar } from "../../layout";
import { countRules } from "../../../utils/ruleList";

/** The search, and beside it either the main actions or what can be done with the selected rules. */
const RulesToolbar = ({
  searchTerm,
  onSearch,
  selectedCount,
  hiddenCount,
  onClearSelection,
  onSwitchSelected,
  onDeleteSelected,
  onImport,
  onExport,
  onNewRule,
  isFormOpen,
  isNewFormOpen,
  loading,
  isPhone,
}) => (
  <Toolbar
    className={selectedCount > 0 ? "toolbar-selecting" : ""}
    left={
      <div className="search-box">
        <FiSearch className="search-icon" aria-hidden="true" />
        <input
          type="search"
          placeholder={isPhone ? "Search rules" : "Search name, host or port"}
          value={searchTerm}
          onChange={(e) => onSearch(e.target.value)}
          className="search-input"
          aria-label="Search rules"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck="false"
          data-lpignore="true"
          data-form-type="other"
        />
      </div>
    }
    right={
      selectedCount > 0 ? (
        <Fragment key="selection">
          <span
            className="selection-count"
            title={hiddenCount > 0 ? `Your search is hiding ${hiddenCount} of them` : undefined}
          >
            {selectedCount} selected
            {hiddenCount > 0 && `, ${hiddenCount} hidden`}
          </span>
          <Button variant="secondary" className="selection-clear" onClick={onClearSelection}>
            Clear
          </Button>
          <Button variant="secondary" onClick={() => onSwitchSelected(true)} disabled={loading}>
            Turn on
          </Button>
          <Button variant="secondary" onClick={() => onSwitchSelected(false)} disabled={loading}>
            Turn off
          </Button>
          <Button
            variant="danger"
            onClick={onDeleteSelected}
            disabled={loading}
            ariaLabel={`Delete ${countRules(selectedCount)}`}
          >
            Delete
          </Button>
        </Fragment>
      ) : (
        <Fragment key="main">
          {/* On a phone the first rule matters more than two buttons that are rarely used */}
          {!isPhone && (
            <>
              <Button variant="secondary" onClick={onImport} unavailable={loading} ariaLabel="Import rules from a JSON file">
                Import
              </Button>
              <Button variant="secondary" onClick={onExport} unavailable={loading} ariaLabel="Export all rules to JSON">
                Export
              </Button>
            </>
          )}
          {/* Save is the main action while the form is open */}
          <Button
            id="new-rule"
            variant={isFormOpen ? "secondary" : "primary"}
            onClick={onNewRule}
            disabled={isNewFormOpen}
            title="Shortcut: n"
            icon={<FiPlus />}
          >
            New rule
          </Button>
        </Fragment>
      )
    }
  />
);

export default RulesToolbar;
