import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, lazy, Suspense, useRef } from "react";
import { FiPlus, FiSearch, FiArrowUp, FiArrowDown } from "react-icons/fi";
import useRules from "./hooks/useRules";
import useNotifications from "./hooks/useNotifications";
import { useAuth } from "./contexts/AuthContext";
import { authAPI } from "./utils/api";
import { DEFAULT_RULE_FIELDS } from "./utils/constants";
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
  const { isAuthenticated, loading: authLoading, user, logout, setupRequired, checkSetupAndAuth } = useAuth();
  // Use custom hooks
  const {
    rules,
    loading,
    error: rulesError,
    requiresFirstLogin,
    fetchRules,
    createRule,
    updateRule,
    deleteRule,
    bulkDeleteRules,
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
  } = useRules();

  const { notifications, showNotification, removeNotification } = useNotifications();

  // Local state
  const [editingRule, setEditingRule] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState("description"); // Options: "description", "frontend", "backend"
  const [sortOrder, setSortOrder] = useState("asc"); // Options: "asc", "desc"
  const [showForm, setShowForm] = useState(false);
  const [fields, setFields] = useState(DEFAULT_RULE_FIELDS);
  const [selectedRules, setSelectedRules] = useState(new Set());
  const [showFirstLogin, setShowFirstLogin] = useState(false);
  const [isReauth, setIsReauth] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [firstLoginLoading, setFirstLoginLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { showAclManager, aclVersion, openAclManager, closeAclManager } = useAclManager();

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
      const detail = err.response?.data?.detail;
      const msg = (detail && typeof detail === 'object' ? detail.message || detail.error : detail) || "First login failed";
      showNotification(msg, "error");
    } finally {
      setFirstLoginLoading(false);
    }
  };

  const resetForm = useCallback(() => {
    setFields(DEFAULT_RULE_FIELDS);
    setEditingRule(null);
    setShowForm(false);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const validation = await validateRule(fields, editingRule?.id);
    if (!validation.valid) {
      const errorMessages = [
        ...(validation.errors || []),
        ...(validation.conflicts || []).map((c) => `Conflict: ${c.frontend} already used by "${c.description}"`),
      ];
      showNotification(`Validation failed: ${errorMessages.join("; ")}`, "error");
      return;
    }

    if (editingRule) {
      const result = await updateRule(editingRule.id, fields, { background: true });
      if (result.success) {
        showNotification("Rule update queued.", "success");
        resetForm();
      }
    } else {
      const result = await createRule(fields, { background: true });
      if (result.success) {
        showNotification("Rule creation queued.", "success");
        resetForm();
      }
    }
  };

  const handleEdit = useCallback(async (ruleId) => {
    const result = await getRuleById(ruleId);
    if (result.success && result.data) {
      const rule = result.data;
      setFields({
        description: rule.description || "",
        backend_fqdn: rule.backend?.fqdn || "",
        backend_port: rule.backend?.port || 5000,
        frontend_fqdn: rule.frontend?.fqdn || "",
        frontend_port: rule.frontend?.port || 443,
        backend_protocol: rule.backend?.protocol ?? 0,
        frontend_protocol: rule.frontend?.protocol ?? 1,
        frontend_hsts: rule.frontend?.https?.hsts || false,
        customize_headers: rule.customize_headers || [],
        proxy_connect_timeout: rule.proxy_connect_timeout || 60,
        proxy_read_timeout: rule.proxy_read_timeout || 60,
        proxy_send_timeout: rule.proxy_send_timeout || 60,
        proxy_http_version: rule.proxy_http_version || 1,
        proxy_intercept_errors: rule.proxy_intercept_errors || false,
        acl: rule.frontend?.acl || null,
      });
      setEditingRule({ id: ruleId });
      setShowForm(true);
    }
  }, [getRuleById]);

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

  const handleBulkDelete = () => {
    const selectedArray = Array.from(selectedRules);
    if (selectedArray.length === 0) return;

    const selectedRuleDescriptions = rules
      .filter((rule) => {
        const ruleId = rule.UUID || rule.uuid || rule.id;
        return selectedRules.has(ruleId);
      })
      .map((rule) => rule.description || "Unnamed Rule");

    setConfirmDialog({
      isOpen: true,
      title: `Delete ${countRules(selectedArray.length)}`,
      message: `${selectedRuleDescriptions.slice(0, 5).join("\n")}${selectedRuleDescriptions.length > 5 ? `\nand ${selectedRuleDescriptions.length - 5} more` : ""}\n\nThis cannot be undone.`,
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

  const handleDuplicate = useCallback(async (ruleId) => {
    const result = await getRuleById(ruleId);
    if (result.success && result.data) {
      const rule = result.data;
      setFields({
        ...DEFAULT_RULE_FIELDS,
        description: `${rule.description || "Unnamed Rule"} (Copy)`,
        backend_fqdn: rule.backend?.fqdn || "",
        backend_port: rule.backend?.port || 5000,
        frontend_fqdn: rule.frontend?.fqdn || "",
        frontend_port: rule.frontend?.port || 443,
        backend_protocol: rule.backend?.protocol || 0,
        frontend_protocol: rule.frontend?.protocol || 1,
        frontend_hsts: rule.frontend?.https?.hsts || false,
        customize_headers: rule.customize_headers || [],
        proxy_connect_timeout: rule.proxy_connect_timeout || 60,
        proxy_read_timeout: rule.proxy_read_timeout || 60,
        proxy_send_timeout: rule.proxy_send_timeout || 60,
        proxy_http_version: rule.proxy_http_version || 1,
        proxy_intercept_errors: rule.proxy_intercept_errors || false,
        acl: rule.frontend?.acl || null,
      });
      setEditingRule(null);
      setShowForm(true);
      showNotification("Rule duplicated! Please review and save.", "success");
    }
  }, [getRuleById, showNotification]);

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
      if (!importData.rules || !Array.isArray(importData.rules)) {
        throw new Error("Invalid import file format. Expected {rules: [...]}");
      }
      const result = await importRules(importData.rules);
      if (result.success) {
        const { created, failed, skipped, total } = result.data;
        let messageParts = [];
        if (created > 0) messageParts.push(`${created} created`);
        if (skipped > 0) messageParts.push(`${skipped} skipped`);
        if (failed > 0) messageParts.push(`${failed} failed`);
        const message = `Import completed: ${messageParts.join(", ")} out of ${total} rules.`;
        showNotification(message, failed > 0 ? "error" : "success");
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

  const toggleSelectAll = () => {
    if (selectedRules.size === filteredRules.length) {
      setSelectedRules(new Set());
    } else {
      const allIds = filteredRules.map((rule) => rule.UUID || rule.uuid || rule.id).filter(Boolean);
      setSelectedRules(new Set(allIds));
    }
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

  const openNewRuleForm = () => {
    resetForm();
    setShowForm(true);
  };

  const allSelected = selectedRules.size > 0 && selectedRules.size === filteredRules.length;

  // Keyboard shortcuts
  useKeyboardShortcuts({
    'ctrl+k': (e) => {
      e.preventDefault();
      // Focus search input
      const searchInput = document.querySelector('.search-input');
      if (searchInput) searchInput.focus();
    },
    'ctrl+n': (e) => {
      e.preventDefault();
      if (!showForm) {
        resetForm();
        setShowForm(true);
      }
    },
    'Escape': (e) => {
      if (showForm) {
        resetForm();
      }
      if (confirmDialog) {
        setConfirmDialog(null);
      }
      if (showFirstLogin) {
        setShowFirstLogin(false);
        setOtpCode("");
      }
    },
  }, [showForm, confirmDialog, showFirstLogin]);


  // Handle logout event from API interceptor
  useEffect(() => {
    const handleLogout = () => {
      logout();
    };
    window.addEventListener('auth:logout', handleLogout);
    return () => window.removeEventListener('auth:logout', handleLogout);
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
        <Login />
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
            <>
              <Button variant="quiet" onClick={() => setShowChangePassword(true)}>
                Change password
              </Button>
              <Button variant="quiet" onClick={logout}>
                Log out
              </Button>
            </>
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
                    <Button variant="danger" onClick={handleBulkDelete} disabled={loading}>
                      Delete {countRules(selectedRules.size)}
                    </Button>
                  </>
                ) : (
                  <>
                    <label
                      className={`btn btn-secondary file-input-wrapper ${loading ? "file-input-wrapper-disabled" : ""}`.trim()}
                    >
                      Import
                      <input
                        type="file"
                        accept=".json"
                        className="sr-only"
                        aria-label="Import rules from a JSON file"
                        onChange={handleImport}
                        disabled={loading}
                      />
                    </label>
                    <Button
                      variant="secondary"
                      onClick={handleExport}
                      disabled={loading || rules.length === 0}
                      ariaLabel="Export all rules to JSON"
                    >
                      Export
                    </Button>
                    <Button onClick={openNewRuleForm} disabled={showForm && !editingRule} icon={<FiPlus />}>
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
            {rulesError && !requiresFirstLogin && !showForm && rules.length > 0 && (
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
                        checked={allSelected}
                        indeterminate={selectedRules.size > 0 && !allSelected}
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

              {!loading && rules.length === 0 && rulesError ? (
                <EmptyState
                  title="The rules could not be loaded"
                  message={rulesError}
                  action={
                    <Button variant="secondary" onClick={() => fetchRules()}>
                      Try again
                    </Button>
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
                  key={editingRule?.id || "new"}
                  fields={fields}
                  onChange={setFields}
                  onSubmit={handleSubmit}
                  onCancel={resetForm}
                  onOpenAclManager={openAclManager}
                  aclVersion={aclVersion}
                  editingRule={editingRule}
                  loading={loading}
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
            variant="danger"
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
