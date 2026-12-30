import { useState, useCallback } from "react";

/**
 * Manages the ACL Manager modal visibility and version counter.
 * The version counter is incremented each time the modal closes,
 * allowing dependent components (e.g. RuleForm ACL dropdown) to
 * re-fetch the profile list.
 */
export default function useAclManager() {
  const [showAclManager, setShowAclManager] = useState(false);
  const [aclVersion, setAclVersion] = useState(0);

  const [profileDraft, setProfileDraft] = useState(null);

  /** With a draft, the window opens on the form with what was entered before. */
  const openAclManager = useCallback((draft = null) => {
    setProfileDraft(draft);
    setShowAclManager(true);
  }, []);

  const closeAclManager = useCallback(() => {
    setShowAclManager(false);
    setAclVersion((v) => v + 1);
  }, []);

  return { showAclManager, profileDraft, aclVersion, openAclManager, closeAclManager };
}
