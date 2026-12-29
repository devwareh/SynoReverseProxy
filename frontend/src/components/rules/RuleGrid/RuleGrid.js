import React, { memo } from "react";
import PropTypes from "prop-types";
import { FiArrowUp, FiArrowDown } from "react-icons/fi";
import Checkbox from "../../common/Checkbox/Checkbox";
import useMediaQuery from "../../../hooks/useMediaQuery";
import { getAclWhenOn, getRuleId } from "../../../utils/ruleFields";
import RuleCard from "../RuleCard/RuleCard";
import SkeletonLoader from "../../empty-states/SkeletonLoader/SkeletonLoader";
import "./RuleGrid.css";

const SORT_COLUMNS = [
  { key: "description", label: "Name" },
  { key: "frontend", label: "Frontend" },
  { key: "backend", label: "Backend" },
];

const OPENING = { kind: "open", status: "running" };

const RuleGrid = ({
  rules,
  selectedRules,
  onSelectRule,
  onToggleAll,
  sortBy = "description",
  sortOrder = "asc",
  onSort,
  onEditRule,
  onDeleteRule,
  onDuplicateRule,
  onToggleRuleEnabled,
  loading = false,
  skeletonCount = 3,
  operationStateByRuleId = {},
  profileNames = null,
  openingRuleId = null,
  editingRuleId = null,
  view = "list",
}) => {
  const isPhone = useMediaQuery("(max-width: 699px)");

  if (loading && rules.length === 0) {
    return <SkeletonLoader count={skeletonCount} cards={view === "cards"} />;
  }

  if (rules.length === 0) {
    return null;
  }

  const items = rules.map((rule, index) => {
    const ruleId = getRuleId(rule);
    return (
      <RuleCard
        key={ruleId || index}
        rule={rule}
        isSelected={selectedRules.has(ruleId)}
        onSelect={onSelectRule}
        onEdit={onEditRule}
        onDelete={onDeleteRule}
        onDuplicate={onDuplicateRule}
        onToggleEnabled={onToggleRuleEnabled}
        loading={loading}
        operationState={ruleId === openingRuleId ? OPENING : operationStateByRuleId[ruleId] || null}
        accessProfileName={profileNames?.[getAclWhenOn(rule)]}
        isProfileMissing={Boolean(profileNames && getAclWhenOn(rule)) && !(getAclWhenOn(rule) in profileNames)}
        isEditing={Boolean(ruleId) && ruleId === editingRuleId}
        compact={isPhone}
        view={view}
      />
    );
  });

  if (view === "cards") {
    return (
      <div role="list" aria-label="Reverse proxy rules" aria-busy={loading} className="rules-cards">
        {items}
      </div>
    );
  }

  const allSelected = rules.every((rule) => selectedRules.has(getRuleId(rule)));

  return (
    <div role="table" aria-label="Reverse proxy rules" aria-busy={loading} className="rules-table">
      <div role="rowgroup">
        <div role="row" className="rules-head">
          <div role="columnheader">
            {onToggleAll && (
              <Checkbox
                checked={allSelected}
                indeterminate={selectedRules.size > 0 && !allSelected}
                onChange={onToggleAll}
                disabled={loading}
                aria-label={allSelected ? "Deselect all rules" : "Select all rules"}
              />
            )}
          </div>
          {SORT_COLUMNS.map(({ key, label }) => {
            const active = sortBy === key;
            return (
              <div
                key={key}
                role="columnheader"
                aria-sort={active ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}
                className={`rules-head-sort rules-head-${key}`}
              >
                <button type="button" onClick={() => onSort?.(key)}>
                  {label}
                  {active && (sortOrder === "asc" ? <FiArrowUp aria-hidden="true" /> : <FiArrowDown aria-hidden="true" />)}
                </button>
              </div>
            );
          })}
          <div role="columnheader">Settings</div>
          <div role="columnheader">
            <span className="sr-only">Actions</span>
          </div>
        </div>
      </div>
      <div role="rowgroup">
        {items}
      </div>
    </div>
  );
};

RuleGrid.propTypes = {
  rules: PropTypes.arrayOf(PropTypes.object).isRequired,
  selectedRules: PropTypes.instanceOf(Set).isRequired,
  onSelectRule: PropTypes.func.isRequired,
  onToggleAll: PropTypes.func,
  sortBy: PropTypes.string,
  sortOrder: PropTypes.oneOf(["asc", "desc"]),
  onSort: PropTypes.func,
  onEditRule: PropTypes.func.isRequired,
  onDeleteRule: PropTypes.func.isRequired,
  onDuplicateRule: PropTypes.func.isRequired,
  onToggleRuleEnabled: PropTypes.func,
  loading: PropTypes.bool,
  skeletonCount: PropTypes.number,
  operationStateByRuleId: PropTypes.object,
  /** Names of the access profiles by ID. Null until they are known. */
  profileNames: PropTypes.objectOf(PropTypes.string),
  openingRuleId: PropTypes.string,
  editingRuleId: PropTypes.string,
  view: PropTypes.oneOf(["list", "cards"]),
};

export default memo(RuleGrid);
