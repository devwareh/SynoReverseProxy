import React from "react";
import PropTypes from "prop-types";

/** Allow or Deny, side by side. */
const AccessSwitch = ({ label, allow, onChange }) => (
  <div className="acl-seg" role="group" aria-label={label}>
    <button
      type="button"
      className={`acl-seg-btn acl-seg-allow${allow ? " active" : ""}`}
      aria-pressed={allow}
      onClick={() => onChange(true)}
    >
      Allow
    </button>
    <button
      type="button"
      className={`acl-seg-btn acl-seg-deny${!allow ? " active" : ""}`}
      aria-pressed={!allow}
      onClick={() => onChange(false)}
    >
      Deny
    </button>
  </div>
);

AccessSwitch.propTypes = {
  label: PropTypes.string.isRequired,
  allow: PropTypes.bool.isRequired,
  onChange: PropTypes.func.isRequired,
};

export default AccessSwitch;
