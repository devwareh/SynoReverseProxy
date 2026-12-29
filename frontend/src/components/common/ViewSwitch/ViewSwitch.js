import React from "react";
import PropTypes from "prop-types";
import { FiGrid, FiList } from "react-icons/fi";
import Button from "../Button/Button";
import "./ViewSwitch.css";

const VIEWS = [
  { value: "list", label: "Show as list", title: "List", icon: <FiList /> },
  { value: "cards", label: "Show as cards", title: "Cards", icon: <FiGrid /> },
];

/** Rules as a list or as cards. With little room, one button that leads to the other view. */
const ViewSwitch = ({ value, onChange, compact = false }) => {
  if (compact) {
    const other = VIEWS.find((view) => view.value !== value);
    return (
      <Button variant="icon" className="view-switch" onClick={() => onChange(other.value)} ariaLabel={other.label} title={other.label}>
        {other.icon}
      </Button>
    );
  }

  return (
    <div role="group" aria-label="View" className="view-switch view-switch-both">
      {VIEWS.map((view) => (
        <Button
          key={view.value}
          variant="icon"
          onClick={() => onChange(view.value)}
          ariaLabel={view.label}
          title={view.title}
          aria-pressed={view.value === value}
        >
          {view.icon}
        </Button>
      ))}
    </div>
  );
};

ViewSwitch.propTypes = {
  value: PropTypes.oneOf(["list", "cards"]).isRequired,
  onChange: PropTypes.func.isRequired,
  compact: PropTypes.bool,
};

export default ViewSwitch;
