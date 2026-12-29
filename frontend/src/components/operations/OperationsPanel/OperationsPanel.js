import React, { memo } from 'react';
import PropTypes from 'prop-types';
import { FiAlertCircle, FiCheck, FiX } from 'react-icons/fi';
import Button from '../../common/Button/Button';
import Badge from '../../common/Badge/Badge';
import './OperationsPanel.css';

const statusLabel = {
  queued: 'Queued',
  running: 'Running',
  verifying: 'Verifying',
  failed: 'Failed',
  succeeded: 'Done',
};

const kindLabel = {
  create: 'Create',
  update: 'Update',
  delete: 'Delete',
};

const statusVariant = {
  queued: 'default',
  running: 'default',
  verifying: 'default',
  failed: 'error',
  succeeded: 'success',
};

function OperationRow({ operation, onRetryOperation, onDismissOperation }) {
  const active =
    operation.status === 'queued' ||
    operation.status === 'running' ||
    operation.status === 'verifying';

  return (
    <div className={`operation-row operation-${operation.status} ${operation.autoClearing ? 'operation-auto-clearing' : ''}`.trim()}>
      <span className="operation-status-icon" aria-hidden="true">
        {active ? (
          <span className="spinner" />
        ) : operation.status === 'succeeded' ? (
          <FiCheck />
        ) : (
          <FiAlertCircle />
        )}
      </span>
      <div className="operation-main">
        <span className="operation-target">
          {kindLabel[operation.kind] || operation.kind} {operation.targetLabel}
        </span>
        <Badge variant={statusVariant[operation.status] || 'default'}>
          {statusLabel[operation.status] || operation.status}
        </Badge>
        {operation.attempts > 1 && (
          <span className="operation-attempts">Attempt {operation.attempts}</span>
        )}
        {operation.errorMessage && <span className="operation-error">{operation.errorMessage}</span>}
      </div>
      {operation.status === 'failed' && operation.recoverable && (
        <Button
          variant="secondary"
          size="small"
          onClick={() => onRetryOperation(operation.id)}
          ariaLabel={`Retry operation ${operation.id}`}
        >
          Retry
        </Button>
      )}
      {(operation.status === 'failed' || operation.status === 'succeeded') && (
        <Button
          variant="icon"
          size="small"
          onClick={() => onDismissOperation(operation.id)}
          ariaLabel={`Dismiss operation ${operation.id}`}
          title="Dismiss"
        >
          <FiX />
        </Button>
      )}
    </div>
  );
}

OperationRow.propTypes = {
  operation: PropTypes.shape({
    id: PropTypes.string.isRequired,
    kind: PropTypes.string.isRequired,
    targetLabel: PropTypes.string.isRequired,
    status: PropTypes.string.isRequired,
    attempts: PropTypes.number.isRequired,
    recoverable: PropTypes.bool,
    errorMessage: PropTypes.string,
  }).isRequired,
  onRetryOperation: PropTypes.func.isRequired,
  onDismissOperation: PropTypes.func.isRequired,
};

const OperationsPanel = ({
  operations,
  operationSummary,
  onRetryOperation,
  onDismissOperation,
  onClearCompletedOperations,
  onAutoClearPauseChange,
}) => {
  if (!operations || operations.length === 0) {
    return null;
  }

  const counts = [
    ['Queued', operationSummary.queued],
    ['Running', operationSummary.running],
    ['Verifying', operationSummary.verifying],
    ['Failed', operationSummary.failed],
    ['Done', operationSummary.succeeded],
  ].filter(([, count]) => count > 0);

  return (
    <section
      className="operations-panel"
      aria-label="Operations panel"
      onMouseEnter={() => onAutoClearPauseChange?.(true)}
      onMouseLeave={() => onAutoClearPauseChange?.(false)}
      onFocusCapture={() => onAutoClearPauseChange?.(true)}
      onBlurCapture={(e) => {
        const next = e.relatedTarget;
        if (!e.currentTarget.contains(next)) {
          onAutoClearPauseChange?.(false);
        }
      }}
    >
      <div className="operations-header">
        <h3>Operations</h3>
        <ul className="operations-summary" aria-label="operations summary">
          {counts.map(([label, count]) => (
            <li key={label}>
              {label}: {count}
            </li>
          ))}
        </ul>
        {operationSummary.succeeded > 0 && (
          <Button
            variant="secondary"
            size="small"
            onClick={onClearCompletedOperations}
            ariaLabel="Clear completed operations"
          >
            Clear completed
          </Button>
        )}
      </div>

      <div className="operations-list">
        {operations.map((operation) => (
          <OperationRow
            key={operation.id}
            operation={operation}
            onRetryOperation={onRetryOperation}
            onDismissOperation={onDismissOperation}
          />
        ))}
      </div>
    </section>
  );
};

OperationsPanel.propTypes = {
  operations: PropTypes.arrayOf(PropTypes.object).isRequired,
  operationSummary: PropTypes.shape({
    queued: PropTypes.number,
    running: PropTypes.number,
    verifying: PropTypes.number,
    failed: PropTypes.number,
    succeeded: PropTypes.number,
  }).isRequired,
  onRetryOperation: PropTypes.func.isRequired,
  onDismissOperation: PropTypes.func.isRequired,
  onClearCompletedOperations: PropTypes.func.isRequired,
  onAutoClearPauseChange: PropTypes.func,
};

export default memo(OperationsPanel);
