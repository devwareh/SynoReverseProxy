import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, lazy, Suspense, useRef } from "react";
import { FiPlus, FiSearch, FiArrowUp, FiArrowDown, FiChevronDown, FiRefreshCw } from "react-icons/fi";
import useRules from "./hooks/useRules";
import useNotifications from "./hooks/useNotifications";
import { useAuth } from "./contexts/AuthContext";
import { aclAPI, authAPI } from "./utils/api";
import { DEFAULT_RULE_FIELDS } from "./utils/constants";
import { toFormErrors } from "./utils/formErrors";
import { getOperationMessage, isProfileChange } from "./utils/operationText";
import { keepFocus } from "./utils/focus";
import { fieldsToPayload, getAclWhenOn, getRuleId, isOwnAddress, isSameRule, ruleToFields } from "./utils/ruleFields";
import { toErrorString } from "./utils/errors";
import { closeTopModal, isAnyModalOpen } from "./components/modals/Modal/Modal";
import { Header, Container, Toolbar, Footer } from "./components/layout";
import { Button, Checkbox, Menu, SkipLink, Select, ViewSwitch } from "./components/common";
import { RuleGrid } from "./components/rules";
import { ToastContainer } from "./components/notifications";
import { OperationsPanel } from "./components/operations";
import { EmptyState, LoadingState } from "./components/empty-states";
import Notification from "./components/notifications/Notification/Notification";
import Login from "./components/auth/Login/Login";
import Setup from "./components/auth/Setup/Setup";
import ConfirmDialog from "./components/modals/ConfirmDialog/ConfirmDialog";
import ChangePassword from "./components/auth/ChangePassword/ChangePassword";
import FirstLoginModal from "./components/auth/FirstLoginModal/FirstLoginModal";
import useAclManager from "./hooks/useAclManager";
import useLeaveGuard from "./hooks/useLeaveGuard";
import useSavedChoice from "./hooks/useSavedChoice";
import useMediaQuery from "./hooks/useMediaQuery";
import useKeyboardShortcuts from "./hooks/useKeyboardShortcuts";
import "./App.css";

// Lazy load heavy components for code splitting
const RuleForm = lazy(() => import("./components/forms/RuleForm/RuleForm"));
const AclManager = lazy(() => import("./components/acl/AclManager/AclManager"));

const RULE_VIEWS = ["list", "cards"];
const NO_FORM_ERRORS = { fields: {}, messages: [] };

// How long the list may be out of date before a look at the page loads it again
const REFRESH_AFTER_MS = 30000;

const addressOf = (end) =>
  `${end?.protocol === 0 ? "http" : "https"}://${end?.fqdn || ""}${end?.port ? `:${end.port}` : ""}`.toLowerCase();

const countRules = (count) => `${count} ${count === 1 ? "rule" : "rules"}`;

