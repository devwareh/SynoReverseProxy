import React from "react";
import PropTypes from "prop-types";
import { FiTrash2 } from "react-icons/fi";
import { Button } from "../../common";
import AccessSwitch from "./AccessSwitch";

function AclRuleRow({ index, entry, error, onToggleAccess, onAddressChange, onRemove }) {
  const number = index + 1;
  const errorId = `acl-address-error-${entry._id}`;

  return (
    <div className={error ? "acl-rule-row acl-rule-row-invalid" : "acl-rule-row"}>
      <AccessSwitch label={`Address ${number}: allow or deny`} allow={entry.access} onChange={onToggleAccess} />
      <input
        type="text"
        className={error ? "form-input form-input-error acl-address-input" : "form-input acl-address-input"}
        value={entry.address}
        onChange={(e) => onAddressChange(e.target.value)}
        placeholder="192.168.1.0/24"
        aria-label={`Address ${number}`}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error ? errorId : undefined}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck="false"
        data-entry={entry._id}
      />
      <Button
        variant="icon"
        className="btn-delete"
        onClick={onRemove}
        ariaLabel={`Remove address ${number}`}
        title="Remove"
      >
        <FiTrash2 />
      </Button>
      {error && (
        <div id={errorId} className="form-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

AclRuleRow.propTypes = {
  index: PropTypes.number.isRequired,
  entry: PropTypes.shape({
    _id: PropTypes.string.isRequired,
    access: PropTypes.bool.isRequired,
    address: PropTypes.string.isRequired,
  }).isRequired,
  error: PropTypes.string,
  onToggleAccess: PropTypes.func.isRequired,
  onAddressChange: PropTypes.func.isRequired,
  onRemove: PropTypes.func.isRequired,
};

export default AclRuleRow;
