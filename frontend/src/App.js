import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, lazy, Suspense, useRef } from "react";
import { FiPlus, FiSearch, FiArrowUp, FiArrowDown } from "react-icons/fi";
import useRules from "./hooks/useRules";
import useNotifications from "./hooks/useNotifications";
import { useAuth } from "./contexts/AuthContext";
import { authAPI } from "./utils/api";
import { DEFAULT_RULE_FIELDS } from "./utils/constants";
import { fieldsToPayload, getRuleId, ruleToCopyFields, ruleToFields } from "./utils/ruleFields";
import { toErrorString } from "./utils/errors";
import { isAnyModalOpen } from "./components/modals/Modal/Modal";
import { Header, Container, Toolbar, Footer } from "./components/layout";
import { Button, Checkbox, SkipLink, Select } from "./components/common";
import { RuleGrid } from "./components/rules";
import { ToastContainer } from "./components/notifications";
import { OperationsPanel } from "./components/operations";
import { EmptyState, LoadingState } from "./components/empty-states";
import Notification from "./components/notifications/Notification/Notification";
import Login from "./components/auth/Login/Login";
import Setup from "./components/auth/Setup/Setup";
import ChangePassword from "./components/auth/ChangePassword/ChangePassword";
import FirstLoginModal from "./components/auth/FirstLoginModal/FirstLoginModal";
import useAclManager from "./hooks/useAclManager";
import useKeyboardShortcuts from "./hooks/useKeyboardShortcuts";
import "./App.css";

