import React, { useState } from "react";
import PropTypes from "prop-types";
import { FiPlus, FiTrash2, FiEdit2 } from "react-icons/fi";
import { Button } from "../../common";
import ConfirmDialog from "../../modals/ConfirmDialog/ConfirmDialog";
import { describeAccess, isOffProfile, rulesUsing, splitEntries } from "../../../utils/accessProfiles";

const listNames = (names) => {
  if (names.length > 4) return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more rules`;
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

function AclProfileList({ profiles, rules = [], loading, onEdit, onDelete, onNew }) {
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);

  const handleDelete = (uuid, name) => {
    setConfirmDialog({ uuid, name });
  };

  const confirmDeleteAction = async () => {
    if (!confirmDialog) return;
    const { uuid } = confirmDialog;
    setConfirmDialog(null);
    setDeletingId(uuid);
    try {
      await onDelete(uuid);
    } finally {
      setDeletingId(null);
    }
  };

  const describeDelete = ({ uuid, name }) => {
    const users = rulesUsing(rules, uuid);
    if (users.length === 0) return `No rule uses "${name}". This cannot be undone.`;
    return `${listNames(users)} will be open to everyone without "${name}". This cannot be undone.`;
  };

  if (loading) {
    return <div className="acl-loading">Loading profiles…</div>;
  }

  if (profiles.length === 0) {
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
          return (
            <li key={profile.UUID} className="acl-profile">
              <div className="acl-profile-main">
                <span className="acl-profile-name">{profile.name}</span>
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
                {!isOwn && (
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
                >
                  <FiEdit2 />
                </Button>
                <Button
                  variant="icon"
                  className="btn-delete"
                  onClick={() => handleDelete(profile.UUID, profile.name)}
                  disabled={deletingId === profile.UUID}
                  ariaLabel={`Delete ${profile.name}`}
                  title="Delete"
                >
                  <FiTrash2 />
                </Button>
              </div>}
            </li>
          );
        })}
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
          message={describeDelete(confirmDialog)}
          variant="danger"
          confirmText="Delete profile"
        />
      )}
    </>
  );
}

AclProfileList.propTypes = {
  profiles: PropTypes.array.isRequired,
  rules: PropTypes.array,
  loading: PropTypes.bool.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onNew: PropTypes.func.isRequired,
};

export default AclProfileList;
