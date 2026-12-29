import React, { useState } from "react";
import PropTypes from "prop-types";
import { FiPlus, FiTrash2, FiEdit2 } from "react-icons/fi";
import { Button } from "../../common";
import ConfirmDialog from "../../modals/ConfirmDialog/ConfirmDialog";
import { describeAccess, isOffProfile, listNames, rulesUsing, splitEntries } from "../../../utils/accessProfiles";
import { getRowText, isActive, isUnfinished } from "../../../utils/operationText";

const ChangeStatus = ({ change: { kind, status } }) => (
  <span className={`rule-status rule-status-${status}`}>
    {isActive(status) && <span className="spinner" aria-hidden="true" />}
    {getRowText(kind, status)}
  </span>
);

ChangeStatus.propTypes = {
  change: PropTypes.shape({ kind: PropTypes.string, status: PropTypes.string }).isRequired,
};

function AclProfileList({ profiles, changes = [], rules = [], rulesKnown = true, loading, onEdit, onDelete, onNew }) {
  const [confirmDialog, setConfirmDialog] = useState(null);

  const handleDelete = (uuid, name) => {
    setConfirmDialog({ uuid, name });
  };

  const confirmDeleteAction = async () => {
    if (!confirmDialog) return;
    const { uuid } = confirmDialog;
    setConfirmDialog(null);
    await onDelete(uuid);
  };

  // The change of a profile that is in the line, and the new ones that aren't on the NAS yet
  const changeOf = (uuid) => changes.filter((change) => change.ids[0] === uuid).pop();
  const newOnes = changes.filter((change) => change.kind === "profile-create" && isUnfinished(change.status));

  const describeDelete = ({ uuid, name }) => {
    const users = rulesUsing(rules, uuid);
    if (rulesKnown && users.length === 0) return { message: `No rule uses "${name}". This cannot be undone.` };
    return {
      warning: `${rulesKnown ? listNames(users) : "Every rule that uses it"} will then be open to anyone who can reach your NAS.`,
      message: `"${name}" will be removed from your NAS. This cannot be undone.`,
    };
  };

  if (loading) {
    return <div className="acl-loading">Loading profiles…</div>;
  }

  if (profiles.length === 0 && newOnes.length === 0) {
    return (
      <div className="acl-empty">
        <p className="acl-empty-title">No access profiles yet</p>
        <p className="acl-empty-hint">A profile limits who can open a rule, for example to your home network.</p>
        <Button id="new-profile" variant="primary" onClick={onNew}>
          Create your first profile
        </Button>
      </div>
    );
  }

  return (
    <>
      <ul className="acl-profile-list">
        {profiles.map((profile) => {
          const { entries, allowOthers } = splitEntries(profile.rules || []);
          const users = rulesUsing(rules, profile.UUID);
          // Belongs to this app: it blocks the rules that are turned off
          const isOwn = isOffProfile(profile);
          const change = changeOf(profile.UUID);
          const isGoing = change?.kind === "profile-delete" && isUnfinished(change.status);
          return (
            <li key={profile.UUID} className="acl-profile">
              <div className="acl-profile-main">
                <span className="acl-profile-name">
                  {profile.name}
                  {change && <ChangeStatus change={change} />}
                </span>
                <span className="acl-profile-access">
                  {isOwn ? "This app uses it for the rules you turned off." : describeAccess(entries, allowOthers)}
                </span>
                {entries.length > 2 && !isOwn && (
                  <ol className="acl-profile-rules">
                    {entries.map((entry, i) => (
                      <li key={`${entry.address}-${i}`}>
                        <span className="acl-access">{entry.access ? "Allow" : "Deny"}</span>
                        <span className="acl-address">{entry.address}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {!isOwn && rulesKnown && (
                  <span className="form-help">{users.length > 0 ? `Used by ${listNames(users)}` : "Not used by any rule"}</span>
                )}
              </div>
              {!isOwn && <div className="acl-profile-actions">
                <Button
                  id={`edit-profile-${profile.UUID}`}
                  variant="icon"
                  onClick={() => onEdit(profile)}
                  ariaLabel={`Edit ${profile.name}`}
                  title="Edit"
                  unavailable={isGoing}
                >
                  <FiEdit2 />
                </Button>
                <Button
                  variant="icon"
                  className="btn-delete"
                  onClick={() => handleDelete(profile.UUID, profile.name)}
                  unavailable={isGoing}
                  ariaLabel={`Delete ${profile.name}`}
                  title="Delete"
                >
                  <FiTrash2 />
                </Button>
              </div>}
            </li>
          );
        })}
        {newOnes.map((change) => (
          <li key={change.id} className="acl-profile">
            <div className="acl-profile-main">
              <span className="acl-profile-name">
                {change.label}
                <ChangeStatus change={change} />
              </span>
              <span className="form-help">You can choose it for a rule once it is on your NAS.</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="acl-list-footer">
        <Button id="new-profile" variant="secondary" onClick={onNew} icon={<FiPlus />}>
          New profile
        </Button>
      </div>
      {confirmDialog && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => setConfirmDialog(null)}
          onConfirm={confirmDeleteAction}
          title="Delete profile"
          {...describeDelete(confirmDialog)}
          variant="danger"
          confirmText="Delete profile"
        />
      )}
    </>
  );
}

AclProfileList.propTypes = {
  profiles: PropTypes.array.isRequired,
  /** The changes of access profiles that are in the line */
  changes: PropTypes.array,
  rules: PropTypes.array,
  rulesKnown: PropTypes.bool,
  loading: PropTypes.bool.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onNew: PropTypes.func.isRequired,
};

export default AclProfileList;
