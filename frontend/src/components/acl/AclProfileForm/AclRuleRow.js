import React from "react";
import PropTypes from "prop-types";
import { FiArrowUp, FiTrash2 } from "react-icons/fi";
import { Button } from "../../common";
import AccessSwitch from "./AccessSwitch";

function AclRuleRow({ index, entry, error, overruledBy = 0, onToggleAccess, onAddressChange, onMoveUp, onRemove }) {
  const number = index + 1;
  const noteId = `acl-address-note-${entry._id}`;
  const warning =
    overruledBy > 0
      ? `Never applies: line ${overruledBy} already ${entry.access ? "denies" : "allows"} it. Move this line up.`
      : null;

  return (
    <div className={error || warning ? "acl-rule-row acl-rule-row-noted" : "acl-rule-row"}>
      <AccessSwitch label={`Address ${number}: allow or deny`} allow={entry.access} onChange={onToggleAccess} />
      <input
        type="text"
        className={error ? "form-input form-input-error acl-address-input" : "form-input acl-address-input"}
        value={entry.address}
        onChange={(e) => onAddressChange(e.target.value)}
        placeholder="192.168.1.0/24"
        aria-label={`Address ${number}`}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error || warning ? noteId : undefined}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck="false"
        data-entry={entry._id}
      />
      <div className="acl-rule-buttons">
        {onMoveUp && (
          <Button variant="icon" onClick={onMoveUp} ariaLabel={`Move address ${number} up`} title="Move up">
            <FiArrowUp />
          </Button>
        )}
        <Button
          variant="icon"
          className="btn-delete"
          onClick={onRemove}
          ariaLabel={`Remove address ${number}`}
          title="Remove"
        >
          <FiTrash2 />
        </Button>
      </div>
      {error ? (
        <div id={noteId} className="form-error" role="alert">
          {error}
        </div>
      ) : (
        warning && (
          <div id={noteId} className="acl-rule-warning">
            {warning}
          </div>
        )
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
  /** The number of the line that decides first and says the opposite. 0 for none. */
  overruledBy: PropTypes.number,
  onToggleAccess: PropTypes.func.isRequired,
  onAddressChange: PropTypes.func.isRequired,
  onMoveUp: PropTypes.func,
  onRemove: PropTypes.func.isRequired,
};

export default AclRuleRow;
