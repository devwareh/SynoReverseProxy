import { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { DEFAULT_RULE_FIELDS } from "../utils/constants";
import { toFormErrors } from "../utils/formErrors";
import { fieldsToPayload, getRuleId, isOwnAddress, isSameRule, ruleToFields } from "../utils/ruleFields";

const NO_ERRORS = { fields: {}, messages: [] };
const OWN_ADDRESS_FIELDS = [
  "frontend_fqdn", "frontend_port", "frontend_protocol", "acl", "backend_fqdn", "backend_port", "backend_protocol",
];

/**
 * The form for one rule: what is in it, opening and leaving it, and saving.
 *
 * @param {Object} ruleStore - What useRules returns.
 * @param {Function} ask - Shows a confirmation, see ConfirmDialog.
 * @param {Function} showNotification
 */
export default function useRuleForm(ruleStore, ask, showNotification) {
  const { rules, isSaving, outdatedIds, operationStateByRuleId, getRuleById, validateRule, createRule, updateRule } = ruleStore;

  const [isOpen, setIsOpen] = useState(false);
  const [fields, setFields] = useState(DEFAULT_RULE_FIELDS);
  // The fields as they were loaded. Null when the form starts with unsaved work.
  const [savedFields, setSavedFields] = useState(DEFAULT_RULE_FIELDS);
  const [editingRule, setEditingRule] = useState(null);
  const [copyOf, setCopyOf] = useState(null);
  const [errors, setErrors] = useState(NO_ERRORS);
  const [submitting, setSubmitting] = useState(false);
  const [openingRuleId, setOpeningRuleId] = useState(null);
  // Counts how often a rule was loaded into the form. The form keeps some text of
  // its own, so it has to start afresh each time.
  const [session, setSession] = useState(0);
  const sessionRef = useRef(0);
  const submittingRef = useRef(false);
  const headersInvalidRef = useRef(false);
  const latestOpenRef = useRef(0);

  /** Forget a rule that is still on its way from the NAS. */
  const cancelOpening = useCallback(() => {
    latestOpenRef.current += 1;
    setOpeningRuleId(null);
  }, []);

  const load = useCallback((newFields, { editing = null, copy = null, unsaved = false, error = null } = {}) => {
    setFields(newFields);
    setSavedFields(unsaved ? null : newFields);
    setEditingRule(editing);
    setCopyOf(copy);
    sessionRef.current += 1;
    setSession(sessionRef.current);
    cancelOpening();
    // A check that is still running belongs to the form from before
    submittingRef.current = false;
    setSubmitting(false);
    headersInvalidRef.current = false;
    setErrors(error ? { fields: {}, messages: [error] } : NO_ERRORS);
    setIsOpen(true);
  }, [cancelOpening]);

  const close = useCallback(() => {
    load(DEFAULT_RULE_FIELDS);
    setIsOpen(false);
  }, [load]);

  const clearErrors = useCallback(() => setErrors(NO_ERRORS), []);
  const setHeadersInvalid = (invalid) => { headersInvalidRef.current = invalid; };

  // -- leaving ----------------------------------------------------------------
  const isDirty = isOpen && (savedFields === null || headersInvalidRef.current || !isSameRule(fields, savedFields));
  const isDirtyRef = useRef(false);
  useLayoutEffect(() => { isDirtyRef.current = isDirty; });

  /** Ask before a half-filled form is thrown away. */
  const leave = useCallback((next) => {
    if (!isDirtyRef.current && !headersInvalidRef.current) {
      next();
      return;
    }
    ask({
      title: "Discard changes?",
      message: "What you entered in the form hasn't been saved.",
      confirmText: "Discard changes",
      cancelText: "Keep editing",
      onConfirm: next,
    });
  }, [ask]);

  // When the form closes, the focus goes back to the row or the button that opened it
  const openerRef = useRef(null);
  const openerId = editingRule ? `edit-rule-${editingRule.id}` : "new-rule";
  useEffect(() => {
    if (isOpen) openerRef.current = openerId;
    else if (openerRef.current) {
      const isLost = !document.activeElement || document.activeElement === document.body;
      if (isLost) document.getElementById(openerRef.current)?.focus();
      openerRef.current = null;
    }
  }, [isOpen, openerId]);

  // Beside the form the list is narrower and the cards move. Keep the one in the form in view.
  useEffect(() => {
    if (isOpen && editingRule) {
      document.getElementById(`edit-rule-${editingRule.id}`)?.closest(".rule")?.scrollIntoView?.({ block: "nearest" });
    }
  }, [isOpen, editingRule]);

  // -- opening ----------------------------------------------------------------
  const openNew = useCallback(() => leave(() => load(DEFAULT_RULE_FIELDS)), [leave, load]);

  const listRef = useRef();
  useLayoutEffect(() => { listRef.current = { rules, isSaving, outdatedIds, operationStateByRuleId }; });

  // Two quick clicks on different rules: the last one counts
  const openRule = useCallback(async (ruleId, open) => {
    latestOpenRef.current += 1;
    const request = latestOpenRef.current;
    const list = listRef.current;
    // An edit that isn't saved yet is what the next one starts from
    const planned = list.operationStateByRuleId[ruleId]?.plan?.rule;
    if (planned) {
      open({ ...DEFAULT_RULE_FIELDS, ...planned });
      return;
    }
    // In the middle of a save the NAS may take its time to answer
    const known = list.rules.find((rule) => getRuleId(rule) === ruleId);
    if (list.isSaving && !list.outdatedIds.includes(ruleId) && known) {
      open(ruleToFields(known));
      return;
    }
    setOpeningRuleId(ruleId);
    const result = await getRuleById(ruleId);
    if (request !== latestOpenRef.current) return;
    setOpeningRuleId(null);
    if (result.success && result.data) open(ruleToFields(result.data));
    else showNotification(result.error || "This rule couldn't be opened.", "error");
  }, [getRuleById, showNotification]);

  const edit = useCallback((ruleId) => {
    leave(() => openRule(ruleId, (loaded) => {
      load(loaded, { editing: { id: ruleId, name: loaded.description } });
    }));
  }, [leave, load, openRule]);

  const duplicate = useCallback((ruleId) => {
    leave(() => openRule(ruleId, (loaded) => {
      const name = loaded.description || "Unnamed Rule";
      load({ ...loaded, description: `${name} (Copy)` }, { copy: name });
    }));
  }, [leave, load, openRule]);

  // -- filling in and saving --------------------------------------------------
  // The message beside a field goes as soon as that field changes. The rest stays.
  const change = (newFields) => {
    setFields(newFields);
    const open = Object.entries(errors.fields).filter(([name]) => newFields[name] === fields[name]);
    if (open.length < Object.keys(errors.fields).length) {
      setErrors({ ...errors, fields: Object.fromEntries(open) });
    }
  };

  // Saving can also cut off the address this page came from. Ask only when that part changes.
  const confirmOwnAddressChange = (payload) => {
    const current = editingRule && rules.find((rule) => getRuleId(rule) === editingRule.id);
    if (!current || !isOwnAddress(current)) return true;
    const before = fieldsToPayload(ruleToFields(current));
    if (OWN_ADDRESS_FIELDS.every((name) => before[name] === payload[name])) return true;
    return new Promise((resolve) => {
      ask({
        title: "Save changes",
        warning: "You are using this address right now.",
        message: "If the new settings don't work, you lose access to this page here. The address of the NAS itself still works.",
        confirmText: "Save changes",
        cancelText: "Keep editing",
        variant: "primary",
        onCancel: () => resolve(false),
        onConfirm: () => resolve(true),
      });
    });
  };

  const save = async (isCurrent) => {
    const payload = fieldsToPayload(fields);
    const validation = await validateRule(payload, editingRule?.id);
    // The check asks the NAS. Meanwhile the form may have been cancelled, or another
    // rule loaded into it.
    if (!isCurrent()) return;
    if (!validation.valid) {
      setErrors(toFormErrors(validation));
      return;
    }
    if (!(await confirmOwnAddressChange(payload)) || !isCurrent()) return;

    // From here on the change waits in the line. The row and the corner say how it goes.
    const result = editingRule ? await updateRule(editingRule.id, payload) : await createRule(payload);
    if (!isCurrent()) return;
    if (result.success) close();
    else setErrors({ fields: {}, messages: [result.error] });
  };

  const submit = async (e) => {
    e.preventDefault();
    // A double click would otherwise create the rule twice
    if (submittingRef.current) return;
    const own = sessionRef.current;
    const isCurrent = () => own === sessionRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await save(isCurrent);
    } finally {
      if (isCurrent()) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  return {
    isOpen, isDirty, session, fields, editingRule, copyOf, errors, submitting, openingRuleId,
    load, close, leave, openNew, edit, duplicate, change, submit, cancelOpening, clearErrors, setHeadersInvalid,
  };
}