// Lazy load heavy components for code splitting
const RuleForm = lazy(() => import("./components/forms/RuleForm/RuleForm"));
const Modal = lazy(() => import("./components/modals/Modal/Modal"));
const ConfirmDialog = lazy(() => import("./components/modals/ConfirmDialog/ConfirmDialog"));
const AclManager = lazy(() => import("./components/acl/AclManager/AclManager"));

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
    deleteRule,
    bulkDeleteRules,
    setRulesEnabled,
    getRuleById,
    validateRule,
    exportRules,
    importRules,
    operations,
    operationSummary,
    retryOperation,
    dismissOperation,
    clearCompletedOperations,
    setAutoClearPaused,
    operationStateByRuleId,
  } = useRules({ enabled: isAuthenticated });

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
  const formSessionRef = useRef(0);
  const startFormSession = useCallback(() => {
    formSessionRef.current += 1;
    setFormSession(formSessionRef.current);
    // A check that is still running belongs to the form from before
    submittingRef.current = false;
    setSubmitting(false);
  }, []);
  const importInputRef = useRef(null);
  const [selectedRules, setSelectedRules] = useState(new Set());
  const [showFirstLogin, setShowFirstLogin] = useState(false);
  const [isReauth, setIsReauth] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [firstLoginLoading, setFirstLoginLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { showAclManager, aclVersion, openAclManager, closeAclManager } = useAclManager();

  // Stays on screen until the user has logged out, for example by changing the password
  const defaultLoginNoticeRef = useRef(null);

  const resetForm = useCallback(() => {
    setFields(DEFAULT_RULE_FIELDS);
    setEditingRule(null);
    setShowForm(false);
    startFormSession();
  }, [startFormSession]);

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
        const msg = reauth ? "Reconnected to NAS successfully!" : (res.data.message || "Authentication successful!");
        showNotification(msg, "success");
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
          return matchesDescription || matchesFrontend || matchesBackend || matchesFrontendPort || matchesBackendPort;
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

      if (aValue < bValue) return sortOrder === "asc" ? -1 : 1;
      if (aValue > bValue) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });

    return sorted;
  }, [rules, searchTerm, sortBy, sortOrder]);

  // A rule can disappear while it is selected, for example when it is deleted in DSM
  useEffect(() => {
    setSelectedRules((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(rules.map(getRuleId));
      const kept = [...prev].filter((id) => existing.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [rules]);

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
      return;
    }
    removeNotification(defaultLoginNoticeRef.current);
    setConfirmDialog(null);
    setShowChangePassword(false);
    setShowFirstLogin(false);
    setOtpCode("");
    setIsReauth(false);
  }, [isAuthenticated, user, resetForm, removeNotification]);

  // Handlers
  const handleFirstLogin = async () => {
    setFirstLoginLoading(true);
    try {
      const payload = otpCode.trim() ? { otp_code: otpCode.trim() } : {};
      const res = await authAPI.firstLogin(payload.otp_code);
      if (res.data.success) {
        showNotification(res.data.message || "First login successful!", "success");
        setShowFirstLogin(false);
        setOtpCode("");
        setIsReauth(false);
        await fetchRules();
      }
    } catch (err) {
      showNotification(toErrorString(err, "First login failed"), "error");
    } finally {
      setFirstLoginLoading(false);
    }
  };

  const openNewForm = useCallback(() => {
    setFields(DEFAULT_RULE_FIELDS);
    setEditingRule(null);
    startFormSession();
    setShowForm(true);
  }, [startFormSession]);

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
      const errorMessages = [
        ...(validation.errors || []),
        ...(validation.conflicts || []).map((c) => `Conflict: ${c.frontend} already used by "${c.description}"`),
      ];
      showNotification(`Validation failed: ${errorMessages.join("; ")}`, "error");
      return;
    }

    if (editingRule) {
      const result = await updateRule(editingRule.id, payload, { background: true });
      if (result.success) {
        showNotification("Rule update queued.", "success");
        resetForm();
      }
    } else {
      const result = await createRule(payload, { background: true });
      if (result.success) {
        showNotification("Rule creation queued.", "success");
        resetForm();
      }
    }
  };

  const handleEdit = useCallback(async (ruleId) => {
    const result = await getRuleById(ruleId);
    if (result.success && result.data) {
      setFields(ruleToFields(result.data));
      startFormSession();
      setEditingRule({ id: ruleId });
      setShowForm(true);
    }
  }, [getRuleById, startFormSession]);

  const handleDelete = useCallback((ruleId, description) => {
    setConfirmDialog({
      isOpen: true,
      title: "Delete rule",
      message: `"${description}" will be removed from your NAS. This cannot be undone.`,
      confirmText: "Delete rule",
      onConfirm: async () => {
        setConfirmDialog(null);
        const result = await deleteRule(ruleId, { background: true, targetLabel: description || "Unnamed Rule" });
        if (result.success) {
          showNotification("Rule delete queued.", "success");
          setSelectedRules((prev) => {
            const newSet = new Set(prev);
            newSet.delete(ruleId);
            return newSet;
          });
        }
      },
    });
  }, [deleteRule, showNotification]);

  // Name the selected rules in a confirmation, also the ones a search is hiding
  const describeSelection = () => {
    const selected = rules.filter((rule) => selectedRules.has(getRuleId(rule)));
    const visible = new Set(filteredRules.map(getRuleId));
    const names = selected.map((rule) => rule.description || "Unnamed Rule");
    const hiddenCount = selected.filter((rule) => !visible.has(getRuleId(rule))).length;
    const lines = names.slice(0, 5);
    if (names.length > 5) lines.push(`and ${names.length - 5} more`);
    if (hiddenCount > 0) lines.push("", `Your search is hiding ${hiddenCount} of them.`);
    return { ids: selected.map(getRuleId), names, list: lines.join("\n") };
  };

  const handleBulkDelete = () => {
    const { ids: selectedArray, names: selectedRuleDescriptions, list } = describeSelection();
    if (selectedArray.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: `Delete ${countRules(selectedArray.length)}`,
      message: `${list}\n\nThis cannot be undone.`,
      confirmText: `Delete ${countRules(selectedArray.length)}`,
      onConfirm: async () => {
        setConfirmDialog(null);
        const result = await bulkDeleteRules(selectedArray, {
          background: true,
          targetLabel:
            selectedArray.length === 1
              ? selectedRuleDescriptions[0] || "Unnamed Rule"
              : `${selectedArray.length} selected rules`,
        });
        if (result.success) {
          showNotification(`${selectedArray.length} delete operation(s) queued.`, "success");
          setSelectedRules(new Set());
        }
      },
    });
  };

  const switchRules = useCallback(async (ids, turnOn, targetLabel) => {
    const result = await setRulesEnabled(ids, turnOn, { background: true, targetLabel });
    if (result.success) {
      showNotification(turnOn ? "Turning on..." : "Turning off...", "success");
      setSelectedRules(new Set());
    }
  }, [setRulesEnabled, showNotification]);

  const confirmTurnOff = useCallback((ids, targetLabel, list) => {
    const action = ids.length === 1 ? "Turn off rule" : `Turn off ${countRules(ids.length)}`;
    setConfirmDialog({
      isOpen: true,
      title: action,
      confirmText: action,
      variant: "primary",
      message: `${list}\n\nVisitors are refused until you turn ${ids.length === 1 ? "it" : "them"} back on. All settings stay on the NAS.`,
      onConfirm: () => {
        setConfirmDialog(null);
        switchRules(ids, false, targetLabel);
      },
    });
  }, [switchRules]);

  const handleToggleRule = useCallback((ruleId, turnOn, description) => {
    if (turnOn) {
      switchRules([ruleId], true, description);
    } else {
      confirmTurnOff([ruleId], description, description);
    }
  }, [confirmTurnOff, switchRules]);

  const handleBulkSwitch = (turnOn) => {
    const { ids, names, list } = describeSelection();
    if (ids.length === 0) return;
    const targetLabel = ids.length === 1 ? names[0] : `${ids.length} selected rules`;
    if (turnOn) {
      switchRules(ids, true, targetLabel);
    } else {
      confirmTurnOff(ids, targetLabel, list);
    }
  };

  const handleDuplicate = useCallback(async (ruleId) => {
    const result = await getRuleById(ruleId);
    if (result.success && result.data) {
      setFields(ruleToCopyFields(result.data));
      startFormSession();
      setEditingRule(null);
      setShowForm(true);
      showNotification("Rule duplicated! Please review and save.", "success");
    }
  }, [getRuleById, showNotification, startFormSession]);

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
      URL.revokeObjectURL(url);
      showNotification(`Exported ${result.data.count} rules successfully!`, "success");
    }
  };

  const handleImport = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const fileText = await file.text();
      const importData = JSON.parse(fileText);
      const importedRules = Array.isArray(importData) ? importData : importData?.rules;
      if (!Array.isArray(importedRules)) {
        throw new Error("Invalid import file format. Expected {rules: [...]}");
      }
      const result = await importRules(importedRules);
      if (result.success) {
        const { created, failed, skipped, total, errors = [] } = result.data;
        let messageParts = [];
        if (created > 0) messageParts.push(`${created} created`);
        if (skipped > 0) messageParts.push(`${skipped} skipped`);
        if (failed > 0) messageParts.push(`${failed} failed`);
        const message = `Import completed: ${messageParts.join(", ")} out of ${total} rules.`;
        const reasons = errors.slice(0, 3).map(({ rule, error }) =>
          `${rule}: ${typeof error === "string" ? error : error?.message || "refused by the NAS"}`
        );
        // A list of reasons takes longer to read
        showNotification([message, ...reasons].join(" "), failed > 0 ? "error" : "success", failed > 0 ? 15000 : 5000);
      }
    } catch (err) {
      showNotification(`Failed to import rules: ${err.message}`, "error");
    } finally {
      event.target.value = "";
    }
  };

  const handleRetryOperation = useCallback(async (operationId) => {
    const result = await retryOperation(operationId);
    if (result?.success) {
      showNotification("Operation retried successfully.", "success");
    } else {
      showNotification(result?.error || "Retry failed", "error");
    }
  }, [retryOperation, showNotification]);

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

  const toggleSelectAll = () => {
    setSelectedRules((prev) => {
      const next = new Set(prev);
      visibleIds.forEach((id) => (allVisibleSelected ? next.delete(id) : next.add(id)));
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedRules(new Set());
  };

  // Clicking the active column reverses it; another column starts ascending.
  const handleSort = (column) => {
    if (column === sortBy) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortBy(column);
      setSortOrder("asc");
    }
  };

  // Nothing to list, and not because the list is empty
  const cannotShowRules = !loading && rules.length === 0 && (loadFailed || requiresFirstLogin);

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
      if (showForm && !isAnyModalOpen()) resetForm();
    },
  }, [showForm, isAuthenticated]);


  const handleLogout = () => {
    resetForm();
    setSearchTerm("");
    logout();
  };

  // Handle logout event from API interceptor
  useEffect(() => {
    const handleExpired = () => {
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
          onDefaultLogin={() => {
            defaultLoginNoticeRef.current = showNotification(
              "This app still uses the login admin / admin, which anyone can guess. Please change the password now.",
              "error",
              0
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
          user={user}
          rightActions={
            !authDisabled && (
              <>
                <Button variant="quiet" onClick={() => setShowChangePassword(true)}>
                  Change password
                </Button>
                <Button variant="quiet" onClick={handleLogout}>
                  Log out
                </Button>
              </>
            )
          }
        />

        <main id="main-content" className={`workspace ${showForm ? "workspace-editing" : ""}`.trim()}>
          <div className="workspace-list">
            <Toolbar
              left={
                <div className="search-box">
                  <FiSearch className="search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    placeholder="Search name, host or port"
                    value={searchTerm || ""}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="search-input"
                    aria-label="Search rules"
                    autoComplete="off"
                    data-lpignore="true"
                    data-form-type="other"
                  />
                </div>
              }
              right={
                selectedRules.size > 0 ? (
                  <>
                    <span className="selection-count">{selectedRules.size} selected</span>
                    <Button variant="secondary" onClick={clearSelection}>
                      Clear selection
                    </Button>
                    <Button variant="secondary" onClick={() => handleBulkSwitch(true)} disabled={loading}>
                      Turn on
                    </Button>
                    <Button variant="secondary" onClick={() => handleBulkSwitch(false)} disabled={loading}>
                      Turn off
                    </Button>
                    <Button variant="danger" onClick={handleBulkDelete} disabled={loading}>
                      Delete {countRules(selectedRules.size)}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => importInputRef.current?.click()}
                      disabled={loading}
                      ariaLabel="Import rules from a JSON file"
                    >
                      Import
                    </Button>
                    <input
                      ref={importInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImport}
                      hidden
                      data-testid="import-file"
                    />
                    <Button
                      variant="secondary"
                      onClick={handleExport}
                      disabled={loading || rules.length === 0}
                      ariaLabel="Export all rules to JSON"
                    >
                      Export
                    </Button>
                    <Button onClick={openNewForm} disabled={showForm && !editingRule} title="Shortcut: n" icon={<FiPlus />}>
                      New rule
                    </Button>
                  </>
                )
              }
            />

            <OperationsPanel
              operations={operations}
              operationSummary={operationSummary}
              onRetryOperation={handleRetryOperation}
              onDismissOperation={dismissOperation}
              onClearCompletedOperations={clearCompletedOperations}
              onAutoClearPauseChange={setAutoClearPaused}
            />

            {/* While the form is open, it shows the error itself. */}
            {rulesError && !showFirstLogin && !showForm && !cannotShowRules && (
              <Notification message={rulesError} type="error" />
            )}

            <section aria-labelledby="rules-heading">
              {rules.length > 0 && (
                <div className="rules-bar">
                  <h2 id="rules-heading">
                    {searchTerm.trim()
                      ? `${filteredRules.length} of ${countRules(rules.length)}`
                      : countRules(rules.length)}
                  </h2>
                  {filteredRules.length > 0 && (
                    <div className="rules-sort">
                      <Checkbox
                        id="select-all-rules"
                        checked={allVisibleSelected}
                        indeterminate={selectedRules.size > 0 && !allVisibleSelected}
                        onChange={toggleSelectAll}
                        disabled={loading}
                        label="Select all"
                      />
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
                      >
                        {sortOrder === "asc" ? <FiArrowUp /> : <FiArrowDown />}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {cannotShowRules ? (
                <EmptyState
                  title={requiresFirstLogin ? "Not connected to your NAS" : "Your rules couldn't be loaded"}
                  message={rulesError || "They are still on the NAS."}
                  action={
                    requiresFirstLogin ? (
                      <Button onClick={() => probeAuthentication(true)}>Connect to NAS</Button>
                    ) : (
                      <Button variant="secondary" onClick={() => fetchRules()}>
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
                      ? "Search looks at names, hosts and ports."
                      : "A rule sends a public address, like app.example.com, to a service on your network."
                  }
                  action={
                    searchTerm.trim() ? (
                      <Button variant="secondary" onClick={() => setSearchTerm("")}>
                        Clear search
                      </Button>
                    ) : null
                  }
                />
              ) : (
                <RuleGrid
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
                  onRetryRuleOperation={handleRetryOperation}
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
                  onChange={setFields}
                  onSubmit={handleSubmit}
                  onCancel={resetForm}
                  onOpenAclManager={openAclManager}
                  aclVersion={aclVersion}
                  editingRule={editingRule}
                  loading={loading || submitting}
                  error={rulesError}
                />
              </Suspense>
            </div>
          )}
        </main>
        <Footer />
      </Container>

      <ToastContainer notifications={notifications} onClose={removeNotification} />

      {showFirstLogin && (
        <Suspense fallback={null}>
          <FirstLoginModal
            isOpen={showFirstLogin}
            isReauth={isReauth}
            otpCode={otpCode}
            onOtpChange={setOtpCode}
            loading={firstLoginLoading}
            onCancel={() => { setShowFirstLogin(false); setOtpCode(""); setIsReauth(false); }}
            onSubmit={handleFirstLogin}
          />
        </Suspense>
      )}

      {confirmDialog && (
        <Suspense fallback={null}>
          <ConfirmDialog
            isOpen={confirmDialog.isOpen}
            onClose={() => setConfirmDialog(null)}
            onConfirm={confirmDialog.onConfirm}
            title={confirmDialog.title}
            message={confirmDialog.message}
            confirmText={confirmDialog.confirmText}
            variant={confirmDialog.variant || "danger"}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <ChangePassword isOpen={showChangePassword} onClose={() => setShowChangePassword(false)} />
      </Suspense>

      {showAclManager && (
        <Suspense fallback={null}>
          <Modal isOpen={showAclManager} onClose={closeAclManager} ariaLabel="Access control profiles">
            <AclManager onClose={closeAclManager} />
          </Modal>
        </Suspense>
      )}
    </>
  );
}

export default App;
