import React, { useState, useEffect, useCallback, useRef } from "react";
import PropTypes from "prop-types";
import { FiArrowLeft } from "react-icons/fi";
import { Button } from "../../common";
import Modal from "../../modals/Modal/Modal";
import ConfirmDialog from "../../modals/ConfirmDialog/ConfirmDialog";
import { aclAPI } from "../../../utils/api";
import { toErrorString } from "../../../utils/errors";
import AclProfileList from "../AclProfileList";
import AclProfileForm from "../AclProfileForm";
import "./AclManager.css";

function AclManager({ onClose, rules = [] }) {
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editingProfile, setEditingProfile] = useState(null); // null | "new" | { uuid, name, rules }
  const [dirty, setDirty] = useState(false);
  // What to do once the user agrees to lose the changes in the form
  const [afterDiscard, setAfterDiscard] = useState(null);

  const fetchProfiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await aclAPI.getAll();
      setProfiles(res.data?.data?.entries || []);
    } catch (err) {
      setError(toErrorString(err, "Failed to load access profiles"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchProfiles(); }, [fetchProfiles]);

  const isEditing = editingProfile !== null;

  // The list and the form replace each other, and the focused button goes with them
  const returnToRef = useRef(null);
  useEffect(() => {
    if (isEditing || loading || !returnToRef.current) return;
    const target = document.getElementById(returnToRef.current) || document.getElementById("new-profile");
    returnToRef.current = null;
    target?.focus();
  }, [isEditing, loading]);

  const openNew = () => {
    returnToRef.current = "new-profile";
    setEditingProfile("new");
    setError(null);
  };

  const openEdit = (profile) => {
    returnToRef.current = `edit-profile-${profile.UUID}`;
    setEditingProfile({ uuid: profile.UUID, name: profile.name, rules: profile.rules || [] });
    setError(null);
  };

  const showList = () => {
    setDirty(false);
    setEditingProfile(null);
    setError(null);
  };

  const leaveForm = (next) => {
    if (dirty) setAfterDiscard(() => next);
    else next();
  };

  const handleSave = async (uuid, payload) => {
    if (uuid) {
      await aclAPI.update(uuid, payload);
    } else {
      await aclAPI.create(payload);
    }
    showList();
    await fetchProfiles();
  };

  const handleDelete = async (uuid) => {
    try {
      await aclAPI.delete(uuid);
      returnToRef.current = "new-profile";
      await fetchProfiles();
    } catch (err) {
      setError(toErrorString(err, "Failed to delete profile"));
    }
  };

  const isNew = editingProfile === "new";
  const title = !isEditing ? "Access profiles" : isNew ? "New profile" : `Edit ${editingProfile.name}`;

  return (
    <Modal
      isOpen
      title={title}
      // Escape goes back one step; a slip beside the window must not lose the form
      onClose={() => leaveForm(isEditing ? showList : onClose)}
      closeOnOverlayClick={!isEditing}
    >
      <div className="acl-manager">
        {isEditing && (
          <Button variant="quiet" className="acl-back-btn" onClick={() => leaveForm(showList)} icon={<FiArrowLeft />}>
            All profiles
          </Button>
        )}

        {error && (
          <div className="form-message" role="alert">
            {error}
          </div>
        )}

        {isEditing ? (
          <AclProfileForm
            key={isNew ? "new" : editingProfile.uuid}
            editingProfile={editingProfile}
            onSave={handleSave}
            onCancel={() => leaveForm(showList)}
            onDirtyChange={setDirty}
            initialName={isNew ? "" : editingProfile.name || ""}
            initialRules={isNew ? [] : editingProfile.rules || []}
          />
        ) : (
          <AclProfileList
            profiles={profiles}
            rules={rules}
            loading={loading}
            onEdit={openEdit}
            onDelete={handleDelete}
            onNew={openNew}
          />
        )}
      </div>

      <ConfirmDialog
        isOpen={afterDiscard !== null}
        onClose={() => setAfterDiscard(null)}
        onConfirm={() => {
          setAfterDiscard(null);
          afterDiscard();
        }}
        title="Discard changes?"
        message="Your changes to this profile haven't been saved."
        confirmText="Discard changes"
        cancelText="Keep editing"
      />
    </Modal>
  );
}

AclManager.propTypes = {
  onClose: PropTypes.func.isRequired,
  rules: PropTypes.array,
};

export default AclManager;
