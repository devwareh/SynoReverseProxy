import { useState, useEffect, useLayoutEffect, useMemo, useCallback, lazy, Suspense, useRef } from "react";
import { FiPlus, FiChevronDown } from "react-icons/fi";
import useRules from "./hooks/useRules";
import useNotifications from "./hooks/useNotifications";
import { useAuth } from "./contexts/AuthContext";
import { isProfileChange } from "./utils/operationText";
import { keepFocus } from "./utils/focus";
import { DEFAULT_RULE_FIELDS } from "./utils/constants";
import { getRuleId, isOwnAddress } from "./utils/ruleFields";
import { describeImport, downloadRules, readRulesFile } from "./utils/ruleFile";
import { addressOf, countRules, listNames, searchRules, sortRules } from "./utils/ruleList";
import { closeTopModal, isAnyModalOpen } from "./components/modals/Modal/Modal";
import { Header, Container, Footer } from "./components/layout";
import { Button, Menu, SkipLink } from "./components/common";
import { RuleGrid, RulesBar, RulesToolbar } from "./components/rules";
import { Notification, ToastContainer } from "./components/notifications";
import { OperationsPanel } from "./components/operations";
import { EmptyState, LoadingState } from "./components/empty-states";
import Login from "./components/auth/Login/Login";
import Setup from "./components/auth/Setup/Setup";
import ConfirmDialog from "./components/modals/ConfirmDialog/ConfirmDialog";
import ChangePassword from "./components/auth/ChangePassword/ChangePassword";
import FirstLoginModal from "./components/auth/FirstLoginModal/FirstLoginModal";
import useAclManager from "./hooks/useAclManager";
import useAnnouncements from "./hooks/useAnnouncements";
import useLeaveGuard from "./hooks/useLeaveGuard";
import useNasLogin from "./hooks/useNasLogin";
import useProfileNames from "./hooks/useProfileNames";
import useRefreshOnReturn from "./hooks/useRefreshOnReturn";
import useRuleForm from "./hooks/useRuleForm";
import useSavedChoice from "./hooks/useSavedChoice";
import useSelection from "./hooks/useSelection";
import useMediaQuery from "./hooks/useMediaQuery";
import useKeyboardShortcuts from "./hooks/useKeyboardShortcuts";
import "./App.css";

// Lazy load heavy components for code splitting
const RuleForm = lazy(() => import("./components/forms/RuleForm/RuleForm"));
const AclManager = lazy(() => import("./components/acl/AclManager/AclManager"));

const RULE_VIEWS = ["list", "cards"];

