import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { rulesAPI } from "../utils/api";
import { toErrorString } from "../utils/errors";
import { isActive, isUnfinished } from "../utils/operationText";
import { getRuleId } from "../utils/ruleFields";
import useChanges from "./useChanges";

// After a save, DSM restarts its web server and may not answer for a moment
const LOOK_AGAIN_MS = [0, 2000, 5000, 10000];

const URGENCY = { saving: 4, checking: 4, waiting: 3, failed: 2, done: 1 };

/**
 * Custom hook to manage rules state and operations.
 * @param {Object} [options]
 * @param {boolean} [options.enabled=true] - Load the rules. Pass whether the user
 *   is logged in: the list loads as soon as this turns true and is cleared when it
 *   turns false.
 */
function useRules({ enabled = true } = {}) {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Whether the list itself couldn't be loaded, as opposed to a failed change
  const [loadFailed, setLoadFailed] = useState(false);
  const [requiresFirstLogin, setRequiresFirstLogin] = useState(false);
  // The rules that were saved since the list was loaded
  const [outdatedIds, setOutdatedIds] = useState([]);
  // Several refreshes can run at once and finish in any order. Only the newest
  // one may change the list, or a deleted rule could come back on screen.
  const latestFetchRef = useRef(0);

  const fetchRules = useCallback(async (options = {}) => {
    // A look in the background, for changes made in DSM. If it fails, nothing changes.
    const quiet = options.quiet === true;
    latestFetchRef.current += 1;
    const fetchId = latestFetchRef.current;
    const isLatest = () => fetchId === latestFetchRef.current;
    if (!quiet) setLoading(true);
    if (!quiet) setError(null);
    try {
      const res = await rulesAPI.getAll();
      if (isLatest()) {
        setRules(res.data.data?.entries || []);
        setOutdatedIds([]);
        setLoadFailed(false);
        setRequiresFirstLogin(false);
      }
      return { success: true };
    } catch (err) {
      if (isLatest() && !quiet) {
        setLoadFailed(true);
        setRequiresFirstLogin(err?.response?.data?.detail?.requires_first_login === true);
        setError(toErrorString(err, 'Failed to load rules'));
      }
      return { success: false };
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  const enabledRef = useRef(enabled);
  useEffect(() => { enabledRef.current = enabled; });
  const loadSaved = useCallback(async (latestChanges) => {
    const finished = latestChanges.filter((change) => !isUnfinished(change.status)).flatMap((change) => change.ids);
    setOutdatedIds((prev) => [...prev, ...finished]);
    for (const pause of LOOK_AGAIN_MS) {
      const own = latestFetchRef.current;
      if (pause) await new Promise((resolve) => { setTimeout(resolve, pause); });
      // Another load has started since, or the user has logged out
      if (!enabledRef.current || latestFetchRef.current !== own) return;
      if ((await fetchRules({ quiet: true })).success) return;
    }
  }, [fetchRules]);

  const line = useChanges({ enabled, onSaved: loadSaved });
  const { changes, add, refresh: refreshLine } = line;

  const namesOf = useCallback(
    (ids) => Object.fromEntries(
      rules.filter((rule) => ids.includes(getRuleId(rule))).map((rule) => [getRuleId(rule), rule.description || "Unnamed Rule"])
    ),
    [rules]
  );

  // Each of these only puts the change in the line. The answer says whether it is in there.
  const createRule = useCallback((rule) => add({ kind: "create", rule }), [add]);
  const updateRule = useCallback((id, rule) => add({ kind: "update", ids: [id], rule }), [add]);
  const deleteRules = useCallback((ids) => add({ kind: "delete", ids, names: namesOf(ids) }), [add, namesOf]);
  const setRulesEnabled = useCallback(
    (ids, turnOn) => add({ kind: turnOn ? "turn-on" : "turn-off", ids, names: namesOf(ids) }),
    [add, namesOf]
  );

  // These two only read. The list stays usable meanwhile, and the caller says what went wrong.
  const getRuleById = useCallback(async (id) => {
    try {
      const res = await rulesAPI.getById(id);
      return { success: true, data: res.data.data?.entry };
    } catch (err) {
      return { success: false, error: toErrorString(err) };
    }
  }, []);

  const validateRule = useCallback(async (ruleData, excludeId = null) => {
    try {
      const res = await rulesAPI.validate(ruleData, excludeId);
      return res.data;
    } catch (err) {
      return {
        valid: false,
        errors: [toErrorString(err, 'Validation failed')],
      };
    }
  }, []);

  const exportRules = useCallback(async () => {
    try {
      const res = await rulesAPI.export();
      return { success: true, data: res.data };
    } catch (err) {
      return { success: false, error: toErrorString(err) };
    }
  }, []);

  const importRules = useCallback(async (rulesData) => {
    try {
      const res = await rulesAPI.import(rulesData);
      await refreshLine();
      return { success: true, data: res.data };
    } catch (err) {
      return { success: false, error: toErrorString(err) };
    }
  }, [refreshLine]);

  // What to show on each rule: the most urgent change, if several are about it
  const operationStateByRuleId = useMemo(() => {
    const state = {};
    changes.forEach((change) => {
      change.ids.forEach((id) => {
        const shown = state[id];
        if (!shown || URGENCY[change.status] >= URGENCY[shown.status]) {
          state[id] = { kind: change.kind, status: change.status, operationId: change.id };
        }
        // What the rule will be once the line is empty, for the next change of it
        if (isUnfinished(change.status)) {
          const plan = state[id].plan || shown?.plan || {};
          state[id].plan = {
            ...plan,
            ...(change.kind === "update" && { rule: change.payload?.rule }),
            ...(change.kind === "turn-on" && { enabled: true }),
            ...(change.kind === "turn-off" && { enabled: false }),
            ...(change.kind === "delete" && { isDeleted: true }),
          };
        } else if (shown?.plan) {
          state[id].plan = shown.plan;
        }
      });
    });
    return state;
  }, [changes]);
  const isSaving = changes.some((change) => isActive(change.status));

  useEffect(() => {
    if (enabled) {
      fetchRules();
      return;
    }
    // Logged out: drop what the last user saw, and any answer still on its way
    latestFetchRef.current += 1;
    setRules([]);
    setError(null);
    setLoadFailed(false);
    setRequiresFirstLogin(false);
  }, [enabled, fetchRules]);

  return {
    rules,
    loading,
    error,
    loadFailed,
    requiresFirstLogin,
    fetchRules,
    createRule,
    updateRule,
    deleteRules,
    setRulesEnabled,
    getRuleById,
    validateRule,
    exportRules,
    importRules,
    line,
    isSaving,
    outdatedIds,
    operationStateByRuleId,
  };
}

export default useRules;
