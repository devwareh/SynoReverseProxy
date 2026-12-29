import React, { memo } from "react";
import PropTypes from "prop-types";
import { FiAlertCircle, FiCheck, FiX } from "react-icons/fi";
import Button from "../../common/Button/Button";
import { getOperationMessage, isActive } from "../../../utils/operationText";
import "./OperationsPanel.css";

/**
 * Changes that no row in the list can report: new rules, several rules at once, and
 * everything that failed.
 */
const OperationsPanel = ({
  operations,
  onRetryOperation,
  onEditOperation,
  onDismissOperation,
  onAutoClearPauseChange,
}) => {
  if (!operations || operations.length === 0) return null;

  return (
    <section
      className="operations-panel"
      aria-label="Changes"
      onMouseEnter={() => onAutoClearPauseChange?.(true)}
      onMouseLeave={() => onAutoClearPauseChange?.(false)}
      onFocus={() => onAutoClearPauseChange?.(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onAutoClearPauseChange?.(false);
      }}
    >
      {operations.map((operation) => {
        const { id, kind, status, targetLabel, attempts, errorMessage } = operation;
        const failed = status === "failed";
        const canEdit = failed && onEditOperation && (kind === "create" || kind === "update");
        return (
          <div
            key={id}
            className={`operation operation-${status} ${operation.autoClearing ? "operation-auto-clearing" : ""}`.trim()}
          >
            <span className="operation-icon" aria-hidden="true">
              {isActive(status) ? <span className="spinner" /> : failed ? <FiAlertCircle /> : <FiCheck />}
            </span>
            <div className="operation-main" role={failed ? "alert" : undefined}>
              <p className="operation-message">{getOperationMessage(operation)}</p>
              {failed && errorMessage && <p className="operation-error">{errorMessage}</p>}
              {failed && attempts > 1 && <p className="operation-error">Tried {attempts} times.</p>}
              {failed && (
                <div className="operation-actions">
                  {operation.recoverable && (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => onRetryOperation(id)}
                      ariaLabel={`Try again: ${targetLabel}`}
                    >
                      Try again
                    </Button>
                  )}
                  {canEdit && (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => onEditOperation(operation)}
                      ariaLabel={`Open the form again: ${targetLabel}`}
                    >
                      Open the form again
                    </Button>
                  )}
                </div>
              )}
            </div>
            {!isActive(status) && (
              <Button
                variant="icon"
                size="small"
                onClick={() => onDismissOperation(id)}
                ariaLabel={`Dismiss: ${targetLabel}`}
                title="Dismiss"
              >
                <FiX />
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
};

OperationsPanel.propTypes = {
  operations: PropTypes.arrayOf(
    PropTypes.shape({
      id: PropTypes.string.isRequired,
      kind: PropTypes.string.isRequired,
      targetLabel: PropTypes.string.isRequired,
      status: PropTypes.string.isRequired,
      attempts: PropTypes.number,
      recoverable: PropTypes.bool,
      errorMessage: PropTypes.string,
    })
  ).isRequired,
  onRetryOperation: PropTypes.func.isRequired,
  onEditOperation: PropTypes.func,
  onDismissOperation: PropTypes.func.isRequired,
  onAutoClearPauseChange: PropTypes.func,
};

export default memo(OperationsPanel);
