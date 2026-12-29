import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { FiPlus } from "react-icons/fi";
import { Button, Input } from "../../common";
import { toErrorString } from "../../../utils/errors";
import { describeAccess, findOverruling, joinEntries, listNames, splitEntries } from "../../../utils/accessProfiles";
import AclRuleRow from "./AclRuleRow";
import AccessSwitch from "./AccessSwitch";

const genId = () => {
  try { return window.crypto.randomUUID(); } catch { /* jsdom / old browser fallback */ }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

const makeEntry = () => ({ _id: genId(), access: true, address: "" });

/**
 * Quick client-side plausibility check for an IP/CIDR address.
 * The server (Python ipaddress.ip_network) performs authoritative validation;
 * this function only catches obviously wrong input to improve UX.
 */
const isValidAddress = (addr) => {
  // IPv4: each octet 0-255, optional prefix 0-32
  if (/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(addr)) {
    const [ip, prefix] = addr.split("/");
    const octets = ip.split(".");
    if (octets.some((o) => parseInt(o, 10) > 255)) return false;
    if (prefix !== undefined && parseInt(prefix, 10) > 32) return false;
    return true;
  }
  // IPv6: defer detailed validation to the server.
  // Only reject strings with characters illegal in IPv6 notation.
  if (addr.includes(":") && /^[0-9a-fA-F:]+(?:\/\d{1,3})?$/.test(addr)) {
    if (addr.includes(":::")) return false;
    if (addr.includes("/")) {
      const prefix = parseInt(addr.split("/")[1], 10);
      if (prefix > 128) return false;
    }
    // Reject obviously malformed addresses: more than 8 groups
    const ipPart = addr.split("/")[0];
    const groups = ipPart.split(":");
    if (groups.length > 8) return false;
    return true;
  }
  return false;
};

const contentOf = (name, entries, allowOthers) =>
  JSON.stringify([name.trim(), entries.map(({ access, address }) => [access, address]), allowOthers]);

function AclProfileForm({ editingProfile, onSave, onCancel, onDirtyChange, usedBy = [], initialName, initialRules, isDraft = false }) {
  const isNew = editingProfile === "new";
  const [stored] = useState(() => splitEntries(initialRules));

  const [formName, setFormName] = useState(initialName);
  const [entries, setEntries] = useState(() =>
    isNew && !isDraft ? [makeEntry()] : stored.entries.map((entry) => ({ ...entry, _id: entry._id || genId() }))
  );
  // A new profile keeps everyone else out: that is what a profile is for
  const [allowOthers, setAllowOthers] = useState(isNew && !isDraft ? false : stored.allowOthers);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [nameError, setNameError] = useState(null);
  const [entryErrors, setEntryErrors] = useState({});

  const [initialContent] = useState(() => (isDraft ? null : contentOf(formName, entries, allowOthers)));
  const dirty = contentOf(formName, entries, allowOthers) !== initialContent;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const formRef = useRef(null);
  // The field with a problem, or the entry that was just added
  const focusSoon = (selector) =>
    setTimeout(() => formRef.current?.querySelector(selector)?.focus());

  const addEntry = () => {
    const entry = makeEntry();
    setEntries((prev) => [...prev, entry]);
    focusSoon(`[data-entry="${entry._id}"]`);
  };

  const removeEntry = (id) => {
    setEntries((prev) => prev.filter((entry) => entry._id !== id));
    focusSoon("#add-address");
  };

  // The order decides, so a line has to be able to go up
  const moveUp = (index) => {
    setEntries((prev) => {
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
    focusSoon(`[data-entry="${entries[index]._id}"]`);
  };

  const updateEntry = (id, field, value) => {
    setEntries((prev) => prev.map((entry) => (entry._id === id ? { ...entry, [field]: value } : entry)));
    setEntryErrors(({ [id]: _, ...rest }) => rest);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;

    const problems = {};
    entries.forEach(({ _id, address }) => {
      if (!address.trim()) problems[_id] = "Enter an address, or remove this line.";
      else if (!isValidAddress(address.trim())) {
        problems[_id] = `"${address}" is not a valid IP address or range. Use 192.168.1.20 or 192.168.1.0/24, not a name.`;
      }
    });
    const nameProblem = formName.trim() ? null : "Profile name is required.";
    setNameError(nameProblem);
    setEntryErrors(problems);
    setError(null);
    if (nameProblem || Object.keys(problems).length > 0) {
      focusSoon('[aria-invalid="true"]');
      return;
    }

    setSaving(true);
    try {
      const rules = joinEntries(
        entries.map(({ _id, ...rest }) => ({ ...rest, address: rest.address.trim() })),
        allowOthers
      );
      await onSave(isNew ? null : editingProfile.uuid, { name: formName.trim(), rules });
    } catch (err) {
      setError(toErrorString(err, "Failed to save profile"));
    } finally {
      setSaving(false);
    }
  };

  // A half-typed address says nothing yet
  const result = describeAccess(
    entries.map((entry) => ({ ...entry, address: entry.address.trim() })).filter(({ address }) => isValidAddress(address)),
    allowOthers
  );
  const isOpenToAll = result.startsWith("Anyone");
  const [spokenResult, setSpokenResult] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSpokenResult(result), 1000);
    return () => clearTimeout(timer);
  }, [result]);

  return (
    <form className="acl-form" onSubmit={handleSave} noValidate ref={formRef}>
      {error && (
        <div className="form-message" role="alert">
          {error}
        </div>
      )}
      {usedBy.length > 0 && (
        <p className="form-help">Used by {listNames(usedBy)}. Changes apply right away.</p>
      )}
      <Input
        label="Profile name"
        id="acl-profile-name"
        value={formName}
        onChange={(e) => {
          setFormName(e.target.value);
          setNameError(null);
        }}
        placeholder="Home network only"
        error={nameError}
        autoFocus
        autoComplete="off"
        required
      />

      <section className="acl-entries" aria-labelledby="acl-entries-title">
        <div>
          <h3 id="acl-entries-title">Who can open it</h3>
          <p className="form-help">Checked from top to bottom. The first line that fits a visitor decides.</p>
        </div>

        {entries.map((entry, index) => (
          <AclRuleRow
            key={entry._id}
            index={index}
            entry={entry}
            error={entryErrors[entry._id]}
            overruledBy={findOverruling(entries, index) + 1}
            onMoveUp={index > 0 ? () => moveUp(index) : undefined}
            onToggleAccess={(allow) => updateEntry(entry._id, "access", allow)}
            onAddressChange={(value) => updateEntry(entry._id, "address", value)}
            onRemove={() => removeEntry(entry._id)}
          />
        ))}

        <div>
          <Button id="add-address" variant="secondary" size="small" onClick={addEntry} icon={<FiPlus />}>
            Add address
          </Button>
        </div>

        <div className="acl-others">
          <AccessSwitch label="Everyone else" allow={allowOthers} onChange={setAllowOthers} />
          <span>Everyone else</span>
        </div>

        <p className={isOpenToAll ? "acl-result acl-result-open" : "acl-result"}>{result}</p>
        <p className="sr-only" role="status">{spokenResult}</p>

        {stored.unreachable > 0 && (
          <p className="form-help">
            {stored.unreachable === 1 ? "1 line" : `${stored.unreachable} lines`} below "everyone" never applied.
            Saving removes {stored.unreachable === 1 ? "it" : "them"}.
          </p>
        )}
      </section>

      <div className="acl-form-actions">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={saving}>
          {isNew ? "Create profile" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

AclProfileForm.propTypes = {
  editingProfile: PropTypes.oneOfType([
    PropTypes.oneOf(["new"]),
    PropTypes.shape({ uuid: PropTypes.string.isRequired, name: PropTypes.string }),
  ]).isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  onDirtyChange: PropTypes.func,
  /** The names of the rules that have this profile */
  usedBy: PropTypes.arrayOf(PropTypes.string),
  initialName: PropTypes.string.isRequired,
  initialRules: PropTypes.array.isRequired,
  /** This was entered before and isn't saved */
  isDraft: PropTypes.bool,
};

export default AclProfileForm;
