import { useState, useEffect, useCallback } from "react";
import { getRuleId } from "../utils/ruleFields";
import { listNames } from "../utils/ruleList";

/** The rules that are ticked. A search may be hiding some of them. */
export default function useSelection(rules, visibleRules) {
  const [selected, setSelected] = useState(() => new Set());

  // A rule can disappear while it is selected, for example when it is deleted in DSM
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(rules.map(getRuleId));
      const kept = [...prev].filter((id) => existing.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [rules]);

  const toggle = useCallback((ruleId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(ruleId)) next.add(ruleId);
      return next;
    });
  }, []);

  /** "Select all" is about the rules on screen. */
  const toggleAll = useCallback(() => {
    setSelected((prev) => {
      const ids = visibleRules.map(getRuleId).filter(Boolean);
      const next = new Set(prev);
      const all = ids.every((id) => prev.has(id));
      ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
      return next;
    });
  }, [visibleRules]);

  const deselect = useCallback((ids) => {
    setSelected((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);

  const visibleIds = visibleRules.map(getRuleId).filter(Boolean);
  const hiddenCount = [...selected].filter((id) => !visibleIds.includes(id)).length;

  /** Name the selected rules for a confirmation, also the hidden ones. */
  const describe = () => {
    const chosen = rules.filter((rule) => selected.has(getRuleId(rule)));
    const names = listNames(chosen.map((rule) => rule.description || "Unnamed Rule"));
    return {
      ids: chosen.map(getRuleId),
      list: hiddenCount > 0 ? `${names}\n\nYour search is hiding ${hiddenCount} of them.` : names,
    };
  };

  return {
    selected,
    hiddenCount,
    areAllVisibleSelected: visibleIds.length > 0 && visibleIds.every((id) => selected.has(id)),
    toggle, toggleAll, deselect, clear, describe,
  };
}