function App() {
  // Authentication
  const { isAuthenticated, loading: authLoading, user, logout, setupRequired, authDisabled, checkSetupAndAuth } = useAuth();
  // Use custom hooks
  const {
    rules,
    loading,
    error: rulesError,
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
    operationStateByRuleId,
  } = useRules({ enabled: isAuthenticated });
  const { changes, hold, retry: retryChange, remove: removeChange } = line;

  const { notifications, showNotification, removeNotification } = useNotifications();

  // Local state
  const [editingRule, setEditingRule] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState("description"); // Options: "description", "frontend", "backend"
  const [sortOrder, setSortOrder] = useState("asc"); // Options: "asc", "desc"
  const [showForm, setShowForm] = useState(false);
  const [fields, setFields] = useState(DEFAULT_RULE_FIELDS);
  // Counts how often a rule was loaded into the form. The form keeps some text of
  // its own, so it has to start afresh each time.
  const [formSession, setFormSession] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // The fields as they were loaded. Null when the form starts with unsaved work.
  const [savedFields, setSavedFields] = useState(DEFAULT_RULE_FIELDS);
  const [copyOf, setCopyOf] = useState(null);
  const [formErrors, setFormErrors] = useState(NO_FORM_ERRORS);
  const headersInvalidRef = useRef(false);
  const formSessionRef = useRef(0);
  const latestOpenRef = useRef(0);
  const [openingRuleId, setOpeningRuleId] = useState(null);
  const startFormSession = useCallback(() => {
    formSessionRef.current += 1;
    // A rule that is still on its way must not replace this form
    latestOpenRef.current += 1;
    setOpeningRuleId(null);
    setFormSession(formSessionRef.current);
    // A check that is still running belongs to the form from before
    submittingRef.current = false;
    setSubmitting(false);
    headersInvalidRef.current = false;
    setFormErrors(NO_FORM_ERRORS);
  }, []);
  const importInputRef = useRef(null);
  const [selectedRules, setSelectedRules] = useState(new Set());
  const [showFirstLogin, setShowFirstLogin] = useState(false);
  const [isReauth, setIsReauth] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState(null);
  const [firstLoginLoading, setFirstLoginLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { showAclManager, profileDraft, aclVersion, openAclManager, closeAclManager } = useAclManager();

  // Stays on screen until the user has logged out, for example by changing the password
  const defaultLoginNoticeRef = useRef(null);

  const loadForm = useCallback((newFields, { editing = null, copy = null, unsaved = false } = {}) => {
    setFields(newFields);
    setSavedFields(unsaved ? null : newFields);
    setEditingRule(editing);
    setCopyOf(copy);
    startFormSession();
    setShowForm(true);
  }, [startFormSession]);

  const resetForm = useCallback(() => {
    loadForm(DEFAULT_RULE_FIELDS);
    setShowForm(false);
  }, [loadForm]);

  // Ask before a half-filled form is thrown away
  const isFormDirty =
    showForm && (savedFields === null || headersInvalidRef.current || !isSameRule(fields, savedFields));
  const isFormDirtyRef = useRef(false);
  useLayoutEffect(() => {
    isFormDirtyRef.current = isFormDirty;
  });
  const leaveForm = useCallback((next) => {
    if (!isFormDirtyRef.current && !headersInvalidRef.current) {
      next();
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: "Discard changes?",
      message: "What you entered in the form hasn't been saved.",
      confirmText: "Discard changes",
      cancelText: "Keep editing",
      onConfirm: () => {
        setConfirmDialog(null);
        next();
      },
    });
  }, []);

  // When the form closes, the focus goes back to the row or the button that opened it
  const openerRef = useRef(null);
  const openerId = editingRule ? `edit-rule-${editingRule.id}` : "new-rule";
  useEffect(() => {
    if (showForm) openerRef.current = openerId;
    else if (openerRef.current) {
      const isLost = !document.activeElement || document.activeElement === document.body;
      if (isLost) document.getElementById(openerRef.current)?.focus();
      openerRef.current = null;
    }
  }, [showForm, openerId]);

  // Beside the form the list is narrower and the cards move. Keep the one in the form in view.
  useEffect(() => {
    if (showForm && editingRule) {
      document.getElementById(`edit-rule-${editingRule.id}`)?.closest(".rule")?.scrollIntoView?.({ block: "nearest" });
    }
  }, [showForm, editingRule]);

  // Prevents duplicate probe calls while one is already in-flight
  const authProbeInProgress = useRef(false);

  // Mirrors showFirstLogin state for reads inside useCallback without triggering re-creation.
  // useLayoutEffect (not useEffect) ensures the ref is updated synchronously during the
  // render commit, so probeAuthentication always sees the current value regardless of
  // how future effects in this component are ordered.
  const showFirstLoginRef = useRef(false);
  useLayoutEffect(() => { showFirstLoginRef.current = showFirstLogin; }, [showFirstLogin]);

  // Guards against setState calls after the component unmounts
  const isMountedRef = useRef(true);
  useEffect(() => () => { isMountedRef.current = false; }, []);

  // Probe the NAS without an OTP to detect whether 2FA is required.
  // Synology error 403/406 → backend returns requires_otp:true → show popup.
  // Any other success → non-2FA account silently authenticated, no popup needed.
  const probeAuthentication = useCallback(async (reauth = false) => {
    if (authProbeInProgress.current || showFirstLoginRef.current) return;
    authProbeInProgress.current = true;
    if (reauth) setIsReauth(true);
    try {
      // Pass null as OTP sentinel — succeeds immediately for non-2FA accounts
      const res = await authAPI.firstLogin(null);
      if (res.data.success && isMountedRef.current) {
        showNotification("Connected to your NAS.", "success");
        setIsReauth(false);
        await fetchRules();
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      const detail = err.response?.data?.detail || {};
      if (detail.requires_otp === true) {
        // Synology confirmed 2FA is required (error 403 or 406) — show the OTP popup
        setShowFirstLogin(true);
      } else {
        setIsReauth(false);
        // Invalid credentials, IP blocked, account disabled, etc.
        showNotification(detail.message || "Authentication failed. Please check your configuration.", "error");
      }
    } finally {
      authProbeInProgress.current = false;
    }
  }, [showNotification, fetchRules]);

  // When the rules fetch fails with a device token rejection, trigger the NAS probe for re-auth
  useEffect(() => {
    if (requiresFirstLogin) {
      probeAuthentication(true);
    }
  }, [requiresFirstLogin, probeAuthentication]);

  // A save or a delete can also be the first to find out that the NAS login has ended
  useEffect(() => {
    const handleLost = () => probeAuthentication(true);
    window.addEventListener("nas:login-required", handleLost);
    return () => window.removeEventListener("nas:login-required", handleLost);
  }, [probeAuthentication]);
  // It can also end while a change waits. The server goes on by itself after the login.
  const needsLogin = isAuthenticated && hold?.reason === "login";
  useEffect(() => {
    if (needsLogin) probeAuthentication(true);
  }, [needsLogin, probeAuthentication]);

  const [profileNames, setProfileNames] = useState(null);

  // Filter and sort rules based on search and sort settings
  const filteredRules = useMemo(() => {
    // Filter first
    let filtered = rules;
    if (searchTerm && searchTerm.trim() !== "") {
      const term = searchTerm.toLowerCase().trim();
      filtered = rules.filter(
        (rule) => {
          const matchesDescription = rule.description && rule.description.toLowerCase().includes(term);
          const matchesFrontend = rule.frontend?.fqdn && rule.frontend.fqdn.toLowerCase().includes(term);
          const matchesBackend = rule.backend?.fqdn && rule.backend.fqdn.toLowerCase().includes(term);
          const matchesFrontendPort = rule.frontend?.port && rule.frontend.port.toString().includes(term);
          const matchesBackendPort = rule.backend?.port && rule.backend.port.toString().includes(term);
          // The words that the row shows, such as "off" or the name of an access profile
          const matchesSetting = term.length > 2 && [
            rule.enabled === false && "off",
            rule.frontend?.https?.hsts && "hsts",
            rule.enabled !== false && rule.frontend?.protocol === 0 && "not encrypted",
            profileNames?.[getAclWhenOn(rule)]?.toLowerCase(),
          ].some((word) => word && word.includes(term));
          // A whole address, as copied from the list or a browser
          const matchesAddress = [rule.frontend, rule.backend].some((end) => addressOf(end).includes(term.replace(/\/$/, "")));
          return (
            matchesDescription || matchesFrontend || matchesBackend || matchesFrontendPort || matchesBackendPort ||
            matchesAddress || matchesSetting
          );
        }
      );
    }

    // Then sort
    const sorted = [...filtered].sort((a, b) => {
      let aValue = "";
      let bValue = "";

      switch (sortBy) {
        case "description":
          aValue = (a.description || "").toLowerCase();
          bValue = (b.description || "").toLowerCase();
          break;
        case "frontend":
          aValue = (a.frontend?.fqdn || "").toLowerCase();
          bValue = (b.frontend?.fqdn || "").toLowerCase();
          break;
        case "backend":
          aValue = (a.backend?.fqdn || "").toLowerCase();
          bValue = (b.backend?.fqdn || "").toLowerCase();
          break;
        default:
          return 0;
      }

      const direction = sortOrder === "asc" ? 1 : -1;
      if (aValue !== bValue) return aValue < bValue ? -direction : direction;
      // Many services share a host such as localhost, so the port decides next
      const portOf = (rule) => (sortBy === "description" ? 0 : rule[sortBy]?.port || 0);
      return (portOf(a) - portOf(b)) * direction;
    });

    return sorted;
  }, [rules, searchTerm, sortBy, sortOrder, profileNames]);

  // A rule can disappear while it is selected, for example when it is deleted in DSM
  useEffect(() => {
    setSelectedRules((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(rules.map(getRuleId));
      const kept = [...prev].filter((id) => existing.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [rules]);

  const confirmDialogRef = useRef(null);
  useLayoutEffect(() => { confirmDialogRef.current = confirmDialog; });

  // A window that opens while a rule is still on its way: the form must not open behind it
  const hasWindow = Boolean(confirmDialog) || showAclManager || showChangePassword;
  useEffect(() => {
    if (!hasWindow) return;
    latestOpenRef.current += 1;
    setOpeningRuleId(null);
  }, [hasWindow]);

  // A login can run out while a form is half filled. Keep the form for the same user,
  // but leave nothing of one user's work on screen for another one.
  const lastUserRef = useRef(null);
  useEffect(() => {
    if (isAuthenticated) {
      if (lastUserRef.current !== null && lastUserRef.current !== user) {
        resetForm();
        setSearchTerm("");
      }
      lastUserRef.current = user;
      // "Please log in" has been answered
      setFormErrors(NO_FORM_ERRORS);
      return;
    }
    // A save may be waiting for the answer
    confirmDialogRef.current?.onCancel?.();
    removeNotification(defaultLoginNoticeRef.current);
    setConfirmDialog(null);
    closeAclManager();
    setShowChangePassword(false);
    setShowFirstLogin(false);
    setOtpCode("");
    setIsReauth(false);
  }, [isAuthenticated, user, resetForm, removeNotification, closeAclManager]);

  // Counts the access profiles that were saved, so that their names are loaded again
  const [savedProfiles, setSavedProfiles] = useState(0);
  const lastProfileRef = useRef(null);
  const lastSavedProfile = changes.filter((change) => change.status === "done" && isProfileChange(change)).pop()?.id;
  useEffect(() => {
    if (!lastSavedProfile || lastProfileRef.current === lastSavedProfile) return;
    lastProfileRef.current = lastSavedProfile;
    setSavedProfiles((count) => count + 1);
  }, [lastSavedProfile]);

  // The names of the access profiles, for the list. Without them it says "Access profile".
  const usesProfiles = rules.some((rule) => getAclWhenOn(rule));
  useEffect(() => {
    if (!isAuthenticated || !usesProfiles) return undefined;
    let cancelled = false;
    aclAPI.getAll()
      .then((res) => {
        if (cancelled) return;
        setProfileNames(Object.fromEntries((res?.data?.data?.entries || []).map((p) => [p.UUID, p.name])));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isAuthenticated, usesProfiles, aclVersion, savedProfiles]);

  // Rules can also change in DSM. Look again when the user comes back to the page.
  const lastLoadRef = useRef(0);
  useEffect(() => { lastLoadRef.current = Date.now(); }, [rules]);
  useEffect(() => {
    if (!isAuthenticated || requiresFirstLogin || loading) return undefined;
    const refresh = () => {
      if (document.visibilityState === "hidden" || Date.now() - lastLoadRef.current < REFRESH_AFTER_MS) return;
      lastLoadRef.current = Date.now();
      fetchRules({ quiet: true });
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [isAuthenticated, requiresFirstLogin, loading, fetchRules]);

  // For screen readers: what the eye sees on the rows and above the list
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
  const isSearching = searchTerm.trim() !== "";
  const matchCount = filteredRules.length;
  useEffect(() => {
    if (!isSearching) return undefined;
    const timer = setTimeout(
      () => announce(matchCount === 0 ? "No rules match your search" : `${countRules(matchCount)} found`),
      600
    );
    return () => clearTimeout(timer);
  }, [isSearching, searchTerm, matchCount, announce]);
  // Errors announce themselves; the rest needs an element that was there before
  const lastNotification = notifications[notifications.length - 1];
  useEffect(() => {
    if (lastNotification && lastNotification.type !== "error") announce(lastNotification.message);
  }, [lastNotification, announce]);

  // Handlers
  const handleFirstLogin = async () => {
    setFirstLoginLoading(true);
    setOtpError(null);
    try {
      const payload = otpCode.trim() ? { otp_code: otpCode.trim() } : {};
      const res = await authAPI.firstLogin(payload.otp_code);
      if (res.data.success) {
        showNotification("Connected to your NAS.", "success");
        setShowFirstLogin(false);
        setOtpCode("");
        setIsReauth(false);
        await fetchRules();
      }
    } catch (err) {
      setOtpError(toErrorString(err, "The NAS didn't accept this code."));
    } finally {
      setFirstLoginLoading(false);
    }
  };

  const openNewForm = useCallback(
    () => leaveForm(() => loadForm(DEFAULT_RULE_FIELDS)),
    [leaveForm, loadForm]
  );

  // The message beside a field goes as soon as that field changes. The rest stays.
  const handleFieldsChange = (newFields) => {
    setFields(newFields);
    const open = Object.entries(formErrors.fields).filter(([name]) => newFields[name] === fields[name]);
    if (open.length < Object.keys(formErrors.fields).length) {
      setFormErrors({ ...formErrors, fields: Object.fromEntries(open) });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // A double click would otherwise create the rule twice
    if (submittingRef.current) return;
    const session = formSessionRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await submitRule(fieldsToPayload(fields));
    } finally {
      if (session === formSessionRef.current) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const submitRule = async (payload) => {
    const session = formSessionRef.current;
    const validation = await validateRule(payload, editingRule?.id);
    // The check asks the NAS. Meanwhile the form may have been cancelled, or another
    // rule loaded into it.
    if (session !== formSessionRef.current) return;
    if (!validation.valid) {
      setFormErrors(toFormErrors(validation));
      return;
    }

    if (!(await confirmOwnAddressChange(payload))) return;
    if (session !== formSessionRef.current) return;

    // From here on the change waits in the line. The row and the corner say how it goes.
    const result = editingRule ? await updateRule(editingRule.id, payload) : await createRule(payload);
    if (session !== formSessionRef.current) return;
    if (result.success) resetForm();
    else setFormErrors({ fields: {}, messages: [result.error] });
  };

  // Saving can also cut off the address this page came from. Ask only when that part changes.
  const confirmOwnAddressChange = (payload) => {
    const current = editingRule && rules.find((rule) => getRuleId(rule) === editingRule.id);
    if (!current || !isOwnAddress(current)) return true;
    const before = fieldsToPayload(ruleToFields(current));
    const cutsOff = ["frontend_fqdn", "frontend_port", "frontend_protocol", "acl", "backend_fqdn", "backend_port", "backend_protocol"]
      .some((name) => before[name] !== payload[name]);
    if (!cutsOff) return true;
    return new Promise((resolve) => {
      setConfirmDialog({
        isOpen: true,
        title: "Save changes",
        warning: "You are using this address right now.",
        message: "If the new settings don't work, you lose access to this page here. The address of the NAS itself still works.",
        confirmText: "Save changes",
        cancelText: "Keep editing",
        variant: "primary",
        onCancel: () => resolve(false),
        onConfirm: () => {
          setConfirmDialog(null);
          resolve(true);
        },
      });
    });
  };

  const rulesRef = useRef(rules);
  const planRef = useRef({ byId: {}, isSaving: false });
  useLayoutEffect(() => {
    rulesRef.current = rules;
    planRef.current = { byId: operationStateByRuleId, isSaving };
  });

  // Two quick clicks on different rules: the last one counts
  const openRule = useCallback(async (ruleId, open) => {
    latestOpenRef.current += 1;
    const request = latestOpenRef.current;
    // An edit that isn't saved yet is what the next one starts from
    const planned = planRef.current.byId[ruleId]?.plan?.rule;
    const known = rulesRef.current.find((rule) => getRuleId(rule) === ruleId);
    if (planned) {
      open({ ...DEFAULT_RULE_FIELDS, ...planned });
      return;
    }
    // In the middle of a save the NAS may take its time to answer
    if (planRef.current.isSaving && known) {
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

  const handleEdit = useCallback((ruleId) => {
    leaveForm(() => openRule(ruleId, (loaded) => {
      loadForm(loaded, { editing: { id: ruleId, name: loaded.description } });
    }));
  }, [leaveForm, loadForm, openRule]);

  const handleDuplicate = useCallback((ruleId) => {
    leaveForm(() => openRule(ruleId, (loaded) => {
      const name = loaded.description || "Unnamed Rule";
      loadForm({ ...loaded, description: `${name} (Copy)` }, { copy: name });
    }));
  }, [leaveForm, loadForm, openRule]);

  // Bring back what was entered: the NAS refused it, or it still waits and isn't right yet
  const handleEditChange = useCallback((change) => {
    leaveForm(async () => {
      const removed = await removeChange(change.id);
      if (!removed.success) {
        showNotification(removed.error, "error");
        return;
      }
      if (isProfileChange(change)) {
        openAclManager({ uuid: change.ids[0] || null, ...change.payload.profile, error: change.error });
        return;
      }
      const { rule } = change.payload;
      const id = change.ids[0];
      loadForm({ ...DEFAULT_RULE_FIELDS, ...rule }, {
        editing: id ? { id, name: rule.description } : null,
        unsaved: true,
      });
      if (change.error) setFormErrors({ fields: {}, messages: [change.error] });
    });
  }, [leaveForm, loadForm, openAclManager, removeChange, showNotification]);

  // These take the button that was pressed away with them
  const tell = useCallback(async (request) => {
    const result = await request;
    if (!result.success) showNotification(result.error, "error");
    keepFocus();
  }, [showNotification]);
  const handleRetryChange = useCallback((id) => tell(retryChange(id)), [retryChange, tell]);
  const handleDismissChange = useCallback((id) => tell(removeChange(id)), [removeChange, tell]);
  const handleCloseNotification = useCallback((id) => {
    const isInUse = document.activeElement?.closest?.(".toast");
    removeNotification(id);
    if (isInUse) keepFocus();
  }, [removeNotification]);

  // Turning off or deleting the address this page came from locks the user out
  const warnAboutOwnAddress = useCallback((ids) => {
    const isOwn = rulesRef.current.some((rule) => ids.includes(getRuleId(rule)) && isOwnAddress(rule));
    return isOwn
      ? "You are using this address right now. You will lose access to this page. The address of the NAS itself still works."
      : undefined;
  }, []);

  const editingId = editingRule?.id;
  const handleDelete = useCallback((ruleId, description) => {
    const rule = rulesRef.current.find((item) => getRuleId(item) === ruleId);
    setConfirmDialog({
      isOpen: true,
      title: "Delete rule",
      message:
        `"${description}" (${addressOf(rule?.frontend)}) will be removed from your NAS. This cannot be undone.`,
      warning: warnAboutOwnAddress([ruleId]),
      confirmText: "Delete rule",
      onConfirm: async () => {
        setConfirmDialog(null);
        const result = await deleteRules([ruleId]);
        if (result.success) {
          if (ruleId === editingId) resetForm();
          setSelectedRules((prev) => new Set([...prev].filter((id) => id !== ruleId)));
        } else {
          showNotification(result.error, "error");
        }
      },
    });
  }, [deleteRules, editingId, resetForm, showNotification, warnAboutOwnAddress]);

  // Name the selected rules in a confirmation, also the ones a search is hiding
  const describeSelection = () => {
    const selected = rules.filter((rule) => selectedRules.has(getRuleId(rule)));
    const visible = new Set(filteredRules.map(getRuleId));
    const names = selected.map((rule) => rule.description || "Unnamed Rule");
    const hiddenCount = selected.filter((rule) => !visible.has(getRuleId(rule))).length;
    const lines = names.slice(0, 5);
    if (names.length > 5) lines.push(`and ${names.length - 5} more`);
    if (hiddenCount > 0) lines.push("", `Your search is hiding ${hiddenCount} of them.`);
    return { ids: selected.map(getRuleId), list: lines.join("\n"), hiddenCount };
  };

  const handleBulkDelete = () => {
    const { ids: selectedArray, list } = describeSelection();
    if (selectedArray.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Delete ${countRules(selectedArray.length)}`,
      message: `${list}\n\nThis cannot be undone.`,
      warning: warnAboutOwnAddress(selectedArray),
      confirmText: `Delete ${countRules(selectedArray.length)}`,
      onConfirm: async () => {
        setConfirmDialog(null);
        const result = await deleteRules(selectedArray);
        if (result.success) {
          if (selectedArray.includes(editingId)) resetForm();
          setSelectedRules(new Set());
          keepFocus();
        } else {
          showNotification(result.error, "error");
        }
      },
    });
  };

  const switchRules = useCallback(async (ids, turnOn) => {
    const result = await setRulesEnabled(ids, turnOn);
    if (result.success) {
      // Another selection that the user is still making stays
      setSelectedRules((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
      keepFocus();
    } else {
      showNotification(result.error, "error");
    }
  }, [setRulesEnabled, showNotification]);

  const confirmTurnOff = useCallback((ids, list) => {
    const action = ids.length === 1 ? "Turn off rule" : `Turn off ${countRules(ids.length)}`;
    setConfirmDialog({
      isOpen: true,
      title: action,
      confirmText: action,
      variant: "primary",
      message: `${list}\n\nVisitors are refused until you turn ${ids.length === 1 ? "it" : "them"} back on. All settings stay on the NAS.`,
      warning: warnAboutOwnAddress(ids),
      onConfirm: () => {
        setConfirmDialog(null);
        switchRules(ids, false);
      },
    });
  }, [switchRules, warnAboutOwnAddress]);

  const handleToggleRule = useCallback((ruleId, turnOn, description) => {
    if (turnOn) {
      switchRules([ruleId], true);
    } else {
      confirmTurnOff([ruleId], description);
    }
  }, [confirmTurnOff, switchRules]);

  const handleBulkSwitch = (turnOn) => {
    const { ids, list, hiddenCount } = describeSelection();
    if (ids.length === 0) return;
    if (turnOn && hiddenCount === 0) {
      switchRules(ids, true);
    } else if (turnOn) {
      // Turning on publishes an address, so nothing goes on unseen
      setConfirmDialog({
        isOpen: true,
        title: `Turn on ${countRules(ids.length)}`,
        message: list,
        confirmText: `Turn on ${countRules(ids.length)}`,
        variant: "primary",
        onConfirm: () => {
          setConfirmDialog(null);
          switchRules(ids, true);
        },
      });
    } else {
      confirmTurnOff(ids, list);
    }
  };

  const handleExport = async () => {
    const result = await exportRules();
    if (result.success) {
      const dataStr = JSON.stringify(result.data, null, 2);
      const dataBlob = new Blob([dataStr], { type: "application/json" });
      const url = URL.createObjectURL(dataBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `reverse-proxy-rules-${new Date().toISOString().split("T")[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      // Safari reads the file a moment later
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showNotification(`Exported ${countRules(result.data.count)}.`, "success");
    } else {
      showNotification(result.error, "error");
    }
  };

  const runImport = async (importedRules) => {
    const result = await importRules(importedRules);
    if (!result.success) {
      showNotification(`The import stopped: ${result.error}`, "error");
      return;
    }
    // How the rules in the line are doing shows in the corner. This is about the others.
    const { queued = 0, failed = 0, skipped = 0, errors = [], skipped_rules: skippedRules = [] } = result.data;
    if (skipped === 0 && failed === 0) return;
    const lines = [queued > 0 ? `${countRules(queued)} will be added.` : "No rules to add."];
    if (skipped > 0) {
      const names = skippedRules.slice(0, 5).map(({ rule }) => rule).join(", ");
      lines.push(`${skipped} skipped, because the address is already in use${names ? `: ${names}` : ""}${skipped > 5 && names ? " and more" : ""}.`);
    }
    if (failed > 0) lines.push(`${failed} can't be imported.`);
    errors.forEach(({ rule, error }) => lines.push(`${rule}: ${error}`.replace(/\bFQDN\b/g, "host")));
    // Whatever needs reading stays until it is closed
    showNotification(lines.join("\n"), failed > 0 ? "error" : "success", 0);
  };

  const handleImport = async (event) => {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;

    let importedRules = null;
    try {
      const importData = JSON.parse(await file.text());
      importedRules = Array.isArray(importData) ? importData : importData?.rules;
    } catch {
      // Not JSON; the message below covers it
    }
    input.value = "";

    if (!Array.isArray(importedRules) || importedRules.length === 0) {
      showNotification(`"${file.name}" holds no rules. Choose a .json file made with Export.`, "error");
      return;
    }

    const names = importedRules.map((rule) => rule?.description || "Unnamed Rule");
    const list = names.slice(0, 5).join("\n") + (names.length > 5 ? `\nand ${names.length - 5} more` : "");
    setConfirmDialog({
      isOpen: true,
      title: `Import ${countRules(names.length)}`,
      message: `${list}\n\nThey go live on your NAS one after another. Rules whose address is already in use are skipped.`,
      confirmText: `Import ${countRules(names.length)}`,
      variant: "primary",
      onConfirm: () => {
        setConfirmDialog(null);
        runImport(importedRules);
      },
    });
  };

  const toggleRuleSelection = useCallback((ruleId) => {
    setSelectedRules((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(ruleId)) {
        newSet.delete(ruleId);
      } else {
        newSet.add(ruleId);
      }
      return newSet;
    });
  }, []);

  // "Select all" is about the rules on screen; a search may be hiding selected ones
  const visibleIds = filteredRules.map(getRuleId).filter(Boolean);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedRules.has(id));

  const toggleSelectAll = useCallback(() => {
    setSelectedRules((prev) => {
      const ids = filteredRules.map(getRuleId).filter(Boolean);
      const next = new Set(prev);
      const all = ids.every((id) => prev.has(id));
      ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
      return next;
    });
  }, [filteredRules]);

  // The buttons for the selection go away, and one of them may have the focus
  const clearSelection = () => {
    setSelectedRules(new Set());
    document.getElementById("rules-heading")?.focus();
  };

  const clearSearch = () => {
    setSearchTerm("");
    document.querySelector(".search-input")?.focus();
  };

  // Clicking the active column reverses it; another column starts ascending.
  const handleSort = useCallback((column) => {
    if (column === sortBy) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortBy(column);
      setSortOrder("asc");
    }
  }, [sortBy, sortOrder]);

  const profileChanges = useMemo(() => changes.filter(isProfileChange), [changes]);
  const hasDockContent = changes.length > 0 || notifications.length > 0;
  const hiddenSelectedCount = [...selectedRules].filter((id) => !visibleIds.includes(id)).length;
  const chooseImportFile = () => importInputRef.current?.click();

  // Nothing to list, and not because the list is empty
  const cannotShowRules = !loading && rules.length === 0 && (loadFailed || requiresFirstLogin);
  // With no rules, the page itself offers what can be done
  const hasToolbar = loading || rules.length > 0;

  const emptyTitle = requiresFirstLogin ? "Not connected to your NAS" : "Your rules couldn't be loaded";
  const emptyMessage = rulesError || "They are still on the NAS.";
  useEffect(() => {
    if (cannotShowRules) announce(`${emptyTitle}. ${emptyMessage}`);
  }, [cannotShowRules, emptyTitle, emptyMessage, announce]);

  const reload = async () => {
    const result = await fetchRules();
    if (result?.success) announce("The rules are up to date.");
    keepFocus();
  };

  // Keyboard shortcuts
  useKeyboardShortcuts({
    'ctrl+k': (e) => {
      if (isAnyModalOpen()) return;
      e.preventDefault();
      // Focus search input
      const searchInput = document.querySelector('.search-input');
      if (searchInput) searchInput.focus();
    },
    // Browsers keep Ctrl+N and Cmd+N for themselves, so this is a plain letter
    'n': (e) => {
      if (isAnyModalOpen() || showForm || !isAuthenticated) return;
      e.preventDefault();
      openNewForm();
    },
    'Escape': (e) => {
      if (e.target?.matches?.('.search-input')) return;
      // An open modal closes itself; the form behind it must stay
      if (showForm && !isAnyModalOpen()) leaveForm(resetForm);
    },
  }, [showForm, isAuthenticated]);

  const [isProfileDirty, setIsProfileDirty] = useState(false);
  useLeaveGuard({
    isOpen: isAuthenticated && (showForm || hasWindow || showFirstLogin),
    isDirty: isFormDirty || isProfileDirty,
    onBack: () => {
      if (!closeTopModal() && showForm) leaveForm(resetForm);
    },
  });

  const [view, setView] = useSavedChoice("rules-view", RULE_VIEWS);

  // On a phone the first rule matters more than two buttons that are rarely used
  const isPhone = useMediaQuery("(max-width: 699px)");

  const handleLogout = () => {
    resetForm();
    setSearchTerm("");
    logout();
  };

  // Handle logout event from API interceptor
  const [sessionEnded, setSessionEnded] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    setSessionEnded(false);
    setPasswordChanged(false);
  }, [isAuthenticated]);
  // The server ends every session when the password changes
  const handlePasswordChanged = () => {
    setShowChangePassword(false);
    setPasswordChanged(true);
    logout();
  };
  useEffect(() => {
    const handleExpired = () => {
      setSessionEnded(true);
      logout();
    };
    window.addEventListener('auth:logout', handleExpired);
    return () => window.removeEventListener('auth:logout', handleExpired);
  }, [logout]);

  // Show login if not authenticated
  if (authLoading) {
    return (
      <div className="app-boot">
        <LoadingState message="Loading" />
      </div>
    );
  }

  // Show setup page if required
  if (setupRequired) {
    return (
      <>
        <SkipLink />
        <Setup onComplete={() => checkSetupAndAuth()} />
      </>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <SkipLink />
        <Login
          notice={
            passwordChanged
              ? "Password changed. Log in with the new one."
              : sessionEnded
              ? `Your session ended.${isFormDirty ? " The rule you were working on is kept." : ""} Log in to continue.`
              : null
          }
          onDefaultLogin={() => {
            defaultLoginNoticeRef.current = showNotification(
              "This app still uses the login admin / admin, which anyone can guess. Please change the password now.",
              "error",
              0,
              { label: "Change password", onSelect: () => setShowChangePassword(true) }
            );
          }}
        />
      </>
    );
  }

  return (
    <>
      <SkipLink targetId="main-content" />
      <Container>
        <Header
          title="Synology Reverse Proxy Manager"
          rightActions={
            <Menu
              label={user || "Menu"}
              ariaLabel={user ? `Logged in as ${user}. Open menu` : "Open menu"}
              icon={<FiChevronDown />}
              items={[
                { label: "Access profiles", onSelect: () => openAclManager() },
                ...(isPhone && !cannotShowRules
                  ? [
                      { label: "Import rules", onSelect: chooseImportFile },
                      ...(rules.length > 0 ? [{ label: "Export rules", onSelect: handleExport }] : []),
                    ]
                  : []),
                ...(authDisabled
                  ? []
                  : [
                      { label: "Change password", onSelect: () => setShowChangePassword(true) },
                      { label: "Log out", onSelect: () => leaveForm(handleLogout) },
                    ]),
              ]}
            />
          }
        />

        <main id="main-content" className={`workspace ${showForm ? "workspace-editing" : ""}`.trim()}>
          <div className={hasDockContent ? "workspace-list workspace-list-docked" : "workspace-list"}>
            {hasToolbar && (
              <Toolbar
                className={selectedRules.size > 0 ? "toolbar-selecting" : ""}
                left={
                  <div className="search-box">
                    <FiSearch className="search-icon" aria-hidden="true" />
                    <input
                      type="search"
                      placeholder={isPhone ? "Search rules" : "Search name, host or port"}
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="search-input"
                      aria-label="Search rules"
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck="false"
                      data-lpignore="true"
                      data-form-type="other"
                    />
                  </div>
                }
                right={
                  selectedRules.size > 0 ? (
                    <React.Fragment key="selection">
                      <span
                        className="selection-count"
                        title={hiddenSelectedCount > 0 ? `Your search is hiding ${hiddenSelectedCount} of them` : undefined}
                      >
                        {selectedRules.size} selected
                        {hiddenSelectedCount > 0 && `, ${hiddenSelectedCount} hidden`}
                      </span>
                      <Button variant="secondary" className="selection-clear" onClick={clearSelection}>
                        Clear
                      </Button>
                      <Button variant="secondary" onClick={() => handleBulkSwitch(true)} disabled={loading}>
                        Turn on
                      </Button>
                      <Button variant="secondary" onClick={() => handleBulkSwitch(false)} disabled={loading}>
                        Turn off
                      </Button>
                      <Button
                        variant="danger"
                        onClick={handleBulkDelete}
                        disabled={loading}
                        ariaLabel={`Delete ${countRules(selectedRules.size)}`}
                      >
                        Delete
                      </Button>
                    </React.Fragment>
                  ) : (
                    <React.Fragment key="main">
                      {!isPhone && <Button
                        variant="secondary"
                        onClick={chooseImportFile}
                        unavailable={loading}
                        ariaLabel="Import rules from a JSON file"
                      >
                        Import
                      </Button>}
                      {!isPhone && <Button
                        variant="secondary"
                        onClick={handleExport}
                        unavailable={loading}
                        ariaLabel="Export all rules to JSON"
                      >
                        Export
                      </Button>}
                      {/* Save is the main action while the form is open */}
                      <Button
                        id="new-rule"
                        variant={showForm ? "secondary" : "primary"}
                        onClick={openNewForm}
                        disabled={showForm && !editingRule}
                        title="Shortcut: n"
                        icon={<FiPlus />}
                      >
                        New rule
                      </Button>
                    </React.Fragment>
                  )
                }
              />
            )}
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImport}
              hidden
              data-testid="import-file"
            />

            {/* Older rules are still on screen, but the list couldn't be brought up to date */}
            {rulesError && loadFailed && !showFirstLogin && !cannotShowRules && (
              <Notification
                message={rulesError}
                type="error"
                action={
                  requiresFirstLogin ? (
                    <Button variant="secondary" size="small" onClick={() => probeAuthentication(true)}>
                      Connect to NAS
                    </Button>
                  ) : (
                    <Button variant="secondary" size="small" onClick={reload}>
                      Try again
                    </Button>
                  )
                }
              />
            )}

            <section aria-labelledby={hasToolbar ? "rules-heading" : undefined}>
              {hasToolbar && (
                <div className={view === "cards" ? "rules-bar rules-bar-cards" : "rules-bar"}>
                  <h2 id="rules-heading" tabIndex={-1}>
                    {rules.length === 0
                      ? "Rules"
                      : isSearching
                      ? `${filteredRules.length} of ${rules.length}`
                      : countRules(rules.length)}
                  </h2>
                  <Button
                    variant="icon"
                    className="rules-refresh"
                    onClick={reload}
                    ariaLabel="Load the rules again"
                    title="Load the rules again, for changes made in DSM"
                    unavailable={loading}
                  >
                    <FiRefreshCw />
                  </Button>
                  {filteredRules.length > 0 && (
                    <div className={view === "cards" ? "rules-sort rules-sort-always" : "rules-sort"}>
                      <Checkbox
                        id="select-all-rules"
                        checked={allVisibleSelected}
                        indeterminate={selectedRules.size > 0 && !allVisibleSelected}
                        onChange={toggleSelectAll}
                        disabled={loading}
                        label={isPhone ? "All" : "Select all"}
                        aria-label="Select all"
                      />
                      {!isPhone && <span className="rules-sort-label" aria-hidden="true">Sort by</span>}
                      <Select
                        id="sort-by"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                        aria-label="Sort by"
                        options={[
                          { value: "description", label: "Name" },
                          { value: "frontend", label: "Frontend" },
                          { value: "backend", label: "Backend" },
                        ]}
                      />
                      <Button
                        variant="icon"
                        onClick={() => setSortOrder(sortOrder === "asc" ? "desc" : "asc")}
                        ariaLabel={`Sort ${sortOrder === "asc" ? "descending" : "ascending"}`}
                        title={sortOrder === "asc" ? "From A to Z. Press to turn around." : "From Z to A. Press to turn around."}
                      >
                        {sortOrder === "asc" ? <FiArrowUp /> : <FiArrowDown />}
                      </Button>
                    </div>
                  )}
                  <ViewSwitch value={view} onChange={setView} compact={isPhone} />
                </div>
              )}

              {cannotShowRules ? (
                <EmptyState
                  title={emptyTitle}
                  message={emptyMessage}
                  action={
                    requiresFirstLogin ? (
                      <Button onClick={() => probeAuthentication(true)}>Connect to NAS</Button>
                    ) : (
                      <Button variant="secondary" onClick={reload}>
                        Try again
                      </Button>
                    )
                  }
                />
              ) : !loading && filteredRules.length === 0 ? (
                <EmptyState
                  title={searchTerm.trim() ? "No rules match your search" : "No rules yet"}
                  message={
                    searchTerm.trim()
                      ? "Search looks at names, hosts, ports and the settings that the list shows."
                      : "A rule sends a public address, like app.example.com, to a service on your network. Start with a new one, or bring in a file from another NAS."
                  }
                  action={
                    isSearching ? (
                      <Button variant="secondary" onClick={clearSearch}>
                        Clear search
                      </Button>
                    ) : (
                      <>
                        <Button id="new-rule" onClick={openNewForm} disabled={showForm} icon={<FiPlus />}>
                          New rule
                        </Button>
                        <Button variant="secondary" onClick={chooseImportFile}>
                          Import rules
                        </Button>
                      </>
                    )
                  }
                />
              ) : (
                <RuleGrid
                  view={view}
                  rules={filteredRules}
                  selectedRules={selectedRules}
                  onSelectRule={toggleRuleSelection}
                  onToggleAll={toggleSelectAll}
                  onToggleRuleEnabled={handleToggleRule}
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSort={handleSort}
                  onEditRule={handleEdit}
                  onDeleteRule={handleDelete}
                  onDuplicateRule={handleDuplicate}
                  loading={loading}
                  skeletonCount={6}
                  operationStateByRuleId={operationStateByRuleId}
                  profileNames={profileNames}
                  openingRuleId={openingRuleId}
                  editingRuleId={showForm ? editingId : undefined}
                />
              )}
            </section>
          </div>

          {showForm && (
            <div className="workspace-form">
              <Suspense fallback={<LoadingState message="Loading form" />}>
                <RuleForm
                  key={formSession}
                  fields={fields}
                  onChange={handleFieldsChange}
                  onSubmit={handleSubmit}
                  onCancel={() => leaveForm(resetForm)}
                  onHeadersInvalid={(invalid) => { headersInvalidRef.current = invalid; }}
                  onOpenAclManager={() => openAclManager()}
                  aclVersion={aclVersion + savedProfiles}
                  editingRule={editingRule}
                  isOff={rules.some((rule) => getRuleId(rule) === editingId && rule.enabled === false)}
                  copyOf={copyOf}
                  loading={submitting}
                  errors={formErrors}
                />
              </Suspense>
            </div>
          )}
        </main>
        <Footer />
      </Container>

      <p className="sr-only" role="status">{announcement}</p>
      <div
        className={["status-dock", showForm && "status-dock-raised", selectedRules.size > 0 && "status-dock-raised-more"]
          .filter(Boolean)
          .join(" ")}
      >
        <OperationsPanel
          changes={changes}
          hold={hold}
          estimate={line.estimate}
          isOutOfReach={line.isOutOfReach}
          onRetry={handleRetryChange}
          onEdit={handleEditChange}
          onDismiss={handleDismissChange}
          onConnect={() => probeAuthentication(true)}
          onResume={line.resume}
          onPauseChange={line.setPaused}
        />
        <ToastContainer notifications={notifications} onClose={handleCloseNotification} />
      </div>

      {showFirstLogin && (
        <Suspense fallback={null}>
          <FirstLoginModal
            isOpen={showFirstLogin}
            isReauth={isReauth}
            otpCode={otpCode}
            onOtpChange={(code) => { setOtpCode(code); setOtpError(null); }}
            error={otpError}
            loading={firstLoginLoading}
            onCancel={() => { setShowFirstLogin(false); setOtpCode(""); setOtpError(null); setIsReauth(false); }}
            onSubmit={handleFirstLogin}
          />
        </Suspense>
      )}

      {confirmDialog && (
        <ConfirmDialog
          isOpen={confirmDialog.isOpen}
          onClose={() => {
            setConfirmDialog(null);
            confirmDialog.onCancel?.();
          }}
          onConfirm={confirmDialog.onConfirm}
          title={confirmDialog.title}
          warning={confirmDialog.warning}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          cancelText={confirmDialog.cancelText}
          variant={confirmDialog.variant || "danger"}
        />
      )}

      <Suspense fallback={null}>
        <ChangePassword
          isOpen={showChangePassword}
          onClose={() => setShowChangePassword(false)}
          onChanged={handlePasswordChanged}
        />
      </Suspense>

      {showAclManager && (
        <Suspense fallback={null}>
          <AclManager
            onClose={closeAclManager}
            draft={profileDraft}
            changes={profileChanges}
            onChange={line.add}
            savedCount={savedProfiles}
            onDirtyChange={setIsProfileDirty}
            rules={rules}
            rulesKnown={!loadFailed && !(loading && rules.length === 0)}
          />
        </Suspense>
      )}
    </>
  );
}

export default App;
