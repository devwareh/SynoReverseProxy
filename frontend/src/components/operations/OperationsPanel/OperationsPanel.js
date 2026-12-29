import React, { memo, useState } from "react";
import PropTypes from "prop-types";
import { FiAlertCircle, FiCheck, FiX } from "react-icons/fi";
import Button from "../../common/Button/Button";
import { describeSeconds, describeTime, getOperationMessage, isActive, isProfileChange } from "../../../utils/operationText";
import "./OperationsPanel.css";

const WAITING_WORDS = {
  create: "Create",
  update: "Save",
  delete: "Delete",
  "turn-on": "Turn on",
  "turn-off": "Turn off",
  "profile-create": "Create access profile",
  "profile-update": "Save access profile",
  "profile-delete": "Delete access profile",
};

/** What the NAS is doing now, what comes after it, and roughly how long that takes. */
const SaveLine = ({ changes, hold, estimate, isOutOfReach, onCancel, onEdit, onConnect, onResume }) => {
  const [showWaiting, setShowWaiting] = useState(false);
  const active = changes.filter((change) => isActive(change.status));
  const waiting = changes.filter((change) => change.status === "waiting");
  // Deletes that wait together are saved together, and so is their time
  const [current] = active;
  const isHeld = Boolean(hold) && !current;

  let title = "Waiting for your NAS";
  if (current) title = active.length > 1 ? `Deleting: ${active.map((change) => change.label).join(", ")}` : getOperationMessage(current);
  else if (hold?.reason === "login") title = "Your NAS wants a new login";
  else if (hold) title = "Your NAS can't be reached";

  let text = current ? describeTime(current.seconds, estimate) : null;
  if (isHeld) text = hold.message;
  if (isOutOfReach) text = "This page has lost contact with this app's server. What you changed is kept there.";

  return (
    <div className="operation">
      <span className="operation-icon" aria-hidden="true">
        {isHeld ? <FiAlertCircle /> : <span className="spinner" />}
      </span>
      <div className="operation-main">
        <p className="operation-message">{title}</p>
        {text && <p className="operation-error">{text}</p>}
        {!isHeld && !isOutOfReach && (
          <p className="operation-error">You can keep working, or close this page.</p>
        )}
        {(isHeld || waiting.length > 0) && (
          <div className="operation-actions">
            {isHeld && (
              <Button variant="secondary" size="small" onClick={hold.reason === "login" ? onConnect : onResume}>
                {hold.reason === "login" ? "Connect to NAS" : "Try now"}
              </Button>
            )}
            {waiting.length > 0 && (
              <Button
                variant="secondary"
                size="small"
                aria-expanded={showWaiting}
                onClick={() => setShowWaiting(!showWaiting)}
              >
                {showWaiting ? "Hide the line" : `${waiting.length} waiting`}
              </Button>
            )}
            {!isHeld && waiting.length > 0 && estimate && (
              <span className="operation-total">All done in {describeSeconds(estimate.all)}, probably</span>
            )}
          </div>
        )}
        {showWaiting && waiting.length > 0 && (
          <ol className="operation-line">
            {waiting.map((change) => (
              <li key={change.id}>
                <span>
                  {WAITING_WORDS[change.kind]}: {change.label}
                </span>
                {change.kind === "create" && (
                  <Button variant="quiet" size="small" onClick={() => onEdit(change)} ariaLabel={`Edit ${change.label}`}>
                    Edit
                  </Button>
                )}
                <Button variant="quiet" size="small" onClick={() => onCancel(change.id)} ariaLabel={`Cancel: ${change.label}`}>
                  Cancel
                </Button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
};

const Report = ({ change, onRetry, onEdit, onDismiss }) => {
  const { id, kind, status, label, attempts, error } = change;
  const failed = status === "failed";
  const canEdit = failed && (kind === "create" || kind === "update" || (isProfileChange(change) && kind !== "profile-delete"));
  return (
    <div className={`operation operation-${status} ${change.isFading ? "operation-auto-clearing" : ""}`.trim()}>
      <span className="operation-icon" aria-hidden="true">
        {failed ? <FiAlertCircle /> : <FiCheck />}
      </span>
      <div className="operation-main" role={failed ? "alert" : undefined}>
        <p className="operation-message">{change.message || getOperationMessage(change)}</p>
        {failed && error && <p className="operation-error">{error}</p>}
        {failed && attempts > 1 && <p className="operation-error">Tried {attempts} times.</p>}
        {failed && (
          <div className="operation-actions">
            <Button variant="secondary" size="small" onClick={() => onRetry(id)} ariaLabel={`Try again: ${label}`}>
              Try again
            </Button>
            {canEdit && (
              <Button
                variant="secondary"
                size="small"
                onClick={() => onEdit(change)}
                ariaLabel={`Open the form again: ${label}`}
              >
                Open the form again
              </Button>
            )}
          </div>
        )}
      </div>
      <Button variant="icon" size="small" onClick={() => (change.memberIds || [id]).forEach((member) => onDismiss(member))} ariaLabel={`Dismiss: ${label}`} title="Dismiss">
        <FiX />
      </Button>
    </div>
  );
};

/** The changes that no rule on screen can report when they are done, and one line for an import. */
const pickReports = (changes) => {
  const groups = new Map();
  const reports = [];
  changes.forEach((change) => {
    if (change.status === "failed") reports.push(change);
    if (change.status !== "done") return;
    const isOnItsRow = change.kind === "update" || change.kind === "turn-on" || change.kind === "turn-off";
    if (isOnItsRow || (change.kind === "delete" && change.ids.length === 1)) return;
    if (!change.group) {
      reports.push(change);
      return;
    }
    groups.set(change.group.id, [...(groups.get(change.group.id) || []), change]);
  });
  groups.forEach((members) => {
    const { id, size } = members[0].group;
    const isFinished = !changes.some((change) => change.group?.id === id && change.status !== "done" && change.status !== "failed");
    // Until then the line above says how far it is
    if (isFinished) {
      const count = members.length;
      const message = count === size ? `Added ${count} rules` : `Added ${count} of ${size} rules`;
      reports.push({ ...members[0], message, label: message, ids: [], memberIds: members.map((change) => change.id) });
    }
  });
  return reports;
};

/** What goes on with the NAS: the line of changes, and what became of them. */
const OperationsPanel = ({
  changes,
  hold = null,
  estimate = null,
  isOutOfReach = false,
  onRetry,
  onEdit,
  onDismiss,
  onConnect,
  onResume,
  onPauseChange,
}) => {
  const unfinished = changes.filter((change) => change.status === "waiting" || isActive(change.status));
  const reports = pickReports(changes);
  if (unfinished.length === 0 && reports.length === 0) return null;

  return (
    <section
      className="operations-panel"
      aria-label="Changes"
      onMouseEnter={() => onPauseChange?.(true)}
      onMouseLeave={() => onPauseChange?.(false)}
      onFocus={() => onPauseChange?.(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onPauseChange?.(false);
      }}
    >
      {unfinished.length > 0 && (
        <SaveLine
          changes={unfinished}
          hold={hold}
          estimate={estimate}
          isOutOfReach={isOutOfReach}
          onCancel={onDismiss}
          onEdit={onEdit}
          onConnect={onConnect}
          onResume={onResume}
        />
      )}
      {reports.map((change) => (
        <Report key={change.id} change={change} onRetry={onRetry} onEdit={onEdit} onDismiss={onDismiss} />
      ))}
    </section>
  );
};

const changeShape = PropTypes.shape({
  id: PropTypes.string.isRequired,
  kind: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  status: PropTypes.oneOf(["waiting", "saving", "checking", "done", "failed"]).isRequired,
  ids: PropTypes.arrayOf(PropTypes.string).isRequired,
  group: PropTypes.shape({ id: PropTypes.string, size: PropTypes.number }),
  attempts: PropTypes.number,
  /** How long the NAS has been working on it */
  seconds: PropTypes.number,
  error: PropTypes.string,
});
const estimateShape = PropTypes.shape({ usual: PropTypes.number, current: PropTypes.number, all: PropTypes.number });
const holdShape = PropTypes.shape({ reason: PropTypes.oneOf(["login", "unreachable"]), message: PropTypes.string });

SaveLine.propTypes = {
  changes: PropTypes.arrayOf(changeShape).isRequired,
  hold: holdShape,
  estimate: estimateShape,
  isOutOfReach: PropTypes.bool.isRequired,
  onCancel: PropTypes.func.isRequired,
  onEdit: PropTypes.func.isRequired,
  onConnect: PropTypes.func,
  onResume: PropTypes.func,
};

Report.propTypes = {
  change: changeShape.isRequired,
  onRetry: PropTypes.func.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDismiss: PropTypes.func.isRequired,
};

OperationsPanel.propTypes = {
  changes: PropTypes.arrayOf(changeShape).isRequired,
  /** Why the whole line waits: the NAS wants a login, or can't be reached */
  hold: holdShape,
  /** Seconds, from what the last saves took. Null until one was measured. */
  estimate: estimateShape,
  isOutOfReach: PropTypes.bool,
  onRetry: PropTypes.func.isRequired,
  /** Opens the form with what was entered */
  onEdit: PropTypes.func.isRequired,
  /** Also cancels a change that waits */
  onDismiss: PropTypes.func.isRequired,
  onConnect: PropTypes.func,
  onResume: PropTypes.func,
  onPauseChange: PropTypes.func,
};

export default memo(OperationsPanel);