function App() {
  const { isAuthenticated, loading: authLoading, user, logout, setupRequired, authDisabled, checkSetupAndAuth } = useAuth();
  const ruleStore = useRules({ enabled: isAuthenticated });
  const {
    rules, loading, error: rulesError, loadFailed, requiresFirstLogin, fetchRules,
    deleteRules, setRulesEnabled, exportRules, importRules, line, operationStateByRuleId,
  } = ruleStore;
  const { changes, hold, retry: retryChange, remove: removeChange } = line;
  const { notifications, showNotification, removeNotification } = useNotifications();

  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState("description"); // Or "frontend", "backend"
  const [sortOrder, setSortOrder] = useState("asc"); // Or "desc"
  const [view, setView] = useSavedChoice("rules-view", RULE_VIEWS);
  const isPhone = useMediaQuery("(max-width: 699px)");
  const importInputRef = useRef(null);

  // What ConfirmDialog shows, with what happens on "yes" and on "no"
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const { showAclManager, profileDraft, aclVersion, openAclManager, closeAclManager } = useAclManager();
  const [isProfileDirty, setIsProfileDirty] = useState(false);

  const form = useRuleForm(ruleStore, setConfirmDialog, showNotification);
  const { load: loadForm, close: closeForm, leave: leaveForm, openNew, cancelOpening, clearErrors } = form;
  const nasLogin = useNasLogin({
    isRefused: requiresFirstLogin,
    // The login can also end while a change waits
    isAwaited: isAuthenticated && hold?.reason === "login",
    onConnected: fetchRules,
    showNotification,
  });
  const { connect, close: closeNasLogin } = nasLogin;
  const { profileNames, savedProfiles } = useProfileNames({
    enabled: isAuthenticated, rules, changes, version: aclVersion,
  });

  const filteredRules = useMemo(
    () => sortRules(searchRules(rules, searchTerm, profileNames), sortBy, sortOrder),
    [rules, searchTerm, sortBy, sortOrder, profileNames]
  );
  const isSearching = searchTerm.trim() !== "";
  const selection = useSelection(rules, filteredRules);
  const { deselect } = selection;

  // A window that opens while a rule is still on its way: the form must not open behind it
  const hasWindow = Boolean(confirmDialog) || showAclManager || showChangePassword;
  useEffect(() => {
    if (hasWindow) cancelOpening();
  }, [hasWindow, cancelOpening]);

  // Stays on screen until the user has logged out, for example by changing the password
  const defaultLoginNoticeRef = useRef(null);
  const confirmDialogRef = useRef(null);
  useLayoutEffect(() => { confirmDialogRef.current = confirmDialog; });

  // A login can run out while a form is half filled. Keep the form for the same user,
  // but leave nothing of one user's work on screen for another one.
  const lastUserRef = useRef(null);
  useEffect(() => {
    if (isAuthenticated) {
      if (lastUserRef.current !== null && lastUserRef.current !== user) {
        closeForm();
        setSearchTerm("");
      }
      lastUserRef.current = user;
      // "Please log in" has been answered
      clearErrors();
      return;
    }
    // A save may be waiting for the answer
    confirmDialogRef.current?.onCancel?.();
    removeNotification(defaultLoginNoticeRef.current);
    setConfirmDialog(null);
    closeAclManager();
    setShowChangePassword(false);
    closeNasLogin();
  }, [isAuthenticated, user, closeForm, clearErrors, removeNotification, closeAclManager, closeNasLogin]);

  useRefreshOnReturn({ enabled: isAuthenticated && !requiresFirstLogin && !loading, rules, fetchRules });

  // Nothing to list, and not because the list is empty
  const cannotShowRules = !loading && rules.length === 0 && (loadFailed || requiresFirstLogin);
  // With no rules, the page itself offers what can be done
  const hasToolbar = loading || rules.length > 0;
  const emptyTitle = requiresFirstLogin ? "Not connected to your NAS" : "Your rules couldn't be loaded";
  const emptyMessage = rulesError || "They are still on the NAS.";
  const { announcement, announce } = useAnnouncements({
    changes,
    notifications,
    searchTerm,
    matchCount: filteredRules.length,
    problem: cannotShowRules ? `${emptyTitle}. ${emptyMessage}` : null,
  });

  // -- changes in the line ----------------------------------------------------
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
        error: change.error,
      });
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

  // -- deleting and switching -------------------------------------------------
  const rulesRef = useRef(rules);
  useLayoutEffect(() => { rulesRef.current = rules; });

  // Turning off or deleting the address this page came from locks the user out
  const warnAboutOwnAddress = useCallback((ids) => {
    const isOwn = rulesRef.current.some((rule) => ids.includes(getRuleId(rule)) && isOwnAddress(rule));
    return isOwn
      ? "You are using this address right now. You will lose access to this page. The address of the NAS itself still works."
      : undefined;
  }, []);

  const editingId = form.editingRule?.id;
  const runDelete = useCallback(async (ids) => {
    const result = await deleteRules(ids);
    if (!result.success) {
      showNotification(result.error, "error");
      return false;
    }
    if (ids.includes(editingId)) closeForm();
    deselect(ids);
    return true;
  }, [closeForm, deleteRules, deselect, editingId, showNotification]);

  const handleDelete = useCallback((ruleId, description) => {
    const rule = rulesRef.current.find((item) => getRuleId(item) === ruleId);
    setConfirmDialog({
      title: "Delete rule",
      message:
        `"${description}" (${addressOf(rule?.frontend)}) will be removed from your NAS. This cannot be undone.`,
      warning: warnAboutOwnAddress([ruleId]),
      confirmText: "Delete rule",
      onConfirm: () => runDelete([ruleId]),
    });
  }, [runDelete, warnAboutOwnAddress]);

  const handleBulkDelete = () => {
    const { ids, list } = selection.describe();
    if (ids.length === 0) return;
    const action = `Delete ${countRules(ids.length)}`;
    setConfirmDialog({
      title: action,
      message: `${list}\n\nThis cannot be undone.`,
      warning: warnAboutOwnAddress(ids),
      confirmText: action,
      onConfirm: async () => {
        if (await runDelete(ids)) keepFocus();
      },
    });
  };

  const switchRules = useCallback(async (ids, turnOn) => {
    const result = await setRulesEnabled(ids, turnOn);
    if (result.success) {
      // Another selection that the user is still making stays
      deselect(ids);
      keepFocus();
    } else {
      showNotification(result.error, "error");
    }
  }, [deselect, setRulesEnabled, showNotification]);

  const confirmTurnOff = useCallback((ids, list) => {
    const action = ids.length === 1 ? "Turn off rule" : `Turn off ${countRules(ids.length)}`;
    setConfirmDialog({
      title: action,
      confirmText: action,
      variant: "primary",
      message: `${list}\n\nVisitors are refused until you turn ${ids.length === 1 ? "it" : "them"} back on. All settings stay on the NAS.`,
      warning: warnAboutOwnAddress(ids),
      onConfirm: () => switchRules(ids, false),
    });
  }, [switchRules, warnAboutOwnAddress]);

  const handleToggleRule = useCallback((ruleId, turnOn, description) => {
    if (turnOn) switchRules([ruleId], true);
    else confirmTurnOff([ruleId], description);
  }, [confirmTurnOff, switchRules]);

  const handleBulkSwitch = (turnOn) => {
    const { ids, list } = selection.describe();
    if (ids.length === 0) return;
    if (!turnOn) {
      confirmTurnOff(ids, list);
    } else if (selection.hiddenCount === 0) {
      switchRules(ids, true);
    } else {
      // Turning on publishes an address, so nothing goes on unseen
      const action = `Turn on ${countRules(ids.length)}`;
      setConfirmDialog({
        title: action,
        message: list,
        confirmText: action,
        variant: "primary",
        onConfirm: () => switchRules(ids, true),
      });
    }
  };

  // -- files ------------------------------------------------------------------
  const chooseImportFile = () => importInputRef.current?.click();

  const handleExport = async () => {
    const result = await exportRules();
    if (result.success) {
      downloadRules(result.data);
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
    const message = describeImport(result.data);
    // Whatever needs reading stays until it is closed
    if (message) showNotification(message, result.data.failed > 0 ? "error" : "success", 0);
  };

  const handleImport = async (event) => {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    const importedRules = await readRulesFile(file);
    input.value = "";
    if (importedRules.length === 0) {
      showNotification(`"${file.name}" holds no rules. Choose a .json file made with Export.`, "error");
      return;
    }

    const list = listNames(importedRules.map((rule) => rule?.description || "Unnamed Rule"));
    const action = `Import ${countRules(importedRules.length)}`;
    setConfirmDialog({
      title: action,
      message: `${list}\n\nThey go live on your NAS one after another. Rules whose address is already in use are skipped.`,
      confirmText: action,
      variant: "primary",
      onConfirm: () => runImport(importedRules),
    });
  };

  // -- the list ---------------------------------------------------------------
  // The buttons for the selection go away, and one of them may have the focus
  const clearSelection = () => {
    selection.clear();
    document.getElementById("rules-heading")?.focus();
  };

  const focusSearch = () => document.querySelector(".search-input")?.focus();
  const clearSearch = () => {
    setSearchTerm("");
    focusSearch();
  };

  const reverseOrder = useCallback(() => setSortOrder((order) => (order === "asc" ? "desc" : "asc")), []);
  // Clicking the active column reverses it; another column starts ascending.
  const handleSort = useCallback((column) => {
    if (column === sortBy) {
      reverseOrder();
    } else {
      setSortBy(column);
      setSortOrder("asc");
    }
  }, [sortBy, reverseOrder]);

  const reload = async () => {
    const result = await fetchRules();
    if (result.success) announce("The rules are up to date.");
    keepFocus();
  };

  useKeyboardShortcuts({
    'ctrl+k': (e) => {
      if (isAnyModalOpen()) return;
      e.preventDefault();
      focusSearch();
    },
    // Browsers keep Ctrl+N and Cmd+N for themselves, so this is a plain letter
    'n': (e) => {
      if (isAnyModalOpen() || form.isOpen || !isAuthenticated) return;
      e.preventDefault();
      openNew();
    },
    'Escape': (e) => {
      if (e.target?.matches?.('.search-input')) return;
      // An open modal closes itself; the form behind it must stay
      if (form.isOpen && !isAnyModalOpen()) leaveForm(closeForm);
    },
  });

  useLeaveGuard({
    isOpen: isAuthenticated && (form.isOpen || hasWindow || nasLogin.isOpen),
    isDirty: form.isDirty || isProfileDirty,
    onBack: () => {
      if (!closeTopModal() && form.isOpen) leaveForm(closeForm);
    },
  });

  // -- logging out ------------------------------------------------------------
  const handleLogout = () => {
    closeForm();
    setSearchTerm("");
    logout();
  };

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
  // The server has answered a request with "please log in"
  useEffect(() => {
    const handleExpired = () => {
      setSessionEnded(true);
      logout();
    };
    window.addEventListener('auth:logout', handleExpired);
    return () => window.removeEventListener('auth:logout', handleExpired);
  }, [logout]);

  const profileChanges = useMemo(() => changes.filter(isProfileChange), [changes]);

  if (authLoading) {
    return (
      <div className="app-boot">
        <LoadingState message="Loading" />
      </div>
    );
  }

  if (setupRequired) {
    return (
      <>
        <SkipLink />
        <Setup onComplete={checkSetupAndAuth} />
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
              ? `Your session ended.${form.isDirty ? " The rule you were working on is kept." : ""} Log in to continue.`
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

  const hasSelection = selection.selected.size > 0;
  const hasDockContent = changes.length > 0 || notifications.length > 0;
  return (
    <>
      <SkipLink />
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

        <main id="main-content" className={`workspace ${form.isOpen ? "workspace-editing" : ""}`.trim()}>
          <div className={hasDockContent ? "workspace-list workspace-list-docked" : "workspace-list"}>
            {hasToolbar && (
              <RulesToolbar
                searchTerm={searchTerm}
                onSearch={setSearchTerm}
                selectedCount={selection.selected.size}
                hiddenCount={selection.hiddenCount}
                onClearSelection={clearSelection}
                onSwitchSelected={handleBulkSwitch}
                onDeleteSelected={handleBulkDelete}
                onImport={chooseImportFile}
                onExport={handleExport}
                onNewRule={openNew}
                isFormOpen={form.isOpen}
                isNewFormOpen={form.isOpen && !form.editingRule}
                loading={loading}
                isPhone={isPhone}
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
            {rulesError && loadFailed && !nasLogin.isOpen && !cannotShowRules && (
              <Notification
                message={rulesError}
                action={
                  <Button variant="secondary" size="small" onClick={requiresFirstLogin ? connect : reload}>
                    {requiresFirstLogin ? "Connect to NAS" : "Try again"}
                  </Button>
                }
              />
            )}

            <section aria-labelledby={hasToolbar ? "rules-heading" : undefined}>
              {hasToolbar && (
                <RulesBar
                  ruleCount={rules.length}
                  matchCount={filteredRules.length}
                  isSearching={isSearching}
                  onReload={reload}
                  selection={selection}
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSortBy={setSortBy}
                  onReverse={reverseOrder}
                  view={view}
                  onView={setView}
                  loading={loading}
                  isPhone={isPhone}
                />
              )}

              {cannotShowRules ? (
                <EmptyState
                  title={emptyTitle}
                  message={emptyMessage}
                  action={
                    requiresFirstLogin ? (
                      <Button onClick={connect}>Connect to NAS</Button>
                    ) : (
                      <Button variant="secondary" onClick={reload}>
                        Try again
                      </Button>
                    )
                  }
                />
              ) : !loading && filteredRules.length === 0 ? (
                isSearching ? (
                  <EmptyState
                    title="No rules match your search"
                    message="Search looks at names, hosts, ports and the settings that the list shows."
                    action={
                      <Button variant="secondary" onClick={clearSearch}>
                        Clear search
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    title="No rules yet"
                    message="A rule sends a public address, like app.example.com, to a service on your network. Start with a new one, or bring in a file from another NAS."
                    action={
                      <>
                        <Button id="new-rule" onClick={openNew} disabled={form.isOpen} icon={<FiPlus />}>
                          New rule
                        </Button>
                        <Button variant="secondary" onClick={chooseImportFile}>
                          Import rules
                        </Button>
                      </>
                    }
                  />
                )
              ) : (
                <RuleGrid
                  view={view}
                  rules={filteredRules}
                  selectedRules={selection.selected}
                  onSelectRule={selection.toggle}
                  onToggleAll={selection.toggleAll}
                  onToggleRuleEnabled={handleToggleRule}
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSort={handleSort}
                  onEditRule={form.edit}
                  onDeleteRule={handleDelete}
                  onDuplicateRule={form.duplicate}
                  loading={loading}
                  operationStateByRuleId={operationStateByRuleId}
                  profileNames={profileNames}
                  openingRuleId={form.openingRuleId}
                  editingRuleId={form.isOpen ? editingId : undefined}
                />
              )}
            </section>
          </div>

          {form.isOpen && (
            <div className="workspace-form">
              <Suspense fallback={<LoadingState message="Loading form" />}>
                <RuleForm
                  key={form.session}
                  fields={form.fields}
                  onChange={form.change}
                  onSubmit={form.submit}
                  onCancel={() => leaveForm(closeForm)}
                  onHeadersInvalid={form.setHeadersInvalid}
                  onOpenAclManager={() => openAclManager()}
                  aclVersion={aclVersion + savedProfiles}
                  editingRule={form.editingRule}
                  isOff={rules.some((rule) => getRuleId(rule) === editingId && rule.enabled === false)}
                  copyOf={form.copyOf}
                  loading={form.submitting}
                  errors={form.errors}
                />
              </Suspense>
            </div>
          )}
        </main>
        <Footer />
      </Container>

      <p className="sr-only" role="status">{announcement}</p>
      <div
        className={["status-dock", form.isOpen && "status-dock-raised", hasSelection && "status-dock-raised-more"]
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
          onConnect={connect}
          onResume={line.resume}
          onPauseChange={line.setPaused}
        />
        <ToastContainer notifications={notifications} onClose={handleCloseNotification} />
      </div>

      {nasLogin.isOpen && (
        <FirstLoginModal
          otpCode={nasLogin.otpCode}
          onOtpChange={nasLogin.changeCode}
          error={nasLogin.error}
          loading={nasLogin.loading}
          onCancel={closeNasLogin}
          onSubmit={nasLogin.submitCode}
        />
      )}

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          warning={confirmDialog.warning}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          cancelText={confirmDialog.cancelText}
          variant={confirmDialog.variant}
          onClose={() => {
            setConfirmDialog(null);
            confirmDialog.onCancel?.();
          }}
          onConfirm={() => {
            setConfirmDialog(null);
            confirmDialog.onConfirm();
          }}
        />
      )}

      {showChangePassword && (
        <ChangePassword onClose={() => setShowChangePassword(false)} onChanged={handlePasswordChanged} />
      )}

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
