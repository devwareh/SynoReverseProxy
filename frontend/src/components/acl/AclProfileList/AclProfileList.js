import React, { useState } from "react";
import PropTypes from "prop-types";
import { FiPlus, FiTrash2, FiEdit2 } from "react-icons/fi";
import { Button } from "../../common";
import ConfirmDialog from "../../modals/ConfirmDialog/ConfirmDialog";

function AclProfileList({ profiles, loading, onEdit, onDelete, onNew }) {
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

  if (loading) {
    return <div className="acl-loading">Loading profiles…</div>;
  }

  if (profiles.length === 0) {
    return (
      <div className="acl-empty">
        <p className="acl-empty-title">No access control profiles</p>
        <p className="acl-empty-hint">A profile limits a rule to the IP addresses or subnets you choose.</p>
        <Button variant="primary" onClick={onNew}>
          Create your first profile
        </Button>
      </div>
    );
  }

  return (
    <>
      <ul className="acl-profile-list">
        {profiles.map((profile) => {
          const hasRules = (profile.rules?.length || 0) > 0;
          return (
            <li key={profile.UUID} className="acl-profile">
              <div className="acl-profile-main">
                <span className="acl-profile-name">{profile.name}</span>
                {hasRules ? (
                  <ol className="acl-profile-rules">
                    {profile.rules.map((r, i) => (
                      <li key={`${profile.UUID}-${r.access ? "allow" : "deny"}-${r.address || "all"}-${i}`}>
                        <span className="acl-access">{r.access ? "Allow" : "Deny"}</span>
                        <span className="acl-address">{r.address || "All"}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <span className="form-help">No rules, so everyone is allowed</span>
                )}
              </div>
              <div className="acl-profile-actions">
                <Button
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
              </div>
            </li>
          );
        })}
      </ul>
      <div className="acl-list-footer">
        <Button variant="secondary" onClick={onNew} icon={<FiPlus />}>
          New profile
        </Button>
      </div>
      {confirmDialog && (
        <ConfirmDialog
          isOpen={true}
          onClose={() => setConfirmDialog(null)}
          onConfirm={confirmDeleteAction}
          title="Delete profile"
          message={`Rules that use "${confirmDialog.name}" will be open to everyone.`}
          variant="danger"
          confirmText="Delete profile"
        />
      )}
    </>
  );
}

AclProfileList.propTypes = {
  profiles: PropTypes.array.isRequired,
  loading: PropTypes.bool.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onNew: PropTypes.func.isRequired,
};

export default AclProfileList;
