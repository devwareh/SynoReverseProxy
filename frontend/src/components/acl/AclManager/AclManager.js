import React, { useState, useEffect, useCallback, useRef } from "react";
import PropTypes from "prop-types";
import { FiArrowLeft } from "react-icons/fi";
import { Button } from "../../common";
import Modal from "../../modals/Modal/Modal";
import ConfirmDialog from "../../modals/ConfirmDialog/ConfirmDialog";
import { aclAPI } from "../../../utils/api";
import { toErrorString } from "../../../utils/errors";
import { getAclWhenOn, isOwnAddress } from "../../../utils/ruleFields";
import { rulesUsing } from "../../../utils/accessProfiles";
import { isUnfinished } from "../../../utils/operationText";
import AclProfileList from "../AclProfileList";
import AclProfileForm from "../AclProfileForm";
import "./AclManager.css";

const NEW_PROFILE = { uuid: null, name: "", rules: [] };

function AclManager({ onClose, onChange, changes = [], savedCount = 0, draft = null, onDirtyChange, rules = [], rulesKnown = true }) {
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(draft?.error || null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editingProfile, setEditingProfile] = useState(draft); // null | { uuid (null for a new one), name, rules }
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  // Something to confirm first: { onConfirm, onCancel, and the words }
  const [question, setQuestion] = useState(null);

  const fetchProfiles = useCallback(async (options = {}) => {
    // In the background, after a change was saved. If it fails, the list stays.
    const quiet = options.quiet === true;
    if (!quiet) {
      setLoading(true);
      setLoadFailed(false);
    }
    try {
      const res = await aclAPI.getAll();
      setProfiles(res.data?.data?.entries || []);
      setLoadFailed(false);
    } catch (err) {
      if (quiet) return;
      setError(toErrorString(err, "Failed to load access profiles"));
      setLoadFailed(true);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { fetchProfiles(); }, [fetchProfiles]);
  const savedRef = useRef(savedCount);
  useEffect(() => {
    if (savedRef.current === savedCount) return;
    savedRef.current = savedCount;
    fetchProfiles({ quiet: true });
  }, [savedCount, fetchProfiles]);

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
    setEditingProfile(NEW_PROFILE);
    setError(null);
  };

  const openEdit = (profile) => {
    returnToRef.current = `edit-profile-${profile.UUID}`;
    // An edit that isn't saved yet is what the next one starts from
    const planned = changes.find((change) => change.kind === "profile-update" && isUnfinished(change.status) && change.ids[0] === profile.UUID);
    const { name, rules: lines } = planned?.payload?.profile || profile;
    setEditingProfile({ uuid: profile.UUID, name, rules: lines || [] });
    setError(null);
  };

  const showList = () => {
    setDirty(false);
    setEditingProfile(null);
    setError(null);
  };

  const leaveForm = (next) => {
    if (!dirty) {
      next();
      return;
    }
    setQuestion({
      title: "Discard changes?",
      message: "Your changes to this profile haven't been saved.",
      confirmText: "Discard changes",
      cancelText: "Keep editing",
      onConfirm: next,
    });
  };

  // Other lines can lock out the very person who is saving them
  const confirmOwnAddress = (uuid, payload) => {
    const isOwn = rules.some((rule) => getAclWhenOn(rule) === uuid && isOwnAddress(rule));
    const toText = (list) => JSON.stringify((list || []).map(({ access, address }) => [access, address || ""]));
    if (!uuid || !isOwn || toText(payload.rules) === toText(editingProfile.rules)) return true;
    return new Promise((resolve) => {
      setQuestion({
        title: "Save changes",
        warning: "You are using an address with this profile right now.",
        message: "If the new lines don't let you in, you lose access to this page here. The address of the NAS itself still works.",
        confirmText: "Save changes",
        cancelText: "Keep editing",
        variant: "primary",
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  };

  const handleSave = async (uuid, payload) => {
    if (!(await confirmOwnAddress(uuid, payload))) return;
    const result = await onChange({
      kind: uuid ? "profile-update" : "profile-create",
      ids: uuid ? [uuid] : [],
      profile: payload,
    });
    if (!result.success) throw new Error(result.error);
    showList();
  };

  const handleDelete = async (uuid) => {
    const name = profiles.find((profile) => profile.UUID === uuid)?.name || "Access profile";
    const result = await onChange({ kind: "profile-delete", ids: [uuid], names: { [uuid]: name } });
    setError(result.success ? null : result.error);
  };

  const isNew = isEditing && !editingProfile.uuid;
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
        {loadFailed && !isEditing && (
          <Button variant="secondary" onClick={() => { setError(null); fetchProfiles(); }}>
            Try again
          </Button>
        )}

        {isEditing ? (
          <AclProfileForm
            key={editingProfile.uuid || "new"}
            editingProfile={isNew ? "new" : editingProfile}
            isDraft={editingProfile === draft}
            onSave={handleSave}
            onCancel={() => leaveForm(showList)}
            onDirtyChange={setDirty}
            usedBy={isNew ? [] : rulesUsing(rules, editingProfile.uuid)}
            initialName={editingProfile.name || ""}
            initialRules={editingProfile.rules || []}
          />
        ) : loadFailed && profiles.length === 0 ? null : (
          <AclProfileList
            profiles={profiles}
            changes={changes}
            rules={rules}
            rulesKnown={rulesKnown}
            loading={loading}
            onEdit={openEdit}
            onDelete={handleDelete}
            onNew={openNew}
          />
        )}
      </div>

      {question && (
        <ConfirmDialog
          isOpen
          onClose={() => {
            setQuestion(null);
            question.onCancel?.();
          }}
          onConfirm={() => {
            setQuestion(null);
            question.onConfirm();
          }}
          title={question.title}
          warning={question.warning}
          message={question.message}
          confirmText={question.confirmText}
          cancelText={question.cancelText}
          variant={question.variant}
        />
      )}
    </Modal>
  );
}

AclManager.propTypes = {
  onClose: PropTypes.func.isRequired,
  /** Puts a change in the line. Returns { success, error }. */
  onChange: PropTypes.func.isRequired,
  /** The changes of access profiles that are in the line */
  changes: PropTypes.array,
  /** Goes up when a profile was saved, so that the list is loaded again */
  savedCount: PropTypes.number,
  /** What was entered before, for a change that didn't work: { uuid, name, rules, error } */
  draft: PropTypes.object,
  /** Whether the form holds changes that aren't saved */
  onDirtyChange: PropTypes.func,
  rules: PropTypes.array,
  /** False while the list of rules is missing, so nobody can tell which rules use a profile */
  rulesKnown: PropTypes.bool,
};

export default AclManager;
