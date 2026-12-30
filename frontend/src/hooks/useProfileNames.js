import { useState, useEffect, useRef } from "react";
import { aclAPI } from "../utils/api";
import { isProfileChange } from "../utils/operationText";
import { getAclWhenOn } from "../utils/ruleFields";

/**
 * The names of the access profiles, for the list. Without them it says "Access profile".
 *
 * @returns {{profileNames: Object|null, savedProfiles: number}} The names by ID, null until
 *   they are known, and how many times a profile was saved since the page was opened.
 */
export default function useProfileNames({ enabled, rules, changes, version }) {
  const [profileNames, setProfileNames] = useState(null);

  const [savedProfiles, setSavedProfiles] = useState(0);
  const lastProfileRef = useRef(null);
  const lastSavedProfile = changes.filter((change) => change.status === "done" && isProfileChange(change)).pop()?.id;
  useEffect(() => {
    if (!lastSavedProfile || lastProfileRef.current === lastSavedProfile) return;
    lastProfileRef.current = lastSavedProfile;
    setSavedProfiles((count) => count + 1);
  }, [lastSavedProfile]);

  const usesProfiles = rules.some((rule) => getAclWhenOn(rule));
  useEffect(() => {
    if (!enabled || !usesProfiles) return undefined;
    let cancelled = false;
    aclAPI.getAll()
      .then((res) => {
        if (cancelled) return;
        setProfileNames(Object.fromEntries((res?.data?.data?.entries || []).map((p) => [p.UUID, p.name])));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, usesProfiles, version, savedProfiles]);

  return { profileNames, savedProfiles };
}
