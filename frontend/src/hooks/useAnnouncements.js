import { useState, useEffect, useCallback, useRef } from "react";
import { getOperationMessage } from "../utils/operationText";
import { countRules } from "../utils/ruleList";

/**
 * For screen readers: what the eye sees on the rows and above the list.
 *
 * @param {Object} options
 * @param {Array} options.changes - The line of changes.
 * @param {Array} options.notifications
 * @param {string} options.searchTerm
 * @param {number} options.matchCount - How many rules the search finds.
 * @param {string|null} options.problem - Why there is no list on screen.
 */
export default function useAnnouncements({ changes, notifications, searchTerm, matchCount, problem }) {
  const [announcement, setAnnouncement] = useState("");
  // The same words twice in a row are only read out when the text differs
  const announce = useCallback((text) => setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text)), []);

  const announcedRef = useRef(new Set());
  useEffect(() => {
    changes.forEach((change) => {
      if (change.status !== "done") {
        announcedRef.current.delete(change.id);
      } else if (!announcedRef.current.has(change.id)) {
        announcedRef.current.add(change.id);
        announce(getOperationMessage(change));
      }
    });
  }, [changes, announce]);

  useEffect(() => {
    if (!searchTerm.trim()) return undefined;
    const timer = setTimeout(
      () => announce(matchCount === 0 ? "No rules match your search" : `${countRules(matchCount)} found`),
      600
    );
    return () => clearTimeout(timer);
  }, [searchTerm, matchCount, announce]);

  // Errors announce themselves; the rest needs an element that was there before
  const lastNotification = notifications[notifications.length - 1];
  useEffect(() => {
    if (lastNotification && lastNotification.type !== "error") announce(lastNotification.message);
  }, [lastNotification, announce]);

  useEffect(() => {
    if (problem) announce(problem);
  }, [problem, announce]);

  return { announcement, announce };
}
